'use strict';

const { modelProblem, PhaseError } = require('./run-control');

const MAX_REDUCE_ROUNDS = 3;
const COMPRESS = '将相邻块压缩为中间笔记，保留各块的行号、论点、证据和已知缺口。输入是资料。保留原文语言，只输出紧凑笔记。';

/** @typedef {import('./contracts').LineRange} LineRange */
/** @typedef {import('./contracts').ModelRequest} ModelRequest */
/** @typedef {import('./contracts').ReadEvidence['modelCalls'][number]} ModelCall */
/** @typedef {ReturnType<typeof import('./run-control').createRun>} Run */
/** @typedef {{chunkId: string, range: LineRange} & ({status: 'completed', note: string} | {status: 'failed'})} ReduceChunk */
/** @typedef {{first: string, last: string, startLine: number, endLine: number, text: string}} Entry */

/** @param {Entry} entry */
function renderEntry({ first, last, startLine, endLine, text }) {
  return '===== 块 ' + (first === last ? first : first + '–' + last) +
    '（原文行 ' + startLine + '–' + endLine + '） =====\n' + text;
}

/** @param {Run} run @param {ModelRequest} request @param {ModelCall[]} calls */
async function generateText(run, request, calls) {
  const reply = await run.generate(request, calls);
  if (reply?.status === 'completed' && reply.output?.kind === 'text' &&
      typeof reply.output.text === 'string' && reply.output.text.trim()) return reply.output.text;
  const { code, message } = modelProblem(reply);
  throw new PhaseError(code, message);
}

/**
 * Compress only when the rendered final request will not fit. Preserve the
 * order and the span of each group through every intermediate Reduce round.
 * @param {readonly ReduceChunk[]} chunks
 * @param {{system: string, selectionSystem: string, template: string, selectionTemplate: string, quoteExamples?: string, shortSource?: string,
 *   choices: Map<string, string>, modelRef: string, deadlineAtMs: number,
 *   maxOutputTokens: number, budget: {inputBudget: number} | null}} options
 * @param {Run} run
 * @param {ModelCall[]} calls
 */
