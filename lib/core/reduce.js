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
 * @param {{system: string, template: string, quoteExamples?: string, choices: Map<string, string>, modelRef: string, deadlineAtMs: number,
 *   maxOutputTokens: number, budget: {inputBudget: number} | null}} options
 * @param {Run} run
 * @param {ModelCall[]} calls
 */
async function reduceChunks(chunks, { system, template, quoteExamples, choices, modelRef, deadlineAtMs, maxOutputTokens, budget }, run, calls) {
  const failed = chunks.filter(chunk => chunk.status === 'failed');
  const instruction = failed.length
    ? system + '\n已知缺口：' + failed.map(({ chunkId, range }) =>
      '块 ' + chunkId + '（原文行 ' + range.startLine + '–' + range.endLine + '）').join('、') + '。'
    : system;

  /** @param {Entry[]} entries @param {string} callId @param {string} content @returns {ModelRequest} */
  function request(entries, callId, content) {
    const blocks = entries.map(renderEntry).join('\n\n');
    const input = callId === 'reduce' ? '模板：\n' + template + '\n各块笔记：\n' + blocks : blocks;
    return {
      callId, phase: 'reduce', modelRef, deadlineAtMs, maxOutputTokens, output: { kind: 'text' },
      messages: [{ role: 'system', content }, { role: 'user', content: input }]
    };
  }

  /** @param {ModelRequest} draft */
  async function generateDraft(draft) {
    // Bind the selection table only to the final request that actually
    // included it. Keep the old literal and tight-budget paths available.
    if (choices.size) {
      const [system, user] = draft.messages;
      const menu = Array.from(choices, ([tag, row]) => tag + ' → ' + row).join('\n');
      const selection = { ...draft, messages: [
        { ...system, content: system.content + ' 第 4 节用简写选取引文，至少选一项，若有标题按要求选在首位。' +
          '在第 4 节标题下、分隔线和整理日期之前，每条只写箭头左侧的标记一行，不重复、不另加行号。系统将逐字展开后独立核验。其他小节请用转述。' },
        { ...user, content: user.content + '\n可以原样复制的短引文（仅输出左侧标记）：\n' + menu }
      ] };
      if (!budget || await run.measure(selection) <= budget.inputBudget) {
        return { draft: await generateText(run, selection, calls), offered: choices };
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
    return { draft: await generateText(run, draft, calls), offered: undefined };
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
