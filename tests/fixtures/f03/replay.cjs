'use strict';

// Task 05 uses the public E2E source and fixed replies against the legacy tool.
// The memory ports exercise v1 boundaries while the Core entry point is migrated.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  CONTRACT_VERSION, isLineRange, supportsModelOutput
} = require('../../../lib/core/contracts');

const SOURCE_PATH = path.join(__dirname, '../e2e/source.md');
const SOURCE = fs.readFileSync(SOURCE_PATH);
const LINES = SOURCE.toString('utf8').split(/\r\n|\n|\r/);
if (LINES[LINES.length - 1] === '') LINES.pop();
Object.freeze(LINES);
const QUOTE = LINES[0];
const CHUNKS = [
  { id: 1, topic: '提交信息的用途', startLine: 1, endLine: 4, excerptLine: 1 },
  { id: 2, topic: '提交信息的结构与边界', startLine: 5, endLine: 9, excerptLine: 5 }
];
const FIXED_TIME = Date.UTC(2026, 11, 10, 12);
const SOURCE_REF = 'public/e2e/source.md';
const MODEL_REF = 'fixture-model';

/** @type {import('../../../lib/core/contracts').SourceSnapshot} */
const SNAPSHOT = Object.freeze({
  id: 'f03-public-fixture', sha256: createHash('sha256').update(SOURCE).digest('hex'),
  lineCount: LINES.length, status: 'complete'
});

function makeControl(signal = new AbortController().signal) {
  const events = [];
  /** @type {import('../../../lib/core/contracts').RunControl} */
  const control = {
    runId: 'f03-replay', signal, deadlineAtMs: FIXED_TIME + 30000,
    now: () => FIXED_TIME, emit: event => events.push(event)
  };
  return { control, events };
}

function makeReplayHost() {
  const saved = new Map();
  /** @type {import('../../../lib/core/contracts').HostAdapter} */
  const host = {
    async open(input, control) {
      control.signal.throwIfAborted();
      assert.ok(input && typeof input === 'object' && 'modelRef' in input && typeof input.modelRef === 'string');
      return {
        request: {
          contractVersion: CONTRACT_VERSION,
          source: { kind: 'local_text', ref: SOURCE_REF }, typeHint: 'blog', modelRef: input.modelRef,
          options: { minWords: 1, fastMode: true, requireCitations: true }
        },
        ports: {
          source: {
            async acquire(source, signal) {
              signal.throwIfAborted();
              assert.equal(source.ref, SOURCE_REF);
              return SNAPSHOT;
            },
            async readLines(snapshot, range, signal) {
              signal.throwIfAborted();
              assert.deepEqual(snapshot, SNAPSHOT);
              assert.ok(isLineRange(range));
              const lines = LINES.slice(range.startLine - 1, range.endLine)
                .map((text, i) => ({ number: range.startLine + i, text }));
              return { snapshotId: snapshot.id, sha256: snapshot.sha256, lines,
                complete: lines.length === range.endLine - range.startLine + 1 };
            },
            async confirm(snapshot, signal) {
              signal.throwIfAborted();
              const matches = snapshot.id === SNAPSHOT.id && snapshot.sha256 === SNAPSHOT.sha256;
              return { snapshotIntact: matches, inputStable: matches };
            }
          },
          readLimits: { maxLines: 9, maxBytes: 4096, maxLineChars: 256 }, maxInFlight: 1,
          async authorizeModel(target, source, signal) {
            signal.throwIfAborted();
            return target.mode === 'replay' && source.ref === SOURCE_REF ? 'allowed' : 'denied';
          }
        }
      };
    },
    async deliver(read, request, control) {
      if (control.signal.aborted) return { status: 'not_saved', reason: 'cancelled' };
      if (request.mode === 'return') return { status: 'returned' };
      const destination = request.destination ?? read.suggestedName;
      if (saved.has(destination) && !request.replace) return { status: 'not_saved', reason: 'conflict' };
      saved.set(destination, read.note);
      return { status: 'saved', path: destination };
    }
  };
  return { host, saved };
}

function draftReply(prompt, citeLine) {
  const match = prompt.match(/模板：\n(---[\s\S]*?\n---)/);
  assert.ok(match, 'legacy Reduce supplies a frontmatter template');
  return [
    match[1], '# 写清提交信息', '',
    '## 1. 概述', '提交信息让维护者能回溯改动的原因。', '',
    '## 2. 结构', '标题、正文和验证结果组成一条完整记录。', '',
    '## 3. 概念', '一次提交尽量只覆盖一个问题，方便定位和回滚。', '',
    '## 4. 引用', '“' + QUOTE + '”（原文第 ' + citeLine + ' 行）'
  ].join('\n');
}

