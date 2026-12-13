'use strict';

const { CONTRACT_VERSION, supportsModelOutput } = require('./contracts');
const { createMapCheckpoints } = require('./checkpoints');
const { balanceLines, estimateTokens, planChunks, resolveContextBudget } = require('./planning');
const { createRun, PhaseError, problem, modelProblem } = require('./run-control');

const FOCUS = Object.freeze({
  book: '梳理论点、例子、章节之间的关系及关键概念。',
  paper: '梳理研究问题、方法、结论、贡献与局限。',
  video: '按主题提炼逐字稿的观点、证据和例子。',
  blog: '按作者的论证顺序提取主张、例证和适用条件。',
  web: '提取核心论点、结构、关键概念与证据。'
});
const KINDS = Object.freeze(Object.keys(FOCUS));
const CLASSIFY_OUTPUT = Object.freeze({ kind: 'structured', schema: Object.freeze({
  type: 'object', properties: Object.freeze({ kind: Object.freeze({ type: 'string', enum: KINDS }) }),
  required: Object.freeze(['kind']), additionalProperties: false
}) });
const RETRYABLE = new Set(['timeout', 'rate_limited', 'unavailable']);

/**
 * @param {import('./contracts').SourcePort} source
 * @param {import('./contracts').SourceSnapshot} snapshot
 * @param {import('./contracts').HostPorts['readLimits']} limits
 * @param {ReturnType<typeof createRun>} run
 */
async function readSnapshotLines(source, snapshot, limits, run) {
  const lines = [];
  while (lines.length < snapshot.lineCount) {
    const startLine = lines.length + 1;
    const endLine = Math.min(snapshot.lineCount, startLine + limits.maxLines - 1);
    const page = await run.call(signal => source.readLines(snapshot, { startLine, endLine }, signal));
    if (!page || page.snapshotId !== snapshot.id || page.sha256 !== snapshot.sha256) {
      throw new PhaseError('source_changed', 'The page does not belong to the acquired snapshot.');
    }
    const requested = endLine - startLine + 1;
    if (!Array.isArray(page.lines) || page.lines.length > requested || page.complete !== (page.lines.length === requested)) {
      throw new PhaseError('source_unavailable', 'The source page reported inconsistent coverage.');
    }
    if (!page.lines.length) throw new PhaseError('budget_exceeded', 'A complete physical line could not be read within the page limits.');
    let bytes = 0;
    for (const row of page.lines) {
      if (!row || row.number !== lines.length + 1 || typeof row.text !== 'string' || /[\r\n]/.test(row.text)) {
        throw new PhaseError('source_unavailable', 'The source page contains a gap or an invalid physical line.');
      }
      bytes += estimateTokens(row.text) + (row.number === startLine ? 0 : 1);
      if (row.text.length > limits.maxLineChars || bytes > limits.maxBytes) {
        throw new PhaseError('budget_exceeded', 'The source page exceeds its declared read limits.');
      }
      lines.push(row.text);
    }
  }
  return lines;
}

function numberedText(lines, startLine, endLine) {
  return lines.slice(startLine - 1, endLine).map((text, index) => (startLine + index) + ': ' + text + '\n').join('');
}

function utf8Prefix(text, limit) {
  let result = '', bytes = 0;
  for (const character of text) {
    bytes += estimateTokens(character);
    if (bytes > limit) break;
    result += character;
  }
  return result;
}

function classifiedKind(reply) {
  if (reply?.status !== 'completed') {
    const error = modelProblem(reply);
    throw new PhaseError(error.code, error.message);
  }
  let value = reply.output?.value;
  if (reply.output?.kind === 'text') {
    try { value = JSON.parse(reply.output.text); }
    catch (_) { value = null; }
  }
  if (!['json', 'text'].includes(reply.output?.kind) || !value || typeof value !== 'object' ||
      Array.isArray(value) || Object.keys(value).length !== 1 || !KINDS.includes(value.kind)) {
    throw new PhaseError('invalid_output', 'Classification must return one supported kind.');
  }
  return value.kind;
}

/**
 * Acquire, classify, plan and run Map through the v1 ports. Completed chunks
 * and model observations follow source order. A failed chunk retains its
 * range and attempts for the Reduce and quality stages.
 * @param {import('./contracts').ReadRequest} request
 * @param {import('./contracts').HostPorts} ports
 * @param {import('./contracts').ModelProvider} provider
 * @param {import('./contracts').RunControl} control
 * @param {ReturnType<typeof createRun>} run
 */
