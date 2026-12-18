'use strict';

/**
 * Render the Markdown template and suggest a basename. The caller supplies the
 * date and chooses the output directory and the normalized length preset.
 * @param {{metadata?: {title?: string, author?: string, year?: string | number, url?: string},
 *   input: string, kind: string, kindLabel?: string, date: string, fmProfile?: import('./contracts').ReadOptions['frontmatter'],
 *   fastMode?: boolean, requireCitations?: boolean, citationLocation?: string, evidenceLocation?: string,
 *   attribution?: string, citationGuidance?: string, includeSummaryHint?: boolean}} options
 */
function buildNoteTemplate({
  metadata = {}, input, kind, kindLabel = kind, date, fmProfile = 'obsidian', fastMode,
  requireCitations, citationLocation = '', evidenceLocation = '', attribution = '', includeSummaryHint = true,
  citationGuidance = '本节逐字引文统一使用中文双引号“…”、「…」、英文双引号或 Markdown 引用块，并标注真实来源；不要用元数据、普通叙述或推测时间戳充当引文。'
}) {
  // JSON-quoted strings are YAML double-quoted scalars for these fields.
  function yamlStr(value) { return JSON.stringify(value == null ? '' : String(value)); }
  const title = String(metadata.title || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim() || '未命名内容';
  let safeTitle = title.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') || '未命名内容';
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(safeTitle)) safeTitle = '_' + safeTitle;

  function utf8Prefix(value, budget) {
    let result = '', bytes = 0;
    for (const character of value) {
      const point = character.codePointAt(0);
      const size = point <= 127 ? 1 : point <= 2047 ? 2 : point <= 65535 ? 3 : 4;
      if (bytes + size > budget) break;
      result += character;
      bytes += size;
    }
    return result;
  }

  if (safeTitle !== title || utf8Prefix(safeTitle, 197) !== safeTitle) {
    // Distinguish titles that would otherwise acquire the same sanitized name.
    let hash = 2166136261;
    for (let i = 0; i < title.length; i++) { hash ^= title.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    const suffix = ('00000000' + (hash >>> 0).toString(16)).slice(-8);
    safeTitle = (utf8Prefix(safeTitle, 188).replace(/[. ]+$/, '') || '未命名内容') + '-' + suffix;
  }

  const noteTitle = '《' + title + '》深度精读笔记';
  const tags = 'tags: [' + yamlStr('精读') + ', ' + yamlStr(kindLabel) + ']';
  const url = yamlStr(metadata.url || input);
  const fm = ['---', 'title: ' + yamlStr(noteTitle)];
  if (fmProfile === 'obsidian') {
    fm.push('aliases: [' + yamlStr(title) + ']', 'author: ' + yamlStr(metadata.author), 'year: ' + yamlStr(metadata.year),
      'type: ' + yamlStr(kind), 'url: ' + url, tags, 'created: ' + date, 'status: 已完成');
  } else if (fmProfile === 'generic') {
    fm.push('date: ' + date, 'author: ' + yamlStr(metadata.author), 'year: ' + yamlStr(metadata.year),
      'docType: ' + yamlStr(kind), 'sourceUrl: ' + url, tags, 'status: 已完成');
  } else {
    fm.push('date: ' + date, 'sourceUrl: ' + url, tags);
  }
  fm.push('---');

  const lines = fm.concat([
    '# ' + noteTitle, '',
    ...(includeSummaryHint ? ['> 一句话核心概括。', ''] : []),
    '## 1. 概述（主题/背景/核心问题/总体结论，篇幅与整篇笔记相协调）', '',
    '## 2. 结构拆解（按主题组织，含详细要点；关键结论标注原文出处）' + evidenceLocation + attribution, '',
    '## 3. 关键概念与术语表（表格）', '',
    '## 4. 关键引用（仅关键结论' + (requireCitations ? '，必须标注' + citationLocation : '') + '）'
  ]);
  if (citationGuidance) lines.push(citationGuidance);
  if (!fastMode) {
    lines.push('', '## 5. 批判性分析（论证强处/弱处/可质疑之处）', '',
      '## 6. 个人思考与应用（与已有知识联系、如何应用、行动要点）', '',
      '## 7. 延伸阅读（相关主题/作者其他作品/参考文献）', '');
  }
  lines.push('---', '*笔记整理于 ' + date + '*', '');
  return { title, suggestedName: safeTitle + '.md', frontmatter: fm, lines };
}

function extractNote(reply, { allowHeaderless = false } = {}) {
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
    if (!front && allowHeaderless) return /^#[ \t]+\S/.test(value);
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

// Some text responses serialize the whole template as one JSON string,
// occasionally dropping only the opening quote. Never unescape Markdown
// fragments, code samples or individual paths inside an ordinary note.
function decodeSerializedDraft(reply) {
  if (typeof reply !== 'string') return reply;
  const line = reply.trim();
  if (/[\r\n]/.test(line) || !/^"?---\\ntitle: \\"/.test(line) || !line.endsWith('"')) return reply;
  const encoded = line.startsWith('"') ? line : '"' + line;
  let draft;
  try { draft = JSON.parse(encoded); } catch { return reply; }
  if (JSON.stringify(draft) !== encoded || !/\n---\n\n?# [^\s]/.test(draft)) return reply;
  return draft;
}

// A standalone Markdown rule before a fenced, complete note can look like
// the start of YAML. Only remove it when the entire remainder is one closed
// Markdown block with its own frontmatter. Preserve all ambiguous drafts.
function unwrapRuledDraft(reply) {
  if (typeof reply !== 'string') return reply;
  const rule = reply.match(/^---[ \t]*\r?\n(?:[ \t]*\r?\n)+(?=(?:\x60{3,}|~{3,})(?:markdown|md)[ \t]*\r?\n---[ \t]*\r?\n)/i);
  if (!rule) return reply;
  const { note, context } = extractNote(reply.slice(rule[0].length));
  return context?.kind === 'fenced' && !context.before && !context.after ? note : reply;
}

// Also embedded alongside checkNoteStructure in the standalone DSH workflow.
function scanProse(rows, visit) {
  let fence = '', fenceLength = 0, fenceDepth = 0;
  let hiddenEnd = null, hiddenDepth = 0, fullText, rowEnd = -1;
  for (const [index, raw] of rows.entries()) {
    rowEnd += 1 + raw.length;
    let line = raw;
    // Only the active block can close itself. Literal HTML inside a code
    // example and fence-looking lines inside a comment have no effect.
    if (!hiddenEnd) {
      const prefix = line.match(/^ {0,3}(?:>[ \t]{0,4})+/)?.[0] || '';
      const depth = prefix.split('>').length - 1;
      // A fenced example inside a blockquote ends with that container.
      if (fence && depth < fenceDepth) fence = '';
      if (fence && depth > fenceDepth) continue;
      const content = line.slice(prefix.length);
      const marker = content.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker) {
        const info = content.slice(marker[0].length);
        if (fence) {
          if (marker[1][0] === fence && marker[1].length >= fenceLength && !info.trim()) fence = '';
          continue;
        }
        // Backticks in the info string exclude an opening backtick fence.
        if (marker[1][0] !== '`' || !info.includes('`')) {
          fence = marker[1][0]; fenceLength = marker[1].length; fenceDepth = depth;
          continue;
        }
      }
      if (fence || /^(?: {4}|\t)/.test(line)) continue;
    }
    let visible = '';
    while (line) {
      if (hiddenEnd) {
        const end = hiddenEnd.exec(line);
        if (!end) break;
        line = line.slice(end.index + end[0].length);
        if (end[1]) { hiddenDepth++; continue; }
        if (hiddenDepth > 1) { hiddenDepth--; continue; }
        hiddenDepth = 0;
        hiddenEnd = null;
      } else {
        const open = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|<!--|<(script|style|noscript|pre|code|textarea|template)(?=[\s/>]|$)|<([a-z][\w:-]*)(?=\s|$)/i.exec(line);
        if (!open) { visible += line; break; }
        const before = line.slice(0, open.index);
        visible += before;
        if (open[1] || (before.match(/\\+$/)?.[0].length || 0) % 2) visible += open[0];
        else if (open[3]) {
          // An opening tag can span Markdown lines. Only inspect attributes
          // up to the tag boundary, never the text of a following element.
          fullText ??= rows.join('\n');
          const start = rowEnd - line.length + open.index + open[0].length;
          const attrs = /^(?:[^<>"']|"[^"]*"|'[^']*')*/.exec(fullText.slice(start))[0];
          // A style attribute alone is not evidence of invisibility. A
          // visible but unsupported quote must stay in the review.
          const style = /\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i.exec(attrs);
          if (/\shidden(?=\s|=|\/|$)/i.test(attrs) ||
              (style && /(?:^|["';])\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\b/i.test(style[1]))) {
            hiddenEnd = new RegExp('<(' + open[3] + ')(?=[\\s/>]|$)|</' + open[3] + '\\s*>', 'i');
            hiddenDepth = 1;
          } else visible += open[0];
        } else hiddenEnd = open[2] ? new RegExp('</' + open[2] + '\\s*>', 'i') : /-->/;
        line = line.slice(open.index + open[0].length);
      }
    }
    if (!/^(?: {4}|\t)/.test(visible)) visit(visible, index);
  }
  return fence;
}

// Some models drop the Markdown prefix or wrap the marker in quote marks.
// Match the entire line. Never discard added text or a model-supplied locator.
function selectionKey(line, remaining) {
  // An echoed menu row must reproduce the entire offered quotation and
  // its locator. Never discard an edited right-hand side.
  const echoed = /^(?:> )?(\{\{摘录[A-D]\}\}) → (.+)$/.exec(line.trimEnd());
  if (echoed) {
    const key = '> ' + echoed[1];
    return remaining.get(key) === echoed[2] ? key : null;
  }
  const match = /^(?:(?:> )?(\{\{摘录[A-D]\}\})|> “(\{\{摘录[A-D]\}\})”)$/.exec(line.trimEnd());
  return match && '> ' + (match[1] || match[2]);
}

// An empty concise section may be followed by its footer or by a copy
// of the footer rule alone. Only normalize when the entire intervening
// block consists of distinct offered quotations or selections.
function footerAdjustment(rows, index, frontmatter, remaining) {
  if (!remaining.size || !/^## 4\. 关键引用(?:（仅关键结论，必须标注原文行号）)?$/.test(rows[index - 1]?.trimEnd())) return false;
  const date = frontmatter.find(row => /^(?:created|date): \d{4}-\d{2}-\d{2}$/.test(row));
  if (!date) return false;
  const stamp = '*笔记整理于 ' + date.slice(-10) + '*';
  const move = rows[index + 1]?.trimEnd() === stamp;
  let end = rows.length;
  if (!move) {
    while (end > index && !rows[end - 1].trim()) end--;
    if (rows[end - 1]?.trimEnd() !== stamp || rows[end - 2]?.trimEnd() !== '---') return false;
    end -= 2;
  }
  const allowed = new Set(remaining.values());
  let hasSelection = false;
  for (let i = index + (move ? 2 : 1); i < end; i++) {
    const line = rows[i].trimEnd();
    if (!line) continue;
    const tag = selectionKey(line, remaining);
    if (tag) hasSelection = true;
    if (!allowed.delete(tag ? remaining.get(tag) : line)) return false;
  }
  return hasSelection && (move ? 'move' : 'duplicate');
}

// Resolve only explicit selections offered to this draft, before review.
// Don't interpret examples in code, hidden blocks, or regular prose.
function formatSourceQuotes(note, sourceLines, offered, frontmatter) {
  if (!sourceLines || (!note.includes('{{摘录') && !/^> [1-9]\d*: /m.test(note) &&
      !(offered?.size === 1 && /^> (?:“|摘录A$)/m.test(note)))) return note;
  const remaining = new Map(offered);
  // A model may copy the entire one-line source instead of its selection
  // token. Bind only this exact alternative to the same single-use offer,
  // before review. Never infer a position for a fragment or edit a locator.
  let wholeLine = '';
  const first = '> {{摘录A}}';
  if (remaining.size === 1 && remaining.has(first)) {
    const n = sourceLines.findIndex(row => row.trim());
    const text = sourceLines[n];
    if (n >= 0 && !/[“”<>`\r\n]/.test(text) && sourceLines.every((row, i) => i === n || !row.trim())) {
      const bare = '> “' + text + '”';
      if (remaining.get(first) === bare + '（原文第 ' + (n + 1) + ' 行）') wholeLine = bare;
    }
  }
  // A row that includes its own number might be a literal list item.
  const candidates = new Set();
  for (const row of note.matchAll(/^> ([1-9]\d*: .*)$/gm)) candidates.add(row[1]);
  if (candidates.size) {
    for (const row of sourceLines) candidates.delete(row.trim());
  }
  let inQuotes = false;
  let footer = -1;
  const rows = note.split('\n');
  // The visitor rewrites rows. Keep the scanner's offsets tied to the draft.
  scanProse(rows.slice(), (visible, index) => {
    const line = visible.replace(/\r$/, '');
    // The prose scanner is not an HTML renderer. If a container could hide
    // content, leave further markers unresolved for the structure check.
    if (remaining.size && /<[a-z][\w:-]*\s[^<>]*\b(?:hidden\b|style\s*=)/i.test(line)) remaining.clear();
    if (inQuotes && line === '---' && visible === rows[index]) {
      const adjustment = footerAdjustment(rows, index, frontmatter, remaining);
      if (adjustment === 'move') { footer = index; return; }
      if (adjustment === 'duplicate') { rows[index] = visible.endsWith('\r') ? '\r' : ''; return; }
    }
    if (/^#{1,2}[ \t]|^---[ \t]*$/.test(line)) {
      inQuotes = /^##[ \t]+4(?:[.．](?!\d)[ \t]*|、[ \t]*|[ \t]+)\S/.test(line);
      return;
    }
    if (!inQuotes || visible !== rows[index]) return;
    // A model may omit the braces in the Markdown selection. Only accept
    // that exact blockquote for a sole, complete source line. If the label
    // occurs in the source it could itself be quoted text.
    const soleSelection = wholeLine && (line === wholeLine ||
      (line === '> 摘录A' && !wholeLine.includes('摘录A')));
    const tag = soleSelection ? first : selectionKey(line, remaining);
    const ending = visible.endsWith('\r') ? '\r' : '';
    if (remaining.has(tag)) {
      rows[index] = remaining.get(tag) + ending;
      remaining.delete(tag);
      return;
    }
    if (!line.startsWith('> ') || !candidates.has(line.slice(2))) return;
    const match = /^> ([1-9]\d*): (\p{L}[^“”\x60<>]*)$/u.exec(line);
    if (match && sourceLines[Number(match[1]) - 1] === match[2]) {
      rows[index] = '> “' + match[2] + '”（原文第 ' + match[1] + ' 行）' + ending;
    }
  });
  if (footer >= 0) {
    // Keep each position's original line ending, including a missing final LF.
    let end = rows.length;
    while (end > footer && !rows[end - 1].trim()) end--;
    const tail = rows.slice(footer, end).map(row => row.replace(/\r$/, ''));
    tail.push(...tail.splice(0, 2));
    for (const [i, row] of tail.entries()) rows[footer + i] = row + (rows[footer + i].endsWith('\r') ? '\r' : '');
  }
  return rows.join('\n');
}

// A bare Markdown rule plus a title can be mistaken for YAML ending at
// the footer. Only remove the rule for the exact local title, summary,
// section opening and dated footer. Never discard an intervening field.
function unwrapBodyRule(note, frontmatter) {
  const start = /^---[ \t]*\r?\n(?=# ([^\r\n]+)\r?\n(?:[ \t]*\r?\n)*> \S[^\r\n]*\r?\n(?:[ \t]*\r?\n)*## 1\. \S)/.exec(note);
  if (!start || !frontmatter.includes('title: ' + JSON.stringify(start[1]))) return note;
  const body = note.slice(start[0].length);
  const end = /\r?\n---[ \t]*\r?\n\*笔记整理于 (\d{4}-\d{2}-\d{2})\*\s*$/.exec(body);
  if (!end || !frontmatter.some(row => row === 'created: ' + end[1] || row === 'date: ' + end[1])) return note;
  if (/^[ \t]*---[ \t]*$/m.test(body.slice(0, end.index))) return note;
  return body;
}

function renderDraft(reply, frontmatter, sourceLines, offered) {
  const { note } = extractNote(unwrapRuledDraft(decodeSerializedDraft(reply)), { allowHeaderless: true });
  // Core knows these fields before generation. Supply them for a Markdown
  // body, and let validation check any frontmatter the model returned.
  const formatted = formatSourceQuotes(unwrapBodyRule(note, frontmatter), sourceLines, offered, frontmatter);
  if (/^\s*#[ \t]+\S/.test(formatted)) return frontmatter.join('\n') + '\n\n' + formatted.trimStart();
  return stripReviewFlags(formatted);
}

// A model may echo audit booleans into the YAML. These are never metadata
// or evidence. Strip only these standalone flags, not invalid template data.
function stripReviewFlags(note) {
  if (typeof note !== 'string') return note;
  return note.replace(/^\s*---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/, header =>
    header.replace(/^(?:sourceChecked|coverage|citationsReal|languageConsistent|terminologyConsistent|qualityPassed|sourceComplete|coverageComplete):[ \t]*(?:true|false)[ \t]*\r?\n/gm, ''));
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
  const fence = scanProse(body.split('\n'), line => prose.push(line));
  const proseText = prose.join('\n');
  let sectionsComplete = /^#[ \t]+\S/m.test(proseText) && !fence;
  if (opts.checkSelections && proseText.includes('{{摘录')) {
    sectionsComplete = false;
    issues.push('存在未展开或重复的摘录标记，请核对原文。');
  }
  if (!/^#[ \t]+\S/m.test(proseText)) issues.push('缺少笔记一级标题');
  if (fence) issues.push('存在未闭合的代码围栏');
  const requiredCount = opts.fastMode ? 4 : 7;
  const sectionHeading = /^##[ \t]+(\d+)(?:[.．](?!\d)[ \t]*|、[ \t]*|[ \t]+)\S/;
  const headings = prose.map(line => sectionHeading.exec(line)?.[1]);
  // The template's summary is an instruction. Even a positive model review
  // cannot turn an echoed template into a finished note. Only check the
  // lead-in, so a quotation or code example in later sections stays intact.
  for (let i = 0; i < prose.length && !headings[i]; i++) {
    if (/^ {0,3}>[ \t]*一句话核心概括。?[ \t]*$/.test(prose[i])) {
      issues.push('请用原文要点替换模板中的「一句话核心概括」。');
      break;
    }
  }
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
    const dash = '[ \\t]*[-–—至][ \\t]*';
    const numbers = '\\d+(?:' + dash + '\\d+)?';
    const physical = [
      '(?:原文[ \\t]*)?第[ \\t]*' + numbers + '[ \\t]*行',
      '(?:原文[ \\t]*)?行[ \\t]*\\d+(?:' + dash + '(?:行[ \\t]*)?\\d+)?',
      'L[ \\t]*\\d+(?:' + dash + '(?:L[ \\t]*)?\\d+)?',
      'lines?[ \\t]+' + numbers
    ].join('|');
    const physicalLocator = new RegExp('^(?:' + physical + ')$', 'i');
    const locator = '(?:' + physical + '|(?:原文[ \\t]*)?第[ \\t]*' + numbers + '[ \\t]*(?:页|章|节|段)' +
      '|(?:pages?|chapter|section)[ \\t]+' + numbers + '|\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\.\\d+)?)';
    // The section following a physical line number is attribution, not part
    // of the quotation. Keep the number binding even with an appended title.
    const bracketed = '[（(][ \\t]*(' + locator + ')[ \\t]*(?:[；;，,][^（）()\\n]+)?[）)]';
    const parentheticalLocator = new RegExp('[ \\t]*' + bracketed + '[。.!！?？;；]?$', 'i');
    const signature = /^(?:—{1,2}|–|--)[ \t]*[\p{L}\p{M}\p{N}]+(?:[ \t.'’·-]+[\p{L}\p{M}\p{N}]+)*$/u;
    const creditLocator = new RegExp('[,，][ \\t]*' + locator + '$', 'i');
    // A source credit may include a section title, a time span and a review
    // comment. Bind the first physical locator to the preceding quotation.
    const citedCredit = new RegExp('^(?:—{1,2}|–|--)[ \\t]*(?![—– \\t“「"-])(?:[^。；\\n]*?[,，、][ \\t]*)?(?:(?:转写|字幕)[ \\t]*)?(' +
      physical + ')(?=$|[ \\t。.;；,，、（(])', 'i');
    function recordLocator(quote, label) {
      if (!label || !physicalLocator.test(label.trim())) return;
      const [startLine, endLine = startLine] = label.match(/\d+/g).map(Number);
      lineLocators.push({ quote, startLine, endLine });
    }
    const afterQuote = new RegExp('^[ \\t]*(?:' + bracketed + '|[,，][ \\t]*(' + locator + ')(?=$|[ \\t。.;；]))', 'i');
    let blockQuotes = [], afterBlank = false, hasCredit = false;
    function recordQuote(quote, inBlockquote) {
      if (!quote) return;
      if (inBlockquote) blockQuotes.push(quote);
      if (!quotes.includes(quote)) quotes.push(quote);
    }
    for (const line of quoteLines) {
      const inBlockquote = line.startsWith('>');
      const credit = inlineText(line.replace(/^(?:>[ \t]*)+/, '')).trim();
      if (!credit) { afterBlank = true; continue; }
      const cited = blockQuotes.length && credit.match(citedCredit);
      if (cited) {
        for (const quote of blockQuotes) recordLocator(quote, cited[1]);
        blockQuotes = [];
        hasCredit = true;
        continue;
      }
      if (hasCredit && /^原文核验(?:记录)?[：:]\s*已读\s+.*(?:L\d+|第\s*\d+\s*行)/i.test(credit)) {
        hasCredit = false;
        continue;
      }
      hasCredit = false;
      const location = credit.match(creditLocator);
      if (blockQuotes.length && location && signature.test(credit.slice(0, location.index).trimEnd())) {
        for (const quote of blockQuotes) recordLocator(quote, location[0].slice(1));
        blockQuotes = [];
        continue;
      }
      if (!inBlockquote || afterBlank) blockQuotes = [];
      afterBlank = false;
      // Allow a title quoted inside an extract. Keep the inner punctuation
      // verbatim and do not merge adjacent extracts with different locators.
      const explicit = [...line.matchAll(/“((?:[^“”\n]|“[^“”\n]*”)+)”|「((?:[^「」\n]|「[^「」\n]*」)+)」|"([^"\n]+)"/g)].map(match => {
        const label = line.slice(match.index + match[0].length).match(afterQuote);
        return { quote: inlineText(match[1] || match[2] || match[3]).trim(), label: label && (label[1] || label[2]) };
      });
      const trailing = inBlockquote && credit.match(parentheticalLocator);
      if (trailing && !explicit.some(item => item.label)) {
        // A locator at the end of a Markdown quote applies to the whole
        // blockquoted sentence, including any quoted words inside it.
        const quote = credit.slice(0, trailing.index).trimEnd();
        recordQuote(quote, true);
        recordLocator(quote, trailing[1]);
      } else if (explicit.length) {
        for (const { quote, label } of explicit) {
          recordQuote(quote, inBlockquote);
          recordLocator(quote, label);
        }
      } else if (/^>[ \t]+/.test(line)) {
        recordQuote(credit, true);
      }
    }
  }
  return { formatComplete: frontmatterValid && sectionsComplete, lengthMet, wordCount, quotes, lineLocators, visibleText: inlineText(proseText), issues };
}

function sourceNotices(textSource) {
  return {
    complete: '> 来源状态：完整（与本次提供的本地纯文本一致；不代表内容事实正确）。',
    partial: textSource === 'repository-files' ? '> 来源范围：本笔记选读同一次提交中的部分文件，仓库其他文件未核验。' : textSource === 'desc'
      ? '> 来源限制：本笔记仅依据视频简介生成，未取得完整字幕或逐字稿，不能代表完整视频内容的精读。'
      : '> 来源状态：部分（获取过程报告存在缺口，本笔记仅依据已取得的内容）。',
    unknown: '> 来源状态：未确认（已取得文本可能不完整，请对照原始来源核查）。'
  };
}

// Shared by the sandbox and host so the note saved by either entry point
// carries the same source and quality status. The input is the unmodified draft.
function decorateNote(note, context) {
  const ctx = context || {};
  const notices = sourceNotices(ctx.textSource);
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

module.exports = { buildNoteTemplate, extractNote, decodeSerializedDraft, unwrapRuledDraft, renderDraft, scanProse, stripReviewFlags, checkNoteStructure, sourceNotices, decorateNote };