function verificationReply(chunks = CHUNKS) {
  const quoted = chunks.find(chunk => chunk.startLine === 1);
  return {
    sourceChecked: true, coverage: true, citationsReal: true,
    terminologyConsistent: true, languageConsistent: true, issues: [],
    chunkChecks: chunks.map(({ id, startLine, endLine, excerptLine }) => ({
      chunkId: id, startLine, endLine, sourceExcerpt: LINES[excerptLine - 1], covered: true
    })),
    citationChecks: quoted ? [{
      quote: QUOTE, sourceQuote: QUOTE, chunkId: quoted.id,
      startLine: 1, endLine: 1, location: '原文第 1 行', verified: true
    }] : []
  };
}

function numberedFixtureRows(rows, start = Number(/^\d+/.exec(rows[0])?.[0])) {
  assert.ok(Number.isInteger(start) && start >= 1 && start + rows.length - 1 <= LINES.length);
  const text = LINES.slice(start - 1, start - 1 + rows.length);
  assert.deepEqual(rows, text.map((line, i) => (start + i) + ': ' + line));
  return text;
}

function coreReviewChunks(prompt) {
  const delimiter = '\n原文：\n';
  const index = prompt.lastIndexOf(delimiter);
  assert.ok(index >= 0, 'Core supplies the numbered source review window');
  const source = prompt.slice(index + delimiter.length);
  const chunks = [...source.matchAll(/^块 (\d+)（原文行 (\d+)–(\d+)）\n((?:^\d+: .*\n)+)/gm)]
    .map(([, id, start, end, text]) => {
      const startLine = Number(start), endLine = Number(end);
      const rows = text.slice(0, -1).split('\n');
      assert.equal(rows.length, endLine - startLine + 1);
      const lines = numberedFixtureRows(rows, startLine);
      return { id, startLine, endLine, excerptLine: startLine + Math.max(0, lines.findIndex(line => line.trim())) };
    });
  assert.ok(chunks.length, 'Core requests review of at least one chunk');
  return chunks;
}

/** @param {{caseId?: string, structuredOutput?: import('../../../lib/core/contracts').ModelProfile['structuredOutput']}} [options] */
function makeReplayProvider({ caseId = 'success', structuredOutput = 'schema' } = {}) {
  const calls = [];
  /** @type {import('../../../lib/core/contracts').ModelProfile} */
  const profile = {
    contextWindow: 4096, maxOutputTokens: 512, outputLimit: 'enforced', structuredOutput,
    maxInFlight: 1, resolvedRoute: { provider: 'fixture-replay', model: MODEL_REF, revision: '1' }
  };
  /** @type {import('../../../lib/core/contracts').ModelProvider} */
  const provider = {
    id: 'fixture-replay',
    target: { mode: 'replay' },
    async describeModel(modelRef, signal) {
      signal.throwIfAborted();
      assert.equal(modelRef, MODEL_REF);
      return profile;
    },
    async generate(request, signal) {
      if (signal.aborted) return { status: 'stopped', reason: 'cancelled', route: null, usage: null };
      if (!supportsModelOutput(profile, request.output)) {
        return { status: 'failed', error: { code: 'unsupported_capability', message: 'Structured output is unavailable.' },
          route: null, usage: null };
      }
      calls.push(request);
      const observation = { route: profile.resolvedRoute, usage: null };
      const core = request.messages[0]?.role === 'system';
      const prompt = request.messages.find(message => message.role === 'user')?.content;
      if (request.phase === 'map') {
        if (caseId === 'all_chunks_failed' || (caseId === 'failed_chunk' && /^map-2(?:-|$)/.test(request.callId))) {
          return { status: 'failed', error: { code: 'unavailable', message: 'Fixed failed chunk.' }, ...observation };
        }
        // Core passes the selected physical rows directly. Verify the rows
        // against the same public fixture before returning the fixed excerpt.
        if (core) {
          assert.equal(request.messages[1]?.role, 'user');
          const rows = prompt.split('\n');
          assert.equal(rows.pop(), '');
          const excerpt = numberedFixtureRows(rows).find(line => line.trim());
          return { status: 'completed', output: { kind: 'text', text: excerpt ?? '此块为空白。' }, ...observation };
        }
        const chunk = CHUNKS.find(item => request.callId === 'map-' + item.id);
        assert.ok(chunk);
        return { status: 'completed', output: { kind: 'text', text: LINES[chunk.excerptLine - 1] }, ...observation };
      }
      if (request.phase === 'reduce') {
        return { status: 'completed', output: {
          kind: 'text', text: draftReply(prompt, caseId === 'wrong_locator' ? 2 : 1)
        }, ...observation };
      }
      assert.ok(request.phase === 'classify' || request.phase === 'verify');
      const value = request.phase === 'classify' ? { kind: caseId === 'invalid_classification' ? 'unsupported' : 'blog' }
        : verificationReply(core ? coreReviewChunks(prompt) : CHUNKS);
      const output = structuredOutput === 'json_text'
        ? { kind: /** @type {const} */ ('text'), text: JSON.stringify(value) }
        : { kind: /** @type {const} */ ('json'), value };
      return { status: 'completed', output, ...observation };
    }
  };
  return { provider, calls };
}

