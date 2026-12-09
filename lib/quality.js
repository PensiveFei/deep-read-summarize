'use strict';

// These functions are self-contained so workflow.js can inline them into the
// coordination sandbox. They never evaluate YAML or read files themselves.
function extractNote(reply) {
  const unchanged = { note: reply, context: null };
  if (typeof reply !== 'string' || /^\s*---[ \t]*\r?\n/.test(reply)) return unchanged;
  const lines = reply.split('\n');
  function line(index) { return lines[index].replace(/\r$/, ''); }
  function slice(start, end) { return lines.slice(start, end).join('\n').replace(/\r$/, ''); }
  function outsideIsProse(value) {
    return value.length <= 512 && !/^(?: {0,3}(?:#{1,6}[ \t]|>|[-+*][ \t]|\d+[.)][ \t]|\||[\x60~]{3,})|[ \t]*---[ \t]*$)/m.test(value);
  }
  function looksLikeNote(value) {
    const front = value.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
    return !!front && /^title:[ \t]*\S/m.test(front[1]) && /^#[ \t]+\S/m.test(value.slice(front[0].length));
  }
  function extracted(note, kind, before, after) {
    const prefix = before.trim(), suffix = after.trim();
    return { note, context: { kind, before: prefix, after: suffix } };
  }

  // A short plain-text preamble can precede an otherwise ordinary note,
  // including one with its own code examples. Preserve that preamble.
  for (let i = 1; i < lines.length; i++) {
    if (!/^---[ \t]*$/.test(line(i))) continue;
    const prefix = slice(0, i);
    if (!outsideIsProse(prefix)) break;
    const candidate = lines.slice(i).join('\n');
    if (looksLikeNote(candidate)) return extracted(candidate, 'preamble', prefix, '');
  }

  // Treat only a single, closed top-level Markdown fence as an outer wrapper.
  // Longer or differently marked inner fences remain part of the note.
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const open = line(i).match(/^ {0,3}([\x60]{3,}|~{3,})(.*)$/);
    if (!open) continue;
    let end = i + 1;
    for (; end < lines.length; end++) {
      const close = line(end).match(/^ {0,3}([\x60]+|~+)[ \t]*$/);
      if (close && close[1][0] === open[1][0] && close[1].length >= open[1].length) break;
    }
    if (end === lines.length) return unchanged;
    blocks.push({ start: i, end, info: open[2].trim() });
    i = end;
  }
  if (blocks.length !== 1 || !/^(?:markdown|md)?$/i.test(blocks[0].info)) return unchanged;
  const block = blocks[0], before = slice(0, block.start), after = slice(block.end + 1);
  const candidate = slice(block.start + 1, block.end)
    .replace(/^(?:[ \t]*\r?\n)+/, '').replace(/(?:\r?\n[ \t]*)+$/, '');
  if (!outsideIsProse(before) || !outsideIsProse(after) || !looksLikeNote(candidate)) return unchanged;
  return extracted(candidate, 'fenced', before, after);
}

function checkNoteStructure(note, options) {
  const opts = options || {};
  const issues = [];
  if (typeof note !== 'string' || !note.trim()) {
    return { formatComplete: false, lengthMet: false, wordCount: 0, quotes: [], issues: ['笔记为空或不是字符串'] };
  }
  const text = note.trim().replace(/\r\n?/g, '\n');
  const front = text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  function scalar(raw) {
    const value = raw.trim();
    if (!value || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new Error('missing or invalid scalar');
    if (value[0] === '"') {
      const parsed = JSON.parse(value);
      if (typeof parsed !== 'string') throw new Error('expected string');
      return parsed;
    }
    if (value[0] === "'") {
      if (value.length < 2 || value[value.length - 1] !== "'" || /(^|[^'])'([^']|$)/.test(value.slice(1, -1))) throw new Error('invalid quoted scalar');
      return value.slice(1, -1).replace(/''/g, "'");
    }
    if (value[0] === '[') {
      if (value[value.length - 1] !== ']') throw new Error('invalid sequence');
      const tokens = [];
      let token = '', quote = '', escaped = false;
      for (const character of value.slice(1, -1)) {
        if (quote) {
          token += character;
          if (escaped) escaped = false;
          else if (quote === '"' && character === '\\') escaped = true;
          else if (character === quote) quote = '';
        } else if (character === '"' || character === "'") {
          quote = character; token += character;
        } else if (character === ',') {
          tokens.push(scalar(token)); token = '';
        } else token += character;
      }
      if (quote) throw new Error('unclosed quote');
      if (token.trim()) tokens.push(scalar(token));
      return tokens;
    }
    if (/:(?:[ \t]|$)|[\[\]{},]|^[!&*|>@`%#]|^[-?:](?:[ \t]|$)/.test(value)) throw new Error('invalid template scalar');
    const plain = value.replace(/[ \t]+#.*$/, '').trim();
    // Template values are strings. YAML null/booleans/numbers must stay quoted
    // instead of silently passing as a different native YAML type.
    if (/^(?:null|~|true|false|[-+]?(?:0o[0-7]+|0x[0-9a-f]+|[0-9]+(?:\.[0-9]*)?(?:e[-+]?[0-9]+)?|\.[0-9]+(?:e[-+]?[0-9]+)?|\.inf)|\.nan)$/i.test(plain)) throw new Error('template strings must be quoted');
    return plain;
  }
  function fields(lines) {
    const values = Object.create(null);
    for (const line of lines) {
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const match = line.match(/^([A-Za-z][\w-]*):[ \t]*(.*)$/);
      if (!match || Object.prototype.hasOwnProperty.call(values, match[1])) throw new Error('invalid or duplicate field');
      values[match[1]] = scalar(match[2]);
    }
    return values;
  }
  let frontmatterValid = !!front;
  if (!front) issues.push('缺少开头的 YAML frontmatter');
  else {
    try {
      const actual = fields(front[1].split('\n'));
      const expected = fields((opts.expectedFrontmatter || []).filter(line => line !== '---'));
      for (const key of Object.keys(expected)) {
        if (!Object.prototype.hasOwnProperty.call(actual, key) || JSON.stringify(actual[key]) !== JSON.stringify(expected[key])) {
          frontmatterValid = false;
          issues.push('frontmatter 字段缺失或不符合本次模板：' + key);
        }
      }
      if (!Object.prototype.hasOwnProperty.call(actual, 'title') || !actual.title) {
        frontmatterValid = false; issues.push('frontmatter 缺少有效 title');
      }
    } catch (error) {
      frontmatterValid = false;
      issues.push('frontmatter 不符合提供的标量/列表模板，或包含重复字段');
    }
  }
  const body = front ? text.slice(front[0].length) : text;
  // Ignore fenced examples when checking real headings and prose length.
  const prose = [];
  let fence = '', fenceLength = 0;
  let hiddenEnd = null;
  for (let line of body.split('\n')) {
    // Only the active block can close itself. Literal HTML inside a code
    // example and fence-looking lines inside a comment have no effect.
    if (!hiddenEnd) {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker) {
        if (!fence) { fence = marker[1][0]; fenceLength = marker[1].length; }
        else if (marker[1][0] === fence && marker[1].length >= fenceLength && /^\s*$/.test(line.slice(marker[0].length))) fence = '';
        continue;
      }
      if (fence || /^(?: {4}|\t)/.test(line)) continue;
    }
    let visible = '';
    while (line) {
      if (hiddenEnd) {
        const end = hiddenEnd.exec(line);
        if (!end) break;
        line = line.slice(end.index + end[0].length);
        hiddenEnd = null;
      } else {
        const open = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|<!--|<(script|style|noscript)(?=[\s/>]|$)/i.exec(line);
        if (!open) { visible += line; break; }
        visible += line.slice(0, open.index);
        if (open[1]) visible += open[0]; // Matched inline code span, including literal HTML.
        else hiddenEnd = open[2] ? new RegExp('</' + open[2] + '\\s*>', 'i') : /-->/;
        line = line.slice(open.index + open[0].length);
      }
    }
    if (!/^(?: {4}|\t)/.test(visible)) prose.push(visible);
  }
  const proseText = prose.join('\n');
  let sectionsComplete = /^#[ \t]+\S/m.test(proseText) && !fence;
  if (!/^#[ \t]+\S/m.test(proseText)) issues.push('缺少笔记一级标题');
  if (fence) issues.push('存在未闭合的代码围栏');
  const requiredCount = opts.fastMode ? 4 : 7;
  const sectionHeading = /^##[ \t]+(\d+)(?:[.．](?!\d)[ \t]*|、[ \t]*|[ \t]+)\S/;
  const headings = prose.map(line => sectionHeading.exec(line)?.[1]);
  for (let section = 1; section <= requiredCount; section++) {
    if (headings.filter(number => number === String(section)).length !== 1) {
      sectionsComplete = false;
      issues.push('必要章节缺失或重复：第 ' + section + ' 节');
    }
  }
  const countable = proseText.replace(/https?:\/\/[^\s)>\]]+/g, '');
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
  const ideographs = countable.match(cjk) || [];
  const words = countable.replace(cjk, ' ').match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || [];
  const wordCount = ideographs.length + words.length;
  const lengthMet = wordCount >= opts.minWords;
  if (!lengthMet) issues.push('正文篇幅不足：计数 ' + wordCount + '，要求至少 ' + opts.minWords + '（不计 frontmatter、代码块和链接地址）');
  const quotes = [];
  const lineLocators = [];
  function inlineText(value) {
    // Normalize display syntax only. Source evidence below remains literal so
    // emphasis cannot make an invented quote match a different source phrase.
    return value.replace(/!?\[([^\]\n]+)\]\([^\n)]*\)/g, '$1')
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(/(^|[^\w\\])([*_])(?=\S)([^\n]*?\S)\2/g, '$1$3')
      .replace(/(`+)([^`\n]+)\1/g, '$2');
  }
  const quoteStart = headings.indexOf('4');
  if (quoteStart !== -1) {
    const quoteLines = [];
    for (const line of prose.slice(quoteStart + 1)) {
      if (/^##[ \t]/.test(line)) {
        if (/^##[ \t]+4[.．]\d/.test(line)) continue;
        break;
      }
      quoteLines.push(line);
    }
    const locator = /(?:(?:原文[ \t]*)?第[ \t]*\d+[ \t]*(?:[-–][ \t]*\d+[ \t]*)?(?:行|页|章|节|段)|(?:lines?|pages?|chapter|section)[ \t]+\d+(?:[ \t]*[-–][ \t]*\d+)?|\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)/;
    const parentheticalLocator = new RegExp('[ \\t]*[（(]' + locator.source + '[）)]$', 'i');
    const signature = /^(?:—{1,2}|–|--)[ \t]*[\p{L}\p{M}\p{N}]+(?:[ \t.'’·-]+[\p{L}\p{M}\p{N}]+)*$/u;
    const creditLocator = new RegExp('[,，][ \\t]*' + locator.source + '$', 'i');
    function recordLocator(quote, label) {
      const range = label && /^(?:原文\s*)?第\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*行$|^lines?\s+(\d+)(?:\s*[-–]\s*(\d+))?$/i.exec(label.trim());
      if (!range) return;
      const startLine = Number(range[1] || range[3]);
      lineLocators.push({ quote, startLine, endLine: Number(range[2] || range[4] || startLine) });
    }
    const afterQuote = new RegExp('^[ \\t]*(?:[（(][ \\t]*(' + locator.source + ')[ \\t]*[）)]|[,，][ \\t]*(' + locator.source + ')(?=$|[ \\t。.;；]))', 'i');
    let blockQuotes = [], afterBlank = false;
    function recordQuote(quote, inBlockquote) {
      if (!quote) return;
      if (inBlockquote) blockQuotes.push(quote);
      if (!quotes.includes(quote)) quotes.push(quote);
    }
    for (const line of quoteLines) {
      const inBlockquote = line.startsWith('>');
      const credit = inlineText(line.replace(/^(?:>[ \t]*)+/, '')).trim();
      const location = credit.match(creditLocator);
      if (blockQuotes.length && location && signature.test(credit.slice(0, location.index).trimEnd())) {
        for (const quote of blockQuotes) recordLocator(quote, location[0].slice(1));
        blockQuotes = [];
        continue;
      }
      if (!line.trim()) { afterBlank = true; continue; }
      if (!inBlockquote || afterBlank) blockQuotes = [];
      afterBlank = false;
      // A blockquote can contain a quoted sentence followed by its location.
      // Prefer the explicit sentence so Markdown markers and locations do not become source text.
      const expression = /“([^”\n]+)”|「([^」\n]+)」|"([^"\n]+)"/g;
      let match, explicit = false;
      while ((match = expression.exec(line))) {
        explicit = true;
        const quote = inlineText(match[1] || match[2] || match[3]).trim();
        recordQuote(quote, inBlockquote);
        const label = line.slice(expression.lastIndex).match(afterQuote);
        if (label) recordLocator(quote, label[1] || label[2]);
      }
      if (!explicit && /^>[ \t]+/.test(line)) {
        // A trailing, explicitly labelled locator belongs to the citation,
        // not to the sentence. Do not remove arbitrary parenthetical prose.
        const content = inlineText(line.replace(/^(?:>[ \t]*)+/, '')).trim();
        const label = content.match(parentheticalLocator);
        const quote = content.replace(parentheticalLocator, '').trimEnd();
        if (label) recordLocator(quote, label[0].trim().slice(1, -1));
        recordQuote(quote, true);
      }
    }
  }
  return { formatComplete: frontmatterValid && sectionsComplete, lengthMet, wordCount, quotes, lineLocators, visibleText: inlineText(proseText), issues };
}

function validateSourceCheck(check, context) {
  const ctx = context || {};
  const issues = [];
  const gates = ['sourceChecked', 'coverage', 'citationsReal', 'terminologyConsistent', 'languageConsistent'];
  const results = {};
  for (const gate of gates) {
    results[gate] = !!check && check[gate] === true;
    if (!results[gate]) issues.push('原文核验未通过或缺失：' + gate);
  }
  if (check && Array.isArray(check.issues)) {
    issues.push(...check.issues.filter(issue => typeof issue === 'string' && issue.trim()));
  }
  const plan = ctx.chunkPlan || [];
  const chunkChecks = check && Array.isArray(check.chunkChecks) ? check.chunkChecks : [];
  const seen = new Set();
  for (const evidence of chunkChecks) {
    const chunk = evidence && plan.find(item => item.id === evidence.chunkId);
    if (!chunk || seen.has(evidence.chunkId) || evidence.startLine !== chunk.startLine || evidence.endLine !== chunk.endLine ||
        typeof evidence.sourceExcerpt !== 'string' || !evidence.sourceExcerpt.trim() || evidence.covered !== true) {
      results.coverage = false;
      issues.push('分块核验证据无效、重复或未覆盖');
    } else seen.add(evidence.chunkId);
  }
  if (plan.some(chunk => !seen.has(chunk.id))) {
    results.coverage = false; issues.push('原文核验未逐一覆盖全部分块');
  }
  if (ctx.coverageComplete !== true) {
    results.coverage = false; issues.push('获取结果缺少有效 totalLines，无法确认原文尾部是否完整覆盖');
  }
  // Unknown completeness is distinct from a known partial source. The caller
  // always displays the unknown state, but can still assess the text obtained.
  if (ctx.sourceStatus === 'partial' || (!ctx.sourceStatus && ctx.sourceComplete === false)) {
    results.coverage = false;
    issues.push('来源不完整：' + (ctx.textSource === 'repository-files' ? '本次只覆盖选定的仓库文件' : ctx.textSource === 'desc' ? '仅有视频简介，不能代替完整字幕或逐字稿' : '获取过程报告只有部分内容'));
  }
  if (ctx.failedChunkIds && ctx.failedChunkIds.length) {
    results.coverage = false; issues.push('精读仍有缺口，失败块：' + ctx.failedChunkIds.join(', '));
  }
  function normalize(value) { return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''; }
  const citationChecks = check && Array.isArray(check.citationChecks) ? check.citationChecks : [];
  const requiredQuotes = (ctx.quotes || []).map(normalize);
  const verifiedQuotes = [];
  for (const citation of citationChecks) {
    const chunk = citation && plan.find(item => item.id === citation.chunkId);
    const quote = normalize(citation && citation.quote);
    const valid = chunk && citation.verified === true && quote && requiredQuotes.includes(quote) &&
      normalize(ctx.visibleNote === undefined ? ctx.note : ctx.visibleNote).includes(quote) &&
      normalize(citation.sourceQuote).includes(quote) && typeof citation.location === 'string' && citation.location.trim() &&
      Number.isInteger(citation.startLine) && Number.isInteger(citation.endLine) &&
      citation.startLine >= chunk.startLine && citation.endLine >= citation.startLine && citation.endLine <= chunk.endLine;
    if (!valid) {
      results.citationsReal = false; issues.push('引用无法与笔记、原文摘录及分块行号对应');
    } else verifiedQuotes.push(quote);
  }
  if (ctx.requireCitations && (requiredQuotes.length === 0 || verifiedQuotes.length === 0)) {
    results.citationsReal = false; issues.push('未提交有效的原文引用核验记录');
  }
  for (const quote of ctx.quotes || []) {
    if (!verifiedQuotes.some(verified => verified === normalize(quote))) {
      results.citationsReal = false; issues.push('关键引用缺少对应的原文核验记录：' + quote);
    }
  }
  return { passed: issues.length === 0 && gates.every(gate => results[gate]), checks: results, issues, chunkChecks, citationChecks };
}

// Shared by the sandbox and host so the note saved by either entry point
// carries the same source and quality status. The input is the unmodified draft.
function decorateNote(note, context) {
  const ctx = context || {};
  const notices = {
    complete: '> 来源状态：完整（与本次提供的本地纯文本一致；不代表内容事实正确）。',
    partial: ctx.textSource === 'repository-files' ? '> 来源范围：本笔记选读同一次提交中的部分文件，仓库其他文件未核验。' : ctx.textSource === 'desc'
      ? '> 来源限制：本笔记仅依据视频简介生成，未取得完整字幕或逐字稿，不能代表完整视频内容的精读。'
      : '> 来源状态：部分（获取过程报告存在缺口，本笔记仅依据已取得的内容）。',
    unknown: '> 来源状态：未确认（已取得文本可能不完整，请对照原始来源核查）。'
  };
  const front = note.match(/^\s*---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  let prefix = front ? front[0] : '';
  let body = front ? note.slice(front[0].length).replace(/^\r?\n/, '') : note;
  if (!ctx.passed && front && ctx.fmProfile !== 'minimal' && (prefix.match(/^status:[^\r\n]*/gm) || []).length === 1) {
    prefix = prefix.replace(/^(status:[ \t]*)(?:"已完成"|'已完成'|已完成)([ \t]*(?:#[^\r\n]*)?)(\r?)$/m, '$1待核验$2$3');
  }
  // A drafting agent may repeat the notice it was given. Only remove the exact
  // fixed notices, never arbitrary user or model content.
  const oldVideoNotice = '> 来源限制：本次视频来源尚未确认为完整字幕或逐字稿，本笔记不能代表完整视频内容的精读。';
  const allNotices = Object.values(notices).concat(oldVideoNotice);
  for (const notice of allNotices) {
    const escaped = notice.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    body = body.replace(new RegExp('^[ \\t]*' + escaped + '[ \\t]*(?:\\r?\\n|$)', 'gm'), '');
  }
  body = body.replace(/^(?:\r?\n)+/, '');
  const sourceNotice = notices[ctx.sourceStatus] || notices.unknown;
  const blocks = [];
  if (ctx.sourceStatus === 'partial') blocks.push(sourceNotice);
  if (!ctx.passed) {
    function displayIssue(value) {
      let line = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (line.length > 240) line = line.slice(0, 240) + '…';
      return line.replace(/([\\`*_[\]{}<>!#])/g, '\\$1');
    }
    const issues = (ctx.issues || []).filter(function (issue) { return typeof issue === 'string' && issue.trim(); });
    const warning = ['> **质量提示：本笔记未通过检查，请对照原文复核。**'];
    if (ctx.failedChunkIds && ctx.failedChunkIds.length) warning.push('> 未成功精读的分块：' + ctx.failedChunkIds.join('、') + '。');
    if (issues.length) {
      warning.push('>', '> 需要复核：');
      issues.slice(0, 5).forEach(function (issue) { warning.push('> - ' + displayIssue(issue)); });
      if (issues.length > 5) warning.push('> - 另有 ' + (issues.length - 5) + ' 项，请查看本次精读结果中的完整问题列表。');
    } else warning.push('> 请查看本次精读结果中的质量详情。');
    blocks.push(warning.join('\n'));
  }
  if (ctx.sourceStatus !== 'partial') blocks.push(sourceNotice);
  return (prefix ? prefix.replace(/[\r\n]+$/, '') + '\n\n' : '') + blocks.join('\n\n') + '\n\n' + body;
}

module.exports = { extractNote, checkNoteStructure, validateSourceCheck, decorateNote };
