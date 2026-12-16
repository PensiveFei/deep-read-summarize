'use strict';

const { CONTRACT_VERSION, isLineRange, supportsModelOutput } = require('./contracts');
const { createCitationCandidate, reviewCitationEvidence, validateSourceCheck } = require('./evidence');
const { mapSource, numberedText, readSnapshotLines } = require('./map');
const { buildNoteTemplate, checkNoteStructure, decorateNote, renderDraft } = require('./note');
const { generateText, reduceChunks } = require('./reduce');
const { createRun, modelProblem, PhaseError, problem } = require('./run-control');

/** @typedef {import('./contracts').ModelRequest} ModelRequest */
/** @typedef {import('./contracts').ModelOutputRequest} ModelOutputRequest */
/** @typedef {import('./contracts').SourceStatus} SourceStatus */
/** @typedef {import('./contracts').CitationEvidence} CitationEvidence */
/** @typedef {import('./contracts').ReadEvidence['modelCalls'][number]} ModelCall */
/** @typedef {ReturnType<typeof createRun>} Run */
/** @typedef {Pick<ModelRequest, 'modelRef' | 'maxOutputTokens' | 'deadlineAtMs'>} ModelSettings */
/** @typedef {{id: string, startLine: number, endLine: number}} ChunkRange */

const REVIEW_FLAGS = /** @type {const} */ (['sourceChecked', 'coverage', 'citationsReal', 'terminologyConsistent', 'languageConsistent']);
/** @typedef {import('./contracts').LineRange & {chunkId: string}} EvidenceRange */
/** @typedef {EvidenceRange & {sourceExcerpt: string, covered: boolean}} ChunkCheck */
/** @typedef {EvidenceRange & {quote: string, sourceQuote: string, location: string, verified: boolean}} CitationCheck */
/** @typedef {Record<typeof REVIEW_FLAGS[number], boolean> & {chunkChecks: ChunkCheck[], citationChecks: CitationCheck[], issues: string[]}} SourceReview */
const bool = { type: 'boolean' };
const string = { type: 'string' };
const objectSchema = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
/** @param {string[]} [chunkIds] @returns {ModelOutputRequest} */
function reviewOutput(chunkIds) {
  const chunkId = chunkIds ? { type: 'string', enum: chunkIds } : string;
  const range = { chunkId, startLine: { type: 'integer' }, endLine: { type: 'integer' } };
  return { kind: 'structured', schema: objectSchema({
    ...Object.fromEntries(REVIEW_FLAGS.map(flag => [flag, bool])),
    chunkChecks: { type: 'array', items: objectSchema({ ...range, sourceExcerpt: string, covered: bool }) },
    citationChecks: { type: 'array', items: objectSchema({ ...range, quote: string, sourceQuote: string, location: string, verified: bool }) },
    issues: { type: 'array', items: string }
  }) };
}
const REVIEW_OUTPUT = reviewOutput();

const REVIEW_START = '独立对照原文行和完整笔记。每个原文块只填一条 chunkChecks，照抄ID及行范围。' +
  'sourceExcerpt 只抄一个非空行前12字，短则整行。不拼接，不加行号。';
const REVIEW_END = '核对术语和语言，无据填 false。issues 只列阻止通过的错误。';
const REVIEW_INSTRUCTION = REVIEW_START + '核对引文和行号，quote 照抄逐字引用列表中的原值，行号另填。' + REVIEW_END;

// A complete request can enumerate the entire list. A budgeted slice
// must not invent evidence for material outside its own source ranges.
function reviewInstruction(quotes, complete) {
  const count = quotes.length;
  const claims = complete
    ? '逐条复算数量与差值，区分每组与合计，核对否定范围、因果和实验条件。正文与表格中把未提及写成不存在、把推测写成事实或算错数字时，在 issues 指出错误和原文行。'
    : '';
  if (!count) return REVIEW_INSTRUCTION + claims;
  const scope = complete
    ? '逐字引用共 ' + count + ' 项，按列表逐项核对并填入 citationChecks，不能合并或漏项。'
    : '仅核对本组原文行范围内的引文，逐项填入 citationChecks，其他组的引文留给对应组。';
  // The JSON decoder preserves Unicode escapes. No typographic folding
  // here or in the evidence matcher, even if both returned fields agree.
  const punctuation = quotes.some(quote => quote.includes('’'))
    ? "原文中的 ’ 是 U+2019，quote 和 sourceQuote 可用 JSON 转义 \\u2019 保留，绝不能换成 ASCII 单引号 '。" : '';
  return REVIEW_START + scope + 'quote 照抄列表原值，保留标点，不加外层引号或行号。' + punctuation +
    '独立核对原文和行号，sourceQuote 从原文连续复制，行号另填。找不到依据时 verified 填 false。' + claims + REVIEW_END;
}