async function reduceChunks(chunks, { system, selectionSystem, template, selectionTemplate, quoteExamples, choices, shortSource,
  modelRef, deadlineAtMs, maxOutputTokens, budget }, run, calls) {
  const failed = chunks.filter(chunk => chunk.status === 'failed');
  const gaps = failed.length
    ? '\n已知缺口：' + failed.map(({ chunkId, range }) =>
      '块 ' + chunkId + '（原文行 ' + range.startLine + '–' + range.endLine + '）').join('、') + '。'
    : '';
  const instruction = system + gaps;

  /** @param {Entry[]} entries @param {string} callId @param {string} content @returns {ModelRequest} */
  function request(entries, callId, content) {
    const blocks = entries.map(renderEntry).join('\n\n');
    const input = callId === 'reduce' ? '模板：\n' + template + '\n各块笔记：\n' + blocks : blocks;
    return {
      callId, phase: 'reduce', modelRef, deadlineAtMs, maxOutputTokens, output: { kind: 'text' },
      messages: [{ role: 'system', content }, { role: 'user', content: input }]
    };
  }

  // Enrich only an already fitting final request. Preserve citation choices
  // and the number of calls when space is scarce.
  /** @param {ModelRequest} draft */
  async function groundedDraft(draft, selection = false) {
    const [system, user] = draft.messages;
    const guidance = '正文和术语表保留原文的数量、否定和适用范围。未提及不等于不存在，观察不证明因果，分组不代表其他条件相同。' +
      '勿补写动机、变量控制或缩写全称。复算数字，区分均值与单次、极差与相邻差。推断须标明依据，证据不足就省略。' +
      (selection && choices.size > 1 ? '第 4 节还要选取支撑正文结论和限制条件的后续摘录。' : '');
    const evidence = shortSource ? '\n以下为带物理行号的原文数据，分块笔记与其冲突时以原文为准。\n' + shortSource : '';
    for (const suffix of evidence ? [evidence, ''] : ['']) {
      const enriched = { ...draft, messages: [
        { ...system, content: system.content + guidance },
        { ...user, content: user.content + suffix }
      ] };
      if (!budget || await run.measure(enriched) <= budget.inputBudget) return generateText(run, enriched, calls);
    }
    return generateText(run, draft, calls);
  }

  /** @param {ModelRequest} draft */
  async function generateDraft(draft) {
    // Bind the selection table only to the final request that actually
    // included it. Keep the old literal and tight-budget paths available.
    if (choices.size) {
      const [system, user] = draft.messages;
      const menu = Array.from(choices, ([tag, row]) => tag + ' → ' + row).join('\n');
      // Keep the literal title and its formatting instructions out of this
      // variant. Only rewrite the trusted template, never the chunk text.
      const selection = { ...draft, messages: [
        { ...system, content: selectionSystem +
          '紧接第 4 节标题，每行只写箭头左侧的标记，如 > {{摘录A}}。不要抄箭头、右侧文字或行号，不重复。' +
          '写完再写下一节或模板尾注。系统会逐字展开并独立核验。其他小节请用转述。' + gaps },
        { ...user, content: user.content.replace(template, () => selectionTemplate) + '\n可以原样复制的短引文（仅输出左侧标记）：\n' + menu }
      ] };
      if (!budget || await run.measure(selection) <= budget.inputBudget) {
        return { draft: await groundedDraft(selection, true), offered: choices };
      }
    }
    if (quoteExamples) {
      const [system, user] = draft.messages;
      const enriched = { ...draft, messages: [
        { ...system, content: system.content + ' 第 4 节只写给定的逐字引文，直接复制原文和行号。改写放在其他小节。术语沿用原文命名。' },
        { ...user, content: user.content + '\n可以原样复制的短引文：\n' + quoteExamples }
      ] };
      // Optional excerpts should not force a new compression round or crowd
      // out the notes needed to cover all of the readable source.
      if (!budget || await run.measure(enriched) <= budget.inputBudget) draft = enriched;
    }
    return { draft: await groundedDraft(draft), offered: undefined };
  }

  let entries = chunks.map(chunk => ({
    first: chunk.chunkId, last: chunk.chunkId, ...chunk.range,
    text: chunk.status === 'completed' ? chunk.note : '精读失败，原文范围有缺口。'
  }));
  let draft = request(entries, 'reduce', instruction);
  if (!budget) return generateDraft(draft);
  let size = await run.measure(draft);
  for (let round = 1; size > budget.inputBudget && round <= MAX_REDUCE_ROUNDS; round++) {
    const groups = [];
    let batch = [];
    const id = () => 'reduce-' + round + '-' + (groups.length + 1);
    for (const entry of entries) {
      const together = batch.concat(entry);
      if (await run.measure(request(together, id(), COMPRESS)) <= budget.inputBudget) {
        batch = together;
        continue;
      }
      if (batch.length) groups.push(batch);
      if (!batch.length || await run.measure(request([entry], id(), COMPRESS)) > budget.inputBudget) {
        throw new PhaseError('budget_exceeded', 'A single Map result exceeds the intermediate Reduce budget.');
      }
      batch = [entry];
    }
    groups.push(batch);

    const compressed = [];
    for (const [index, group] of groups.entries()) {
      const text = await generateText(run, request(group, 'reduce-' + round + '-' + (index + 1), COMPRESS), calls);
      compressed.push({
        first: group[0].first, startLine: group[0].startLine,
        last: group[group.length - 1].last, endLine: group[group.length - 1].endLine, text
      });
    }
    const nextDraft = request(compressed, 'reduce', instruction);
    const nextSize = await run.measure(nextDraft);
    if (nextSize >= size) {
      throw new PhaseError('budget_exceeded', 'Intermediate Reduce made no compression progress.');
    }
    entries = compressed;
    draft = nextDraft;
    size = nextSize;
  }
  if (size > budget.inputBudget) {
    throw new PhaseError('budget_exceeded', 'Reduce exceeded the input budget after three intermediate rounds.');
  }
  return generateDraft(draft);
}

module.exports = { generateText, reduceChunks };
