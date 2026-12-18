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
function containsExcerpt(lines, start, end, excerpt, speechOnly) {
  let tail = '';
  for (let i = start - 1; i < end; i += 256) {
    const span = lines.slice(i, Math.min(i + 256, end));
    const part = normalize((speechOnly ? span.map(withoutCueTime) : span).join('\n'));
    if (!part) continue;
    const text = tail ? tail + ' ' + part : part;
    if (text.includes(excerpt)) return true;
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

module.exports = { readRunSource, readLocalInput, verifyChunkExcerpts, verifyCitations, MAX_SOURCE_BYTES, decodeSourceBytes, hashSourceBytes };