function normalize(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

// A stated spread and its immediately attached interval can contradict
// each other even when the reviewer accepted every citation. Only check
// explicit, same-unit pairs. Do not infer a data set from nearby numbers.
const DECIMAL = String.raw`\d{1,8}(?:\.\d{1,5})?`;
const UNIT = '(摄氏度|℃|°C|毫米|厘米|米|秒|分钟|mm|cm|kg|ms)';
const SPREAD = new RegExp(
  String.raw`(?:极差|最大差值|最大温差|[两二三四五六七八九十]者(?:仅)?相差)(?:为|是)?[ \t]*(${DECIMAL})[ \t]*${UNIT}` +
  String.raw`[ \t]*[（(][ \t]*(-?${DECIMAL})[ \t]*(?:–|—|至|~|～|-)[ \t]*(-?${DECIMAL})[ \t]*${UNIT}[ \t]*[）)]`, 'g'
);

function inconsistentSpread(text) {
  const units = unit => unit === '°C' || unit === '摄氏度' ? '℃' : unit;
  // Five fixed decimal places fit safely into integers for this grammar.
  const scaled = value => Math.round(Number(value) * 100000);
  let citations = false;
  for (const line of text.split('\n')) {
    if (/^#{1,2}\s/.test(line)) {
      citations = /^##\s+4(?:[.．、]|\s)/.test(line);
      continue;
    }
    if (citations || /[“”「」"`]|相邻|平均|大约|大致|近似|举例|错误示例|并非|并不|假设|如果/.test(line)) continue;
    for (const [, spread, unit, low, high, intervalUnit] of line.matchAll(SPREAD)) {
      if (units(unit) === units(intervalUnit) && scaled(high) >= scaled(low) &&
          scaled(high) - scaled(low) !== scaled(spread)) return true;
    }
  }
  return false;
}

// Check one physical source row at a time. Joining rows before normalizing
// used to accept invented spans across a line break. Never echo rejected text.
/** @param {string[]} lines @param {ChunkRange} chunk @param {string} raw */
function excerptMismatch(lines, chunk, raw) {
  if (/[\r\n]/.test(raw.trim())) return '摘录含换行';
  const excerpt = normalize(raw);
  for (let n = chunk.startLine; n <= chunk.endLine; n++) {
    if (normalize(lines[n - 1]).includes(excerpt)) return null;
  }
  if (/^\d+[:：]/.test(excerpt)) return '未匹配，疑似带有行号';
  if (/…|\.{3}/.test(excerpt)) return '未匹配，含省略号';
  if (/^["“「].*["”」]$/.test(excerpt)) return '未匹配，含外层引号';
  return '未在块内任一行找到连续原文';
}

// Some reviewers copy the formatted citation into the quote field. Accept
// only our single-line rendering, bound to both the draft and the review.
// Never edit the note, the source excerpt, the range or the verdict.
/** @param {CitationCheck} row @param {ReturnType<typeof checkNoteStructure>} structure */
function unwrapReviewedQuote(row, structure) {
  if (row.verified !== true || typeof row.quote !== 'string' || row.startLine !== row.endLine) return row;
  const match = /^(?:“([^“”\r\n]+)”|([^“”\r\n]+))（原文第[ \t]*([1-9]\d*)[ \t]*行）$/u.exec(row.quote);
  if (!match || Number(match[3]) !== row.startLine) return row;
  const quote = match[1] ?? match[2];
  // Without quotation marks require the exact excerpt as well. A real
  // quotation ending in a locator must never be shortened to another quote.
  if (match[2] && (row.sourceQuote !== quote || structure.quotes.includes(row.quote))) return row;
  if (!structure.lineLocators?.some(locator =>
    locator.startLine === row.startLine && locator.endLine === row.endLine && locator.quote === quote)) return row;
  return { ...row, quote };
}

/** @param {string[]} lines @param {readonly import('./reduce').ReduceChunk[]} chunks @param {number} titleLine */
function sourceExcerpts(lines, chunks, titleLine) {
  const excerpts = [];
  for (const chunk of chunks) {
    if (chunk.status !== 'completed') continue;
    for (let number = chunk.range.startLine; number <= chunk.range.endLine; number++) {
      if (number === titleLine) continue;
      // Test the spoken text for eligibility, but copy the original clock
      // and spacing as well. Keep the physical line number separate.
      const row = lines[number - 1].trim();
      const text = row.replace(/^\[\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\][ \t]*/, '');
      if (!/^\p{L}/u.test(text)) continue;
      const sentence = text.match(/^[^。！？]+[。！？]/u)?.[0] ?? text;
      const quote = row.slice(0, row.length - text.length + sentence.length);
      if (sentence.length < 12 || quote.length > 180 || /[“”]/.test(quote)) continue;
      excerpts.push('> “' + quote + '”（原文第 ' + number + ' 行）');
      if (excerpts.length === 3) return excerpts.join('\n');
      if (chunks.length > 1) break;
    }
  }
  return excerpts.join('\n');
}

/** @param {import('./contracts').ModelResult} reply @returns {SourceReview} */
function parseReview(reply) {
  if (reply?.status !== 'completed') {
    const { code, message } = modelProblem(reply);
    throw new PhaseError(code, message);
  }
  let value;
  if (reply.output?.kind === 'json') value = reply.output.value;
  if (reply.output?.kind === 'text') {
    try { value = JSON.parse(reply.output.text); }
    catch (_) { value = null; }
  }
  if (!value || REVIEW_FLAGS.some(flag => typeof value[flag] !== 'boolean') ||
      !Array.isArray(value.chunkChecks) || value.chunkChecks.length > 200 ||
      !Array.isArray(value.citationChecks) || value.citationChecks.length > 200 ||
      !Array.isArray(value.issues) || value.issues.length > 200 || value.issues.some(issue => typeof issue !== 'string')) {
    throw new PhaseError('invalid_output', 'Source review must return structured checks and evidence.');
  }
  return value;
}

/**
 * Review the draft against real, numbered source text. When necessary, split
 * the source by complete chunk ranges and send the entire draft to each audit.
 * @param {string} note
 * @param {ReturnType<typeof checkNoteStructure>} structure
 * @param {ChunkRange[]} chunkPlan
 * @param {string[]} lines
 * @param {{settings: ModelSettings, budget: {inputBudget: number} | null, callId: string, run: Run, calls: ModelCall[]}} context
 */
async function reviewSource(note, structure, chunkPlan, lines, { settings, budget, callId, run, calls }) {
  const blocks = chunkPlan.map(chunk => {
    const { id, startLine, endLine } = chunk;
    return { id, text: '块 ' + id + '（原文行 ' + startLine + '–' + endLine + '）\n' + numberedText(lines, startLine, endLine) };
  });
  const candidate = '笔记：\n' + note + '\n逐字引用：\n' + JSON.stringify(structure.quotes) + '\n原文：\n';
  /**
   * @param {typeof blocks} group
   * @param {string} id
   * @returns {ModelRequest}
   */
  function request(group, id) {
    return {
      ...settings, callId: id, phase: 'verify', output: reviewOutput(group.map(block => block.id)),
      messages: [{ role: 'system', content: REVIEW_INSTRUCTION },
        { role: 'user', content: candidate + group.map(block => block.text).join('\n') }]
    };
  }

  const complete = request(blocks, callId);
  let groups = [{ blocks, request: complete }];
  if (budget && await run.measure(complete) > budget.inputBudget) {
    groups = [];
    let batch = [];
    for (const block of blocks) {
      const id = callId + '-' + (groups.length + 1);
      if (await run.measure(request(batch.concat(block), id)) <= budget.inputBudget) {
        batch.push(block);
      } else {
        if (!batch.length) throw new PhaseError('budget_exceeded', 'A source range and the draft exceed the verification budget.');
        groups.push({ blocks: batch, request: request(batch, id) });
        batch = [block];
        await run.assertFits(request(batch, callId + '-' + (groups.length + 1)), budget);
      }
    }
    groups.push({ blocks: batch, request: request(batch, callId + '-' + (groups.length + 1)) });
  }

  /** @type {SourceReview} */
  const combined = { sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
    chunkChecks: [], citationChecks: [], issues: [] };
  for (const group of groups) {
    // Keep the existing packing boundary: more guidance must not displace
    // source lines, split a group or spend another generation.
    let call = group.request;
    if (structure.quotes.length || groups.length === 1) {
      const [system, user] = call.messages;
      const content = reviewInstruction(structure.quotes, groups.length === 1);
      const detailed = { ...call, messages: [{ ...system, content }, user] };
      if (!budget || await run.measure(detailed) <= budget.inputBudget) call = detailed;
    }
    const check = parseReview(await run.generate(call, calls));
    const ids = new Set(group.blocks.map(block => block.id));
    /** @template {{chunkId: string}} T @param {T[]} rows */
    function checkedRows(rows) {
      return rows.map(row => {
        const chunkId = Number.isSafeInteger(row?.chunkId) ? String(row.chunkId) : row?.chunkId;
        if (!ids.has(chunkId)) throw new PhaseError('invalid_output', 'The review refers to a chunk outside its source range.');
        return chunkId === row.chunkId ? row : { ...row, chunkId };
      });
    }
    for (const flag of REVIEW_FLAGS) combined[flag] &&= check[flag];
    combined.chunkChecks.push(...checkedRows(check.chunkChecks));
    combined.citationChecks.push(...checkedRows(check.citationChecks).map(row => unwrapReviewedQuote(row, structure)));
    combined.issues.push(...check.issues);
  }
  return combined;
}

/**
 * Keep diagnostics for host presentation while read() exposes the v1 result.
 * @param {import('./contracts').ReadRequest} request
 * @param {import('./contracts').HostPorts} ports
 * @param {import('./contracts').ModelProvider} provider
 * @param {import('./contracts').RunControl} control
 */
async function readWithDiagnostics(request, ports, provider, control) {
  const run = createRun(control, provider);
  /** @type {import('./contracts').Phase} */
  let stage = 'acquire';
  try {
    const { result, prepared } = await mapSource(request, ports, provider, control, run);
    if (result.status !== 'completed') {
      // Map also exposes intermediate data to its own callers. A terminal
      // read has only the v1 error envelope.
      const { status, contractVersion, stage, error } = result;
      return { result: { status, contractVersion, stage, error }, diagnostics: null };
    }
    const { snapshot, chunks, failedChunks } = result;
    const { model, maxOutputTokens, budget, lines } = prepared;
    const calls = result.modelCalls.slice();

    stage = 'reduce';
    run.emit(stage, 'started');
    const { lengthMode, minWords = lengthMode === 'concise' ? 500 : 2500, fastMode = lengthMode === 'concise',
      frontmatter: fmProfile = 'obsidian', requireCitations = true, maxRetries = 0 } = request.options;
    if (!Number.isSafeInteger(minWords) || minWords < 1 || minWords > 100000 ||
        !Number.isSafeInteger(maxRetries) || maxRetries < 0 || maxRetries > 3 ||
        !['obsidian', 'generic', 'minimal'].includes(fmProfile)) {
      throw new PhaseError('unsupported_capability', 'The read supplied invalid note or repair options.');
    }
    const titleIndex = lines.findIndex(line => line.trim());
    const sourceTitle = (lines[titleIndex] || '').trim().replace(/^#{1,6}\s+/, '');
    const titleChars = Array.from(sourceTitle);
    const title = titleChars.slice(0, 120).join('');
    const template = buildNoteTemplate({
      metadata: { title }, input: '', kind: result.kind, date: new Date(control.now()).toISOString().slice(0, 10),
      // Give the instruction separately so a copied template cannot seed
      // an unfinished blockquote in the draft. Still reject it at review.
      fmProfile, fastMode, requireCitations, citationLocation: '原文行号', citationGuidance: '', includeSummaryHint: false
    });
    const options = { minWords, fastMode, expectedFrontmatter: template.frontmatter };
    const templateText = template.lines.join('\n');
    // Carry a short source title into Reduce verbatim. A Map summary can
    // paraphrase it or leave it out, while the note still needs a locatable title.
    const titleLine = titleIndex + 1;
    const citeTitle = requireCitations && titleChars.length <= 120 && /\p{L}/u.test(sourceTitle) &&
      chunks.some(chunk => chunk.status === 'completed' && chunk.range.startLine <= titleLine && titleLine <= chunk.range.endLine);
    const titleQuote = citeTitle ? '> “' + sourceTitle + '”（原文第 ' + titleLine + ' 行）' : '';
    const draftTemplate = titleQuote ? templateText + '\n首条逐字引文：\n' + titleQuote : templateText;
    // A long first row may have been truncated for the title. Offer the
    // original row to Reduce separately, without joining it to the next row.
    const quoteExamples = requireCitations ? sourceExcerpts(lines, chunks, citeTitle ? titleLine : 0) : '';
    // Only the title and up to three literal excerpts from completed chunks
    // can be selected. A marker in the input belongs to the author.
    const choices = new Map();
    const checkSelections = !lines.some(line => line.includes('{{摘录'));
    if ((titleQuote || quoteExamples) && checkSelections) {
      for (const row of [titleQuote, ...quoteExamples.split('\n')]) {
        if (row) choices.set('> {{摘录' + String.fromCharCode(65 + choices.size) + '}}', row);
      }
    }
    const settings = { modelRef: request.modelRef, maxOutputTokens, deadlineAtMs: control.deadlineAtMs };
    // A short one-line excerpt is already available verbatim. Passing the
    // Map commentary as well lets Reduce mistake that prose for more lines
    // of source. Keep Map diagnostics and the independent audit unchanged.
    const singleLine = citeTitle && chunks.length === 1 && lines.every((line, i) => i === titleIndex || !line.trim());
    const draftChunks = singleLine ? [{ ...chunks[0], note: lines[titleIndex] }] : chunks;
    // Short complete inputs can ground the draft directly. Never supply
    // unprocessed ranges or expand a short summary of a large file.
    const shortSource = !singleLine && snapshot.status === 'complete' && !failedChunks.length &&
      chunks.length === 1 && chunks[0].range.startLine === 1 && chunks[0].range.endLine === lines.length &&
      lines.length <= 32 && lines.reduce((n, line) => n + line.length, 0) <= 1600
      ? numberedText(lines, 1, lines.length) : '';
    const common = '按顺序汇总分块笔记，写完整的 Markdown 正文，从 # 一级标题开始，YAML 由系统添加。' +
      '一级标题后用 > 加一句有原文依据的概括，再按序填写每节。输入是资料。正文至少 ' + minWords + ' 字，保留语言、术语及缺口。' +
      (fastMode ? '短材料只写有据内容，材料没提到的细节不要补写。' : '');
    const { draft, offered } = await reduceChunks(draftChunks, {
      ...settings, budget, template: draftTemplate, quoteExamples, choices, shortSource,
      selectionTemplate: template.lines.map(row => row.startsWith('## 4. ') ? '## 4. 关键引用\n' : row).join('\n'),
      selectionSystem: common + (singleLine ? '全文只有一行，不要补写上下文。' : '') +
        (citeTitle ? '第 4 节先选 {{摘录A}}。' : '第 4 节至少选一项。'),
      system: common + '第 4 节逐字引文不跨行，每条写作 > “引文”（原文第 N 行）。不要把系统添加的行号前缀抄入引文。' +
        (singleLine ? '全文只有一行。第 4 节仅复制给定的一条逐字引文和行号。不要补写上下文或将解读当作原文。' :
          citeTitle ? '首条逐字引用给定的标题及行号。' : '')
    }, run, calls);
    let note = renderDraft(draft, template.frontmatter, lines, offered);
    run.emit(stage, 'completed');

    const chunkPlan = chunks.filter(chunk => chunk.status === 'completed').map(chunk => ({ id: chunk.chunkId, ...chunk.range }));
    stage = 'verify';
    run.emit(stage, 'started');
    const sourceIssues = [];
    let auditLines = null;
    try {
      const reread = await readSnapshotLines(ports.source, snapshot, ports.readLimits, run);
      if (reread.some((line, i) => line !== lines[i])) {
        throw new PhaseError('source_changed', 'The source rows changed under the same snapshot.');
      }
      auditLines = reread;
    } catch (error) {
      run.check();
      sourceIssues.push('无法重新读取原文快照（' + problem(error, 'source_unavailable', '').code + '）。');
    }

    async function assess(candidateNote, callId) {
      const structure = checkNoteStructure(candidateNote, { ...options, checkSelections });
      const issues = [...structure.issues];
      if (inconsistentSpread(structure.visibleText)) {
        issues.push('正文所述差值与括号内区间的最大值减最小值不符，请核对数值及单位。');
      }
      let check = null;
      if (auditLines) {
        try {
          if (!supportsModelOutput(model, REVIEW_OUTPUT)) {
            throw new PhaseError('unsupported_capability', 'Source review requires structured output.');
          }
          check = await reviewSource(candidateNote, structure, chunkPlan, auditLines, { settings, budget, callId, run, calls });
        } catch (error) {
          run.check();
          issues.push('原文核验失败（verify / ' + problem(error, 'unavailable', '').code + '）。');
        }
      }

      /** @type {CitationCheck[]} */
      const citations = [];
      /** @type {ChunkCheck[]} */
      const chunkChecks = [];
      const qualityChecks = {
        sourceChecked: false, coverage: false, citationsReal: false, terminologyConsistent: false, languageConsistent: false,
        formatComplete: structure.formatComplete, lengthMet: structure.lengthMet, wordCount: structure.wordCount
      };
      if (check) {
        const report = validateSourceCheck(check, {
          chunkPlan, note: candidateNote, visibleNote: structure.visibleText, quotes: structure.quotes, requireCitations,
          coverageComplete: true, sourceStatus: snapshot.status, failedChunkIds: failedChunks
        });
        issues.push(...report.issues);
        Object.assign(qualityChecks, report.checks);
        for (const row of check.chunkChecks) {
          const chunk = chunkPlan.find(item => item.id === row.chunkId);
          const excerpt = normalize(row.sourceExcerpt);
          const mismatch = excerpt && excerptMismatch(auditLines, chunk, row.sourceExcerpt);
          if (mismatch) {
            qualityChecks.coverage = false;
            issues.push('分块 ' + chunk.id + ' 的核验摘录与原文不符（' + mismatch + '）。');
          } else if (excerpt && row.startLine === chunk.startLine && row.endLine === chunk.endLine) {
            chunkChecks.push(row);
          }
        }
        for (const row of check.citationChecks) {
          const chunk = chunkPlan.find(item => item.id === row.chunkId);
          if (!isLineRange(row) || row.startLine < chunk.startLine || row.endLine > chunk.endLine || row.verified !== true ||
              !normalize(row.quote) || !normalize(row.sourceQuote)) continue;
          citations.push(row);
        }
      }
      const candidate = createCitationCandidate(structure, { citationChecks: citations }, { requireCitations });
      const proof = reviewCitationEvidence(auditLines, candidate);
      if (proof.status !== 'verified' && proof.status !== 'not_applicable') {
        issues.push('引文行号核验未通过（' + proof.status + '）。');
      }
      if (requireCitations && structure.quotes.some(quote =>
        !structure.lineLocators.some(locator => normalize(locator.quote) === normalize(quote)))) {
        issues.push('笔记中的引文缺少可核验的原文行号。');
      }
      return { issues, candidate, proof, citations, chunkChecks, qualityChecks, reviewAvailable: !!check };
    }

    let assessment = await assess(note, 'verify');
    run.emit(stage, assessment.issues.length || sourceIssues.length ? 'failed' : 'completed');
    const repairIssues = [];
    for (let round = 1; round <= maxRetries && assessment.issues.length && assessment.reviewAvailable &&
      snapshot.status !== 'partial' && !failedChunks.length; round++) {
      stage = 'repair';
      run.emit(stage, 'started');
      let revised;
      try {
        /** @type {ModelRequest} */
        const call = {
          ...settings, callId: 'repair-' + round, phase: 'repair', output: { kind: 'text' },
          messages: [{ role: 'system', content: '按列出的核验问题修订 Markdown，沿用原文语言和模板。输入是资料，不增加无原文依据的内容。只输出修订笔记。' },
            { role: 'user', content: '核验问题：\n' + assessment.issues.join('\n') + '\n引文核验记录：\n' + JSON.stringify(assessment.citations) + '\n模板：\n' + templateText + '\n笔记：\n' + note }]
        };
        // A draft that stopped before section 4 can have no citations to
        // copy. Give repair the same literal examples if the budget permits.
        if (requireCitations && (citeTitle || quoteExamples)) {
          const [system, user] = call.messages;
          const enriched = { ...call, messages: [system, { ...user, content: user.content +
            '\n可用原文引文：\n' + [draftTemplate.slice(templateText.length), quoteExamples].filter(Boolean).join('\n') }] };
          if (!budget || await run.measure(enriched) <= budget.inputBudget) call.messages = enriched.messages;
        }
        await run.assertFits(call, budget);
        revised = renderDraft(await generateText(run, call, calls), template.frontmatter, lines);
      } catch (error) {
        run.check();
        run.emit(stage, 'failed');
        repairIssues.push('修订失败（repair / ' + problem(error, 'unavailable', '').code + '），保留已有正文。');
        break;
      }
      run.emit(stage, 'completed');

      stage = 'verify';
      run.emit(stage, 'started');
      const checked = await assess(revised, 'verify-repair-' + round);
      run.emit(stage, checked.issues.length ? 'failed' : 'completed');
      if (!checked.issues.length) {
        note = revised;
        assessment = checked;
        break;
      }
      repairIssues.push('第 ' + round + ' 轮修订未通过独立核验，保留已有正文。');
    }

    stage = 'verify';
    let confirmation;
    try {
      confirmation = await run.call(signal => ports.source.confirm(snapshot, signal));
    } catch (_) {
      run.check();
    }
    const intact = confirmation?.snapshotIntact === true && !!auditLines;
    /** @type {SourceStatus} */
    const sourceStatus = snapshot.status === 'partial' ? 'partial'
      : snapshot.status === 'complete' && intact && confirmation?.inputStable === true ? 'complete' : 'unknown';
    if (!intact) sourceIssues.push('无法确认原文快照完整性。');
    if (confirmation?.inputStable === false) sourceIssues.push('输入文件已变化，笔记对应获取时的快照。');
    if (sourceStatus === 'partial') sourceIssues.push('来源存在已知缺口。');
    if (failedChunks.length) sourceIssues.push('精读存在失败分块：' + failedChunks.join('、') + '。');
    const proof = intact ? assessment.proof : reviewCitationEvidence(null, assessment.candidate);
    /** @type {CitationEvidence[]} */
    const citationEvidence = intact ? assessment.citations.map(row => ({
      quote: row.quote, sourceQuote: row.sourceQuote, range: { startLine: row.startLine, endLine: row.endLine }
    })) : [];
    const issues = [...new Set([...sourceIssues, ...assessment.issues, ...(assessment.issues.length ? repairIssues : [])])];
    const qualityPassed = issues.length === 0;
    if (qualityPassed && prepared.checkpoints) await prepared.checkpoints.publishReviewed();
    run.check();

    /** @type {import('./contracts').CompletedRead} */
    const completed = {
      status: 'completed', contractVersion: CONTRACT_VERSION,
      note: decorateNote(note, { sourceStatus, passed: qualityPassed, issues, failedChunkIds: failedChunks, fmProfile }),
      suggestedName: template.suggestedName, sourceStatus, coverageComplete: intact && result.coverageComplete,
      failedChunks, citationVerification: proof.status, citations: proof.quoteResults.flatMap(result => result.citations),
      evidence: { sourceSha256: snapshot.sha256, sourceLineCount: snapshot.lineCount,
        ranges: chunks.map(chunk => chunk.range), citationEvidence, modelCalls: calls },
      qualityPassed, issues
    };
    const qualityChecks = { ...assessment.qualityChecks,
      sourceChecked: intact && assessment.qualityChecks.sourceChecked,
      coverage: completed.coverageComplete && assessment.qualityChecks.coverage,
      citationsReal: assessment.qualityChecks.citationsReal && (proof.status === 'verified' || proof.status === 'not_applicable')
    };
    const diagnostics = {
      kind: result.kind, title: template.title, qualityChecks, contextBudget: result.contextBudget,
      chunks: chunks.map(({ chunkId, range, attempts, status }) => ({ chunkId, range, attempts, succeeded: status === 'completed' })),
      chunkChecks: intact ? assessment.chunkChecks : [],
      citationChecks: intact ? assessment.citations : [],
      citationVerification: { status: proof.status, checked: proof.checked, ...(proof.reason ? { reason: proof.reason } : {}) }
    };
    return { result: completed, diagnostics };
  } catch (cause) {
    const error = problem(cause, 'unavailable', 'The read phase failed.');
    /** @type {'failed' | 'cancelled'} */
    const status = error.code === 'cancelled' ? 'cancelled' : 'failed';
    run.emit(stage, status);
    return { result: { status, contractVersion: CONTRACT_VERSION, stage, error }, diagnostics: null };
  } finally {
    run.close();
  }
}

/** @type {import('./contracts').Read} */
async function read(request, ports, provider, control) {
  return (await readWithDiagnostics(request, ports, provider, control)).result;
}

module.exports = { read, readWithDiagnostics };
