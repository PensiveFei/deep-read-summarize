'use strict';

// Host-only verification. The workflow sandbox cannot read the source file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { TextDecoder } = require('node:util');
const MAX_SOURCE_BYTES = 32 * 1024 * 1024;
const MAX_CITATIONS = 200;
const MAX_RANGE_BYTES = 1024 * 1024;
const MAX_TOTAL_RANGE_BYTES = 8 * 1024 * 1024;

function readRegularFile(file, { digestOnly = false } = {}) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size < 1 || before.size > MAX_SOURCE_BYTES) return null;
    // Only the initial run snapshot needs decoded lines. Compare all other
    // reads to that validated snapshot by hashing the same raw bytes, with
    // fixed scratch space and the same descriptor and path stability checks.
    const hash = crypto.createHash('sha256');
    const bytes = Buffer.allocUnsafe(digestOnly ? Math.min(before.size, 64 * 1024) : before.size);
    let offset = 0;
    while (offset < before.size) {
      const start = digestOnly ? 0 : offset;
      const length = Math.min(bytes.length, before.size - offset);
      const read = fs.readSync(fd, bytes, start, length, null);
      if (!read) return null;
      hash.update(bytes.subarray(start, start + read));
      offset += read;
    }
    const after = fs.fstatSync(fd);
    const current = fs.statSync(file);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs ||
        before.ctimeMs !== after.ctimeMs || current.dev !== after.dev || current.ino !== after.ino ||
        current.size !== after.size || current.mtimeMs !== after.mtimeMs) return null;
    const digest = hash.digest('hex');
    if (digestOnly) return { digest };
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const lines = text.split(/\r\n|\n|\r/);
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    return { digest, lines };
  } finally { fs.closeSync(fd); }
}

function readRunSource(root, dir, file, options) {
  try {
    if (typeof root !== 'string' || typeof dir !== 'string' || typeof file !== 'string') return null;
    const realRoot = fs.realpathSync(root);
    if (!/^run-[a-z0-9-]+$/i.test(path.basename(dir)) ||
        path.resolve(file) !== path.join(path.resolve(dir), 'input.txt')) return null;
    if (fs.lstatSync(dir).isSymbolicLink() || fs.lstatSync(file).isSymbolicLink()) return null;
    const realDir = fs.realpathSync(dir), realFile = fs.realpathSync(file);
    if (path.dirname(realDir) !== realRoot || path.dirname(realFile) !== realDir || path.basename(realFile) !== 'input.txt') return null;
    return readRegularFile(realFile, options);
  } catch (_) { return null; }
}

function readLocalInput(input, options) {
  try {
    if (typeof input !== 'string' || /^(?:https?:|file:)/i.test(input) || !/\.(?:txt|md|markdown)$/i.test(input)) return null;
    if (fs.lstatSync(input).isSymbolicLink()) return null;
    return readRegularFile(fs.realpathSync(input), options);
  } catch (_) { return null; }
}

function normalize(value) { return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''; }

// Compare with the prepared ranges, never with a range chosen by the reviewer.
// Search in batches so a short excerpt does not require another whole-source
// string. Carry the suffix across boundaries, including runs of blank lines.
function containsExcerpt(lines, start, end, excerpt) {
  let tail = '';
  for (let i = start - 1; i < end; i += 256) {
    const part = normalize(lines.slice(i, Math.min(i + 256, end)).join('\n'));
    if (!part) continue;
    const text = tail ? tail + ' ' + part : part;
    if (text.includes(excerpt)) return true;
    tail = text.slice(-excerpt.length);
  }
  return false;
}

