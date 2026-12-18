'use strict';

// Host-only verification. The workflow sandbox cannot read the source file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { TextDecoder } = require('node:util');
const { reviewCitationEvidence, withoutCueTime } = require('./core/evidence');
const MAX_SOURCE_BYTES = 32 * 1024 * 1024;

/** @param {Uint8Array} bytes */
function decodeSourceBytes(bytes) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** @param {Uint8Array} bytes */
function hashSourceBytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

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
    const text = decodeSourceBytes(bytes);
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
function containsExcerpt(lines, start, end, excerpt, speechOnly, transform) {
  let tail = '';
  for (let i = start - 1; i < end; i += 256) {
    const span = lines.slice(i, Math.min(i + 256, end));
    const part = normalize((speechOnly ? span.map(withoutCueTime) : span).join('\n'));
    if (!part) continue;
    const text = tail ? tail + ' ' + part : part;
    if ((transform ? transform(text) : text).includes(excerpt)) return true;
    tail = text.slice(-excerpt.length);
  }
  return false;
}

function verifyChunkExcerpts(snapshot, plan, checks, kind) {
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
        !(containsExcerpt(snapshot.lines, startLine, endLine, excerpt) ||
          (kind === 'video' && containsExcerpt(snapshot.lines, startLine, endLine, excerpt, true)))) {
      return { verified: false, chunkId: id };
    }
  }
  return { verified: true };
}

// Preserve the legacy runtime result shape. The Core owns the line checks.
function verifyCitations(snapshot, candidate) {
  const { status, checked, reason } = reviewCitationEvidence(snapshot?.lines, candidate);
  return reason ? { status, checked, reason } : { status, checked };
}

// A mismatch can be in the reviewer's longer excerpt rather than the note.
// Diagnose just the first failure. This cannot change the verification result.
function describeCitationMismatch(snapshot, candidate, checked) {
  const ordinal = checked + 1;
  const quote = normalize(candidate.quotes[checked]);
  const locators = candidate.lineLocators.filter(item => normalize(item.quote) === quote);
  if (snapshot && quote && locators.length === 1) {
    const { startLine, endLine } = locators[0];
    if (Number.isSafeInteger(startLine) && Number.isSafeInteger(endLine) &&
        startLine >= 1 && endLine >= startLine && endLine <= snapshot.lines.length) {
      const found = containsExcerpt(snapshot.lines, startLine, endLine, quote) ||
        (candidate.kind === 'video' && containsExcerpt(snapshot.lines, startLine, endLine, quote, true));
      const range = startLine === endLine ? String(startLine) : startLine + '–' + endLine;
      if (found) return '第 ' + ordinal + ' 条引文在笔记所标第 ' + range + ' 行内找到，但核验摘录或证据行号不匹配，请复核证据。';
      // Diagnostics only. Never accept a punctuation change as a literal match.
      const foldApostrophes = text => text.replace(/[‘’]/g, "'");
      if (/['‘’]/.test(quote) && containsExcerpt(snapshot.lines, startLine, endLine,
        foldApostrophes(quote), candidate.kind === 'video', foldApostrophes)) {
        return '第 ' + ordinal + ' 条引文与原文第 ' + range + ' 行仅有直、弯单引号或撇号差异，请按原文复制标点。';
      }
      return '第 ' + ordinal + ' 条引文未出现在标注的原文行范围（第 ' + range + ' 行），请核对原话和行号。';
    }
  }
  return '第 ' + ordinal + ' 条引文与核验证据无法在标注范围内同时匹配，请核对笔记位置及核验证据。';
}

module.exports = { readRunSource, readLocalInput, verifyChunkExcerpts, verifyCitations, describeCitationMismatch,
  MAX_SOURCE_BYTES, decodeSourceBytes, hashSourceBytes };