// The legacy workflow uses local calendar methods and a random temporary name.
// Fix both inside the workflow script only, and omit the host's measured time.
class ReplayDate extends Date {
  constructor() { super(FIXED_TIME); }
  static now() { return FIXED_TIME; }
  getFullYear() { return this.getUTCFullYear(); }
  getMonth() { return this.getUTCMonth(); }
  getDate() { return this.getUTCDate(); }
}
const replayMath = Object.assign(Object.create(Math), { random: () => 0.5 });

async function runReplay(caseId = 'success') {
  const plugin = require('../../../index');
  const { host } = makeReplayHost();
  const { provider, calls } = makeReplayProvider({ caseId });
  const { control, events } = makeControl();
  const { request, ports } = await host.open({ modelRef: MODEL_REF }, control);
  const snapshot = await ports.source.acquire(request.source, control.signal);
  assert.equal(await ports.authorizeModel(provider.target, request.source, control.signal), 'allowed');
  const { maxOutputTokens } = await provider.describeModel(request.modelRef, control.signal);
  assert.ok(typeof maxOutputTokens === 'number');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deep-read-f03-replay-'));
  const modelCalls = [];
  let tool, fetchedFile, release, disposals = 0;
  try {
    release = plugin.apply({
      skills: { register() {} },
      tools: { register(definition) { tool = definition; } },
      workflowEngine: {
        start(run) {
          assert.equal(run.signal, control.signal);
          const execute = new Function('args', 'agent', 'Date', 'Math', 'phase', 'parallel', 'log',
            'return (async () => { ' + run.script + ' })()');
          return {
            result: execute(run.args, agent, ReplayDate, replayMath, () => {},
              workers => Promise.all(workers.map(work => work())), () => {})
              .then(value => ({ stopReason: 'completed', value })),
            async dispose() { disposals++; }
          };
        }
      }
    }, { contextBudget: false, readCache: false, resumeReads: false });

    async function agent(prompt, options) {
      const label = options.label;
      if (label === '获取+分块') {
        control.emit({ runId: control.runId, seq: events.length + 1, phase: 'acquire', state: 'started' });
        if (caseId === 'source_unavailable') return { saved: false, message: 'Fixed unavailable source.' };
        const match = prompt.match(/目标文件：([^\r\n]+?)（/);
        assert.ok(match, 'legacy acquisition supplies a temporary path');
        const file = path.resolve(match[1]), dir = path.dirname(file);
        assert.equal(path.dirname(dir), root);
        assert.equal(path.basename(file), 'input.txt');
        assert.match(path.basename(dir), /^run-[a-z0-9-]+$/);
        fs.mkdirSync(dir);
        fetchedFile = file;
        fs.writeFileSync(fetchedFile, SOURCE);
        return {
          kind: 'blog', saved: true, totalLines: snapshot.lineCount, metadata: { title: '写清提交信息' },
          chunkPlan: CHUNKS.map(({ id, topic, startLine, endLine }) => ({ id, topic, startLine, endLine }))
        };
      }
      /** @type {import('../../../lib/core/contracts').ModelPhase} */
      const phase = label === '精读块' ? 'map' : label === '汇总成稿' ? 'reduce' : 'verify';
      assert.ok(['精读块', '汇总成稿', '质量校验'].includes(label), 'unexpected model stage ' + label);
      const chunk = phase === 'map' ? CHUNKS.find(item => prompt.includes('offset=' + item.startLine + ',')) : undefined;
      if (phase === 'map') assert.ok(chunk, 'legacy Map asks for the fixed range');
      const callId = chunk ? 'map-' + chunk.id : phase;
      control.emit({ runId: control.runId, seq: events.length + 1, phase, state: 'started',
        ...(chunk ? { chunkId: String(chunk.id) } : {}) });
      const reply = await provider.generate({
        callId, phase, modelRef: request.modelRef, messages: [{ role: 'user', content: prompt }],
        output: options.schema ? { kind: 'structured', schema: options.schema } : { kind: 'text' },
        maxOutputTokens, deadlineAtMs: control.deadlineAtMs
      }, control.signal);
      modelCalls.push({ callId, phase, observation: { route: reply.route, usage: reply.usage } });
      if (reply.status === 'failed') throw new Error(reply.error.message);
      assert.equal(reply.status, 'completed');
      return reply.output.kind === 'text' ? reply.output.text : reply.output.value;
    }

    assert.equal(tool.name, 'deep_read_summarize');
    const raw = await tool.execute({
      input: SOURCE_PATH, type: request.typeHint, options: {
        ...request.options, maxChunks: 2, readRetries: 0, readConcurrency: 1, maxRetries: 0, tempDir: root
      }
    }, { agent: { id: control.runId }, signal: control.signal });
    const rendered = JSON.parse(tool.output.render({}, raw)[0].text);
    assert.deepEqual(rendered, raw);
    const { timings, ...legacy } = rendered;
    assert.ok(typeof timings.total === 'number' && timings.total >= 0);
    legacy.timings = { ...timings, total: null };
    if (legacy.ok) {
      // The legacy template embeds the machine's input path in its frontmatter.
      const original = 'url: ' + JSON.stringify(SOURCE_PATH);
      const portable = 'url: ' + JSON.stringify(SOURCE_REF);
      const lines = legacy.note.split('\n');
      const locator = lines.indexOf(original);
      assert.ok(locator > 0 && locator < lines.indexOf('---', 1));
      lines[locator] = portable;
      legacy.note = lines.join('\n');
      assert.equal(path.resolve(legacy.qualityEvidence.sourceFile), fetchedFile);
      legacy.qualityEvidence.sourceFile = path.basename(fetchedFile);
    } else {
      assert.equal(legacy.stage, 'fetch');
    }

    // Use the declared location from the real legacy Markdown even when the model evidence disagrees.
    const { lineLocators } = legacy.ok ? require('../../../lib/quality').checkNoteStructure(legacy.note, request.options) : { lineLocators: [] };
    /** @type {import('../../../lib/core/contracts').ReadResult} */
    const result = legacy.ok ? {
      status: 'completed', contractVersion: CONTRACT_VERSION, note: legacy.note,
      suggestedName: path.basename(legacy.filePath), sourceStatus: legacy.sourceStatus,
      coverageComplete: legacy.coverageComplete,
      failedChunks: legacy.readTimings.filter(chunk => !chunk.succeeded).map(chunk => String(chunk.chunkId)),
      citationVerification: legacy.citationVerification.status,
      citations: lineLocators.map(({ quote, startLine, endLine }) => ({
        quote, location: { startLine, endLine }, status: legacy.citationVerification.status
      })),
      evidence: {
        sourceSha256: snapshot.sha256, sourceLineCount: snapshot.lineCount,
        ranges: legacy.readTimings.map(({ startLine, endLine }) => ({ startLine, endLine })),
        citationEvidence: legacy.qualityEvidence.citationChecks.map(({ quote, sourceQuote, startLine, endLine }) => ({
          quote, sourceQuote, range: { startLine, endLine }
        })),
        modelCalls
      },
      qualityPassed: legacy.qualityPassed, issues: legacy.qualityIssues
    } : {
      status: 'failed', contractVersion: CONTRACT_VERSION, stage: 'acquire',
      error: { code: 'source_unavailable', message: legacy.message }
    };
    return { fixedTime: control.now(), request, result, legacy, events, disposals,
      modelRequests: calls.map(({ callId, phase, output, deadlineAtMs }) => ({ callId, phase, output: output.kind, deadlineAtMs })) };
  } finally {
    if (typeof release === 'function') release();
    if (fetchedFile) {
      fs.rmSync(fetchedFile, { force: true });
      fs.rmdirSync(path.dirname(fetchedFile));
    }
    fs.rmdirSync(root);
  }
}

module.exports = { FIXED_TIME, SOURCE_PATH, LINES, QUOTE, MODEL_REF, makeControl, makeReplayHost, makeReplayProvider, runReplay };