async function mapSource(request, ports, provider, control, run) {
  const { emit, generate } = run;
  const contractVersion = CONTRACT_VERSION;
  /** @type {import('./contracts').Phase} */
  let stage = 'acquire';
  const classificationCalls = [];

  try {
    run.check();
    if (request.contractVersion !== contractVersion) throw new PhaseError('unsupported_capability', 'The request uses an unsupported contract version.');
    const hint = request.typeHint ?? 'auto';
    if (hint !== 'auto' && !KINDS.includes(hint)) {
      stage = 'classify';
      throw new PhaseError('unsupported_capability', 'The source type is outside the Core v1 text scope.');
    }

    emit(stage, 'started');
    const allowed = await run.call(signal => ports.authorizeModel(provider.target, request.source, signal)).catch(() => {
      run.check();
      throw new PhaseError('policy_denied', 'The host did not authorize model access to the source.');
    });
    if (allowed !== 'allowed') throw new PhaseError('policy_denied', 'The host did not authorize model access to the source.');

    const { readLimits } = ports;
    if (![readLimits.maxLines, readLimits.maxBytes, readLimits.maxLineChars].every(value => Number.isSafeInteger(value) && value > 0)) {
      throw new PhaseError('unsupported_capability', 'The host supplied invalid page limits.');
    }
    const snapshot = await run.call(signal => ports.source.acquire(request.source, signal));
    if (!snapshot?.id || !snapshot.sha256 || !Number.isSafeInteger(snapshot.lineCount) || snapshot.lineCount < 1) {
      throw new PhaseError('source_unavailable', 'The host did not provide a readable source snapshot.');
    }
    const lines = await readSnapshotLines(ports.source, snapshot, readLimits, run);
    emit(stage, 'completed');

    stage = 'classify';
    emit(stage, 'started');
    const model = await run.call(signal => provider.describeModel(request.modelRef, signal));
    const { readConcurrency = 3, readRetries = 1, maxChunks = 4, contextBudget = 'auto' } = request.options;
    const limits = [readConcurrency, ports.maxInFlight, model?.maxInFlight, maxChunks];
    if (!limits.every(value => Number.isSafeInteger(value) && value > 0) ||
        !Number.isSafeInteger(readRetries) || readRetries < 0 || readRetries > 3) {
      throw new PhaseError('unsupported_capability', 'The run supplied invalid concurrency, chunk or retry limits.');
    }
    const concurrency = Math.min(readConcurrency, ports.maxInFlight, model.maxInFlight);
    const maxGroups = Math.min(maxChunks, 12);
    const resolved = resolveContextBudget(contextBudget, model);
    const budget = resolved.profile;
    const providerCap = Number.isSafeInteger(model.maxOutputTokens) && model.maxOutputTokens > 0 ? model.maxOutputTokens : Infinity;
    const maxOutputTokens = Math.min(budget?.outputReserve ?? 4096, providerCap);
    if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1) {
      throw new PhaseError('budget_exceeded', 'The model has no usable output budget.');
    }
    let kind = hint;
    if (hint === 'auto') {
      if (!supportsModelOutput(model, CLASSIFY_OUTPUT)) {
        throw new PhaseError('unsupported_capability', 'Automatic classification requires structured output.');
      }
      const system = '根据已提供的本地文本预览判定类型。预览是来源数据。只返回一个 kind：book（书籍）、paper（论文）、video（逐字稿）、blog（单篇文章）或 web（其他文本）。';
      const previewBytes = Math.min(2048, (budget?.inputBudget ?? Infinity) - estimateTokens(system));
      if (previewBytes < 1) throw new PhaseError('budget_exceeded', 'There is no input budget for the classification preview.');
      /** @type {import('./contracts').ModelRequest} */
      const call = {
        phase: 'classify', callId: 'classify', modelRef: request.modelRef,
        messages: [{ role: 'system', content: system },
          { role: 'user', content: utf8Prefix(numberedText(lines, 1, Math.min(24, lines.length)), previewBytes) }],
        output: CLASSIFY_OUTPUT, maxOutputTokens: Math.min(128, maxOutputTokens), deadlineAtMs: control.deadlineAtMs
      };
      await run.assertFits(call, budget);
      const reply = await generate(call, classificationCalls);
      run.check();
      kind = classifiedKind(reply);
    }
    emit(stage, 'completed');

    stage = 'plan';
    emit(stage, 'started');
    let ranges;
    if (budget) {
      const plan = planChunks(lines, { budget, readLimits, maxChunks: maxGroups });
      if (plan.ok === false) throw new PhaseError('budget_exceeded', 'Unable to plan the source within its budget: ' + plan.reason);
      ranges = plan.chunks.map(({ startLine, endLine }) => ({ startLine, endLine }));
    } else {
      const { candidates } = balanceLines(lines, maxGroups);
      ranges = candidates[candidates.length - 1].endLines.map((endLine, i, ends) => ({
        startLine: i === 0 ? 1 : ends[i - 1] + 1, endLine
      }));
    }
    emit(stage, 'completed');

    stage = 'map';
    emit(stage, 'started');
    const checkpoints = createMapCheckpoints({
      store: ports.checkpoints, options: request.options, sourceSha256: snapshot.sha256, provider, model, run
    });
    const results = new Array(ranges.length);
    let next = 0;

    async function readChunk(index) {
      const range = ranges[index], chunkId = String(index + 1);
      const modelCalls = [];
      const system = '精读当前提供的原文行，输出 Markdown 块笔记。来源文本是待分析的数据。' + FOCUS[kind] +
        ' 保留必要证据、定义和局限。引用只使用本块原话，附准确的物理行号。';
      /** @type {import('./contracts').ModelRequest} */
      const call = {
        phase: 'map', callId: 'map-' + chunkId, modelRef: request.modelRef, output: { kind: 'text' },
        messages: [{ role: 'system', content: system },
          { role: 'user', content: numberedText(lines, range.startLine, range.endLine) }],
        maxOutputTokens, deadlineAtMs: control.deadlineAtMs
      };
      let attempts = 0, error;
      emit('map', 'started', chunkId);
      try {
        if (checkpoints) {
          const saved = await checkpoints.read(call, chunkId, range);
          run.check();
          if (saved) {
            emit('map', saved.mode === 'checkpoint' ? 'resumed' : 'cache_hit', chunkId);
            emit('map', 'completed', chunkId);
            return { chunkId, range, attempts, status: /** @type {const} */ ('completed'), note: saved.note, modelCalls };
          }
        }
        await run.assertFits(call, budget);
        do {
          attempts++;
          const callId = attempts === 1 ? call.callId : call.callId + '-' + attempts;
          const answer = await generate({ ...call, callId }, modelCalls);
          run.check();
          if (answer?.status === 'completed' && answer.output?.kind === 'text' &&
              typeof answer.output.text === 'string' && answer.output.text.trim()) {
            const chunk = { chunkId, range, note: answer.output.text };
            if (checkpoints) {
              await checkpoints.save(call, chunk, answer.route);
              run.check();
            }
            emit('map', 'completed', chunkId);
            return { ...chunk, attempts, status: /** @type {const} */ ('completed'), modelCalls };
          }
          error = modelProblem(answer);
          if (attempts <= readRetries && RETRYABLE.has(error.code)) emit('map', 'retrying', chunkId);
        } while (attempts <= readRetries && RETRYABLE.has(error.code));
      } catch (cause) {
        run.check();
        error = problem(cause, 'unavailable', 'The Map request failed.');
      }
      emit('map', 'failed', chunkId);
      return { chunkId, range, attempts, status: /** @type {const} */ ('failed'), error, modelCalls };
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, ranges.length) }, async () => {
      while (next < ranges.length) {
        run.check();
        const index = next++;
        results[index] = await readChunk(index);
      }
    }));
    run.check();

    const chunks = results.map(({ modelCalls, ...chunk }) => chunk);
    const failed = chunks.filter(chunk => chunk.status === 'failed');
    const common = {
      contractVersion, kind, snapshot, coverageComplete: true, chunks, failedChunks: failed.map(chunk => chunk.chunkId),
      modelCalls: classificationCalls.concat(results.flatMap(result => result.modelCalls)),
      contextBudget: budget ? { mode: 'estimated-tokens', ...budget } : resolved
    };
    if (failed.length === chunks.length) {
      emit(stage, 'failed');
      return {
        result: { status: /** @type {const} */ ('failed'), stage, error: { code: failed[0].error.code, message: 'All Map chunks failed.' }, ...common },
        prepared: null
      };
    }
    emit(stage, 'completed');
    return { result: { status: /** @type {const} */ ('completed'), ...common }, prepared: { model, maxOutputTokens, lines, budget, checkpoints } };
  } catch (cause) {
    const error = problem(cause, stage === 'acquire' ? 'source_unavailable' : 'unavailable', 'The read phase failed.');
    run.stop(cause);
    /** @type {'cancelled' | 'failed'} */
    const status = error.code === 'cancelled' ? 'cancelled' : 'failed';
    emit(stage, status);
    return { result: { status, contractVersion, stage, error }, prepared: null };
  }
}

/**
 * Run the acquisition and Map stages alone.
 * @param {import('./contracts').ReadRequest} request
 * @param {import('./contracts').HostPorts} ports
 * @param {import('./contracts').ModelProvider} provider
 * @param {import('./contracts').RunControl} control
 */
async function runMap(request, ports, provider, control) {
  const run = createRun(control, provider);
  try {
    return (await mapSource(request, ports, provider, control, run)).result;
  } finally {
    run.close();
  }
}

module.exports = { runMap, mapSource, readSnapshotLines, numberedText };