function verifyChunkExcerpts(snapshot, plan, checks) {
  if (!snapshot || !Array.isArray(plan) || !plan.length || !Array.isArray(checks) ||
      checks.length !== plan.length) return { verified: false };
  const byId = new Map(checks.map(check => [check && check.chunkId, check]));
  for (const chunk of plan) {
    const { id, startLine, endLine } = chunk;
    const check = byId.get(id);
    const excerpt = normalize(check && check.sourceExcerpt);
    if (!excerpt || check.covered !== true || check.startLine !== startLine || check.endLine !== endLine ||
        !Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) ||
        startLine < 1 || endLine < startLine || endLine > snapshot.lines.length ||
        !containsExcerpt(snapshot.lines, startLine, endLine, excerpt)) {
      return { verified: false, chunkId: id };
    }
  }
  return { verified: true };
}

function verifyCitations(snapshot, candidate) {
  const quotes = candidate && candidate.quotes;
  const checks = candidate && candidate.evidence && candidate.evidence.citationChecks;
  if (!Array.isArray(quotes) || !Array.isArray(checks)) return { status: 'unverified', checked: 0, reason: 'invalid_evidence' };
  if (!quotes.length && !candidate.requireCitations) return { status: 'not_applicable', checked: 0 };
  if (!snapshot) return { status: 'unverified', checked: 0, reason: 'source_unavailable' };
  if (!quotes.length) return { status: 'mismatch', checked: 0, reason: 'missing_citation' };
  if (quotes.length > MAX_CITATIONS || checks.length > MAX_CITATIONS) return { status: 'unverified', checked: 0, reason: 'citation_limit' };
  // Repository locators refer to individual blob line numbers, not the
  // aggregate extraction file. Other explicit text-line labels use the snapshot.
  const locators = candidate.textSource === 'repository-files' ? [] : candidate.lineLocators || [];
  if (locators.length > MAX_CITATIONS) return { status: 'unverified', checked: 0, reason: 'citation_limit' };
  let checked = 0, totalBytes = 0;
  for (const item of quotes) {
    const quote = normalize(item);
    const matches = checks.filter(function (check) { return check && normalize(check.quote) === quote && check.verified === true; });
    if (!quote || !matches.length) return { status: 'mismatch', checked, reason: 'missing_evidence' };
    const cited = locators.filter(locator => normalize(locator.quote) === quote);
    for (const locator of cited.length ? cited : [null]) {
      if (locator && (!Number.isSafeInteger(locator.startLine) || !Number.isSafeInteger(locator.endLine) ||
          locator.startLine < 1 || locator.endLine < locator.startLine || locator.endLine > snapshot.lines.length)) {
        return { status: 'mismatch', checked, reason: 'note_line_mismatch' };
      }
      let found = false;
      for (const check of matches) {
        if (!Number.isInteger(check.startLine) || !Number.isInteger(check.endLine) || check.startLine < 1 ||
            check.endLine < check.startLine || check.endLine > snapshot.lines.length) continue;
        const start = locator ? Math.max(locator.startLine, check.startLine) : check.startLine;
        const end = locator ? Math.min(locator.endLine, check.endLine) : check.endLine;
        if (start > end) continue;
        const span = snapshot.lines.slice(check.startLine - 1, check.endLine).join('\n');
        const spanBytes = Buffer.byteLength(span);
        totalBytes += spanBytes;
        if (spanBytes > MAX_RANGE_BYTES || totalBytes > MAX_TOTAL_RANGE_BYTES) return { status: 'unverified', checked, reason: 'range_limit' };
        const text = normalize(span), excerpt = normalize(check.sourceQuote);
        const citedText = locator ? normalize(snapshot.lines.slice(start - 1, end).join('\n')) : text;
        if (excerpt && text.includes(excerpt) && excerpt.includes(quote) && citedText.includes(quote)) { found = true; break; }
      }
      if (!found) return { status: 'mismatch', checked, reason: locator ? 'note_line_mismatch' : 'quote_not_in_range' };
    }
    checked++;
  }
  return { status: 'verified', checked };
}

module.exports = { readRunSource, readLocalInput, verifyChunkExcerpts, verifyCitations };
