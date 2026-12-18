'use strict';

const { isLineRange } = require('./contracts');
const { estimateTokens: utf8Bytes } = require('./planning');
const { checkNoteStructure } = require('./note');

const MAX_CITATIONS = 200;
const MAX_RANGE_BYTES = 1024 * 1024;
const MAX_TOTAL_RANGE_BYTES = 8 * 1024 * 1024;

/**
 * Kept self-contained for the workflow sandbox.
 * @param {{quotes: readonly string[], lineLocators?: readonly (import('./contracts').LineRange & {quote: string})[]}} structure
 * @param {{citationChecks?: readonly unknown[]}} evidence
 * @param {{requireCitations: boolean, textSource?: string, kind?: string}} options
 */
function createCitationCandidate(structure, evidence, { requireCitations, textSource, kind }) {
  return { quotes: structure.quotes, lineLocators: structure.lineLocators || [], requireCitations, textSource, evidence,
    ...(kind === 'video' ? { kind } : {}) };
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

function normalize(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function excerptMatches(lines, joined, check, location, quote) {
  const excerpt = normalize(check.sourceQuote);
  if (!excerpt || !excerpt.includes(quote)) return false;
  const text = normalize(joined);
  if (!location) return text.includes(excerpt);

  const first = Math.max(location.startLine, check.startLine) - check.startLine;
  const end = Math.min(location.endLine, check.endLine) - check.startLine + 1;
  const cited = normalize(lines.slice(first, end).join('\n'));
  if (!cited.includes(quote)) return false;
  const prefix = normalize(lines.slice(0, first).join('\n'));
  const lower = prefix ? prefix.length + 1 : 0;
  const upper = lower + cited.length;

  // Find an occurrence of the excerpt whose quote is inside the declared
  // lines. A repeated phrase elsewhere in the same evidence span is insufficient.
  let offset = Math.max(0, lower + quote.length - excerpt.length);
  while (offset <= upper - quote.length) {
    const start = text.indexOf(excerpt, offset);
    if (start < 0 || start > upper - quote.length) return false;
    const relative = excerpt.indexOf(quote, Math.max(0, lower - start));
    if (relative >= 0 && start + relative + quote.length <= upper) return true;
    offset = start + 1;
  }
  return false;
}

// Keep physical line boundaries. A timestamp inside the speech or a different
// inline number must never be treated as a cue prefix.
function withoutCueTime(line) {
  return line.replace(/^[ \t]*\[\d{2}:[0-5]\d:[0-5]\d\][ \t]+/, '');
}

function reviewLocation(source, quote, location, matches, budget, video) {
  if (location && (!isLineRange(location) || location.endLine > source.lineCount)) {
    return { status: 'mismatch', reason: 'note_line_mismatch' };
  }
  if (!matches.length) return { status: 'unverified', reason: 'missing_evidence' };
  let missingLines = false;
  for (const check of matches) {
    if (!isLineRange(check) || check.endLine > source.lineCount) continue;
    if (location && (location.startLine > check.endLine || location.endLine < check.startLine)) continue;
    if (budget.total >= MAX_TOTAL_RANGE_BYTES) return { status: 'unverified', reason: 'range_limit' };
    const span = source.readRange(check.startLine, check.endLine);
    if (!span || span.length !== check.endLine - check.startLine + 1) {
      missingLines = true;
      continue;
    }
    const joined = span.join('\n');
    const bytes = utf8Bytes(joined);
    budget.total += bytes;
    if (bytes > MAX_RANGE_BYTES || budget.total > MAX_TOTAL_RANGE_BYTES) {
      return { status: 'unverified', reason: 'range_limit' };
    }
    if (excerptMatches(span, joined, check, location, quote)) return { status: 'verified' };
    if (video) {
      const speech = span.map(withoutCueTime);
      if (excerptMatches(speech, speech.join('\n'), check, location, quote)) return { status: 'verified' };
    }
  }
  if (missingLines) return { status: 'unverified', reason: 'source_unavailable' };
  return { status: 'mismatch', reason: location ? 'note_line_mismatch' : 'quote_not_in_range' };
}

function assessCitations(source, candidate) {
  const quotes = candidate?.quotes;
  const checks = candidate?.evidence?.citationChecks;
  // Legacy repo notes refer to original files; their QC checks refer to the
  // aggregate extraction. Apply only the latter coordinates to that text.
  const locators = candidate?.textSource === 'repository-files' ? [] : candidate?.lineLocators ?? [];
  const empty = (status, reason) => ({ status, reason, checked: 0, quoteResults: [] });
  if (!Array.isArray(quotes) || !Array.isArray(checks) || !Array.isArray(locators)) return empty('unverified', 'invalid_evidence');
  if (!quotes.length && !candidate.requireCitations) return empty('not_applicable');
  if (!source) return empty('unverified', 'source_unavailable');
  if (!quotes.length) return empty('mismatch', 'missing_citation');
  if ([quotes, checks, locators].some(items => items.length > MAX_CITATIONS)) return empty('unverified', 'citation_limit');

  const budget = { total: 0 };
  const quoteResults = quotes.map(original => {
    const quote = normalize(original);
    const matches = quote ? checks.filter(check => check?.verified === true && normalize(check.quote) === quote) : [];
    const cited = locators.filter(locator => normalize(locator?.quote) === quote);
    const occurrences = (cited.length ? cited : [null]).map(locator => {
      const result = reviewLocation(source, quote, locator, matches, budget, candidate.kind === 'video');
      const location = isLineRange(locator) ? { startLine: locator.startLine, endLine: locator.endLine } : null;
      return { citation: { quote: original, location, status: result.status }, reason: result.reason };
    });
    const failure = occurrences.find(item => item.citation.status !== 'verified');
    const citations = occurrences.map(item => item.citation);
    return failure ? { status: failure.citation.status, reason: failure.reason, citations } : { status: 'verified', citations };
  });
  const firstFailure = quoteResults.findIndex(result => result.status !== 'verified');
  if (firstFailure === -1) return { status: 'verified', checked: quoteResults.length, quoteResults };
  const { status, reason } = quoteResults[firstFailure];
  return { status, reason, checked: firstFailure, quoteResults };
}

// Shared deterministic review for runtimes that already have the immutable
// physical lines and offline scoring against the public corpus.
function reviewCitationEvidence(lines, candidate) {
  const source = Array.isArray(lines)
    ? { lineCount: lines.length, readRange: (start, end) => lines.slice(start - 1, end) }
    : null;
  return assessCitations(source, candidate);
}

async function readEvidenceRange(source, snapshot, range, signal, maxBytes) {
  const lines = [];
  let bytes = 0;
  for (let start = range.startLine; start <= range.endLine;) {
    signal.throwIfAborted();
    let page;
    try {
      page = await source.readLines(snapshot, { startLine: start, endLine: range.endLine }, signal);
    } catch (_) {
      signal.throwIfAborted();
      return null;
    }
    signal.throwIfAborted();
    if (!page || page.snapshotId !== snapshot.id || page.sha256 !== snapshot.sha256 || !Array.isArray(page.lines) ||
        !page.lines.length || page.lines.length > range.endLine - start + 1 ||
        page.complete !== (page.lines.length === range.endLine - start + 1)) return null;
    for (const row of page.lines) {
      if (row?.number !== start || typeof row.text !== 'string' || /[\r\n]/.test(row.text)) return null;
      bytes += utf8Bytes(row.text) + (lines.length ? 1 : 0);
      if (bytes > maxBytes) return null;
      lines.push(row.text);
      start++;
    }
  }
  return { lines, bytes };
}

/** @type {import('./contracts').VerifyCitations} */
async function verifyCitations(input, source, signal) {
  signal.throwIfAborted();
  const { snapshot, note, requireCitations } = input;
  const structure = checkNoteStructure(note, { minWords: 0, fastMode: true });
  const checks = (input.evidence || []).map(item => ({
    ...item.range, quote: item.quote, sourceQuote: item.sourceQuote, verified: true
  }));
  const candidate = createCitationCandidate(structure, { citationChecks: checks }, { requireCitations });
  const spans = new Map();
  const key = (start, end) => start + ':' + end;
  if ([candidate.quotes, candidate.lineLocators, checks].every(items => items.length <= MAX_CITATIONS)) {
    let bytesLeft = MAX_TOTAL_RANGE_BYTES;
    const quotes = new Set(candidate.quotes.map(normalize));
    for (const check of checks) {
      if (!isLineRange(check) || check.endLine > snapshot.lineCount || !quotes.has(normalize(check.quote))) continue;
      const id = key(check.startLine, check.endLine);
      if (spans.has(id)) continue;
      const span = await readEvidenceRange(source, snapshot, check, signal, Math.min(MAX_RANGE_BYTES, bytesLeft));
      spans.set(id, span?.lines ?? null);
      if (span) bytesLeft -= span.bytes;
    }
  }
  const report = assessCitations({ lineCount: snapshot.lineCount, readRange: (start, end) => spans.get(key(start, end)) }, candidate);
  return { status: report.status, citations: report.quoteResults.flatMap(result => result.citations) };
}

module.exports = { createCitationCandidate, reviewCitationEvidence, validateSourceCheck, verifyCitations, withoutCueTime };
