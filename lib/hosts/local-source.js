'use strict';

const fs = require('node:fs');
const files = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isLineRange } = require('../core/contracts');
const { MAX_SOURCE_BYTES, decodeSourceBytes, hashSourceBytes } = require('../source-proof');

const TEXT_EXTENSION = /\.(txt|md|markdown)$/i;
const LINES_PER_INDEX = 256;
const READ_SIZE = 1024 * 1024;
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);

/** @typedef {import('../core/contracts').SourcePort} SourcePort */
/** @typedef {import('../core/contracts').SourceSnapshot} SourceSnapshot */
/** @typedef {import('../core/contracts').HostPorts['readLimits']} ReadLimits */
/** @typedef {{file: string, stat: import('node:fs').BigIntStats}} LocalFile */
/** @typedef {{starts: number[], lineCount: number}} LineIndex */

class LocalSourceError extends Error {
  /**
   * @param {import('../core/contracts').ErrorCode} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function changedSource() {
  return new LocalSourceError('source_changed', 'The local source changed while it was being read.');
}

/** @param {AbortSignal} signal */
function checkCancellation(signal) {
  if (signal.aborted) throw new LocalSourceError('cancelled', 'The local source operation was cancelled.');
}

/** @param {string} root @param {string} file */
function inside(root, file) {
  const relative = path.relative(root, file);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

/** @param {import('node:fs').BigIntStats} a @param {import('node:fs').BigIntStats} b */
function sameIdentity(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

/** @param {import('node:fs').BigIntStats} a @param {import('node:fs').BigIntStats} b */
function sameVersion(a, b) {
  return sameIdentity(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/**
 * Resolve links and junctions before accepting the file's canonical location.
 * @param {string} requested
 * @param {string} root
 * @returns {Promise<LocalFile>}
 */
async function inspectPath(requested, root) {
  const file = await files.realpath(requested);
  if (!inside(root, file)) throw new LocalSourceError('policy_denied', 'The local source is outside the authorized directory.');
  const stat = await files.lstat(file, { bigint: true });
  return { file, stat };
}

/**
 * Check the opened handle against the authorized path before reading bytes.
 * Recheck the handle and the path after a bounded read.
 * @param {string} requested
 * @param {string} root
 * @param {LocalFile} initial
 * @param {AbortSignal} signal
 */
async function readStableBytes(requested, root, initial, signal) {
  if (!initial.stat.isFile()) throw new LocalSourceError('source_unavailable', 'The local source must be a regular file.');
  if (initial.stat.size < 1n || initial.stat.size > BigInt(MAX_SOURCE_BYTES)) {
    throw new LocalSourceError('source_unavailable', 'The local source is empty or exceeds the source size limit.');
  }
  checkCancellation(signal);
  const handle = await files.open(initial.file, OPEN_FLAGS);
  try {
    const opened = await handle.stat({ bigint: true });
    const current = await inspectPath(requested, root);
    if (!opened.isFile() || !current.stat.isFile() || path.relative(initial.file, current.file) ||
        !sameVersion(initial.stat, opened) || !sameVersion(opened, current.stat)) {
      throw changedSource();
    }

    const bytes = Buffer.alloc(Number(opened.size));
    let offset = 0;
    while (offset < bytes.length) {
      checkCancellation(signal);
      const length = Math.min(READ_SIZE, bytes.length - offset);
      const { bytesRead } = await handle.read(bytes, offset, length, offset);
      if (bytesRead === 0) throw changedSource();
      offset += bytesRead;
    }

    const after = await handle.stat({ bigint: true });
    const final = await inspectPath(requested, root);
    if (!final.stat.isFile() || path.relative(current.file, final.file) ||
        !sameVersion(opened, after) || !sameVersion(after, final.stat)) {
      throw changedSource();
    }
    checkCancellation(signal);
    return bytes;
  } finally {
    await handle.close();
  }
}

/**
 * Index the starts of blocks of physical lines. This keeps a file with many
 * empty lines from allocating an array entry for every line in the snapshot.
 * @param {string} text
 * @returns {LineIndex}
 */
function indexLines(text) {
  const starts = [0];
  let lineCount = 0;
  let nextStart = 0;
  for (let offset = 0; offset < text.length; offset++) {
    const ch = text.charCodeAt(offset);
    if (ch !== 10 && ch !== 13) continue;
    if (ch === 13 && text.charCodeAt(offset + 1) === 10) offset++;
    nextStart = offset + 1;
    lineCount++;
    if (lineCount % LINES_PER_INDEX === 0 && nextStart < text.length) starts.push(nextStart);
  }
  if (nextStart < text.length) lineCount++;
  return { starts, lineCount };
}

/**
 * Count UTF-8 bytes of returned line text plus an LF between lines.
 * maxLineChars uses JavaScript string length. A page always stops at the
 * first line that cannot fit, so the caller can detect the uncovered range.
 * @param {{text: string, index: LineIndex}} entry
 * @param {import('../core/contracts').LineRange} range
 * @param {ReadLimits} limits
 */
function pageLines({ text, index }, { startLine, endLine }, limits) {
  const end = Math.min(endLine, index.lineCount, startLine + limits.maxLines - 1);
  if (startLine > end) return [];
  const block = Math.floor((startLine - 1) / LINES_PER_INDEX);
  let offset = index.starts[block];
  let bytes = 0;
  const breaks = /\r\n|[\r\n]/g;
  breaks.lastIndex = offset;
  const lines = [];
  for (let number = block * LINES_PER_INDEX + 1; number <= end; number++) {
    const match = breaks.exec(text);
    if (number >= startLine) {
      const endOffset = match ? match.index : text.length;
      if (endOffset - offset > limits.maxLineChars) break;
      const line = text.slice(offset, endOffset);
      bytes += Buffer.byteLength(line, 'utf8') + (lines.length ? 1 : 0);
      if (bytes > limits.maxBytes) break;
      lines.push({ number, text: line });
    }
    if (!match) break;
    offset = breaks.lastIndex;
  }
  return lines;
}

/** @param {string} input */
function isLocalTextPath(input) {
  return typeof input === 'string' && TEXT_EXTENSION.test(input) && !/[\u0000\r\n]/.test(input) &&
    !/^(?:file:|[a-z][a-z0-9+.-]*:\/\/)/i.test(input);
}

/**
 * Turn authorized, stable bytes into immutable, paged UTF-8 snapshots.
 * The host owns pathname resolution and confirming the original source.
 * @template T
 * @param {{
 *   readLimits: ReadLimits,
 *   capture: (input: import('../core/contracts').SourceRef, signal: AbortSignal) => Promise<{bytes: Uint8Array, source: T}>,
 *   confirmInput: (source: T, snapshot: SourceSnapshot, signal: AbortSignal) => Promise<boolean | null>
 * }} options
 */
function createTextSnapshots({ readLimits, capture, confirmInput }) {
  const limits = {
    maxLines: readLimits?.maxLines,
    maxBytes: readLimits?.maxBytes,
    maxLineChars: readLimits?.maxLineChars
  };
  if (Object.values(limits).some(value => !Number.isSafeInteger(value) || value < 1)) {
    throw new TypeError('Local page limits must be positive safe integers.');
  }

  /** @type {Map<string, {snapshot: SourceSnapshot, input: T, text: string, index: LineIndex}>} */
  const snapshots = new Map();
  let disposed = false;

  /** @param {AbortSignal} signal */
  function checkOpen(signal) {
    checkCancellation(signal);
    if (disposed) throw new LocalSourceError('source_unavailable', 'The local snapshot scope is closed.');
  }

  /** @param {SourceSnapshot} snapshot */
  function findEntry(snapshot) {
    const entry = snapshot && snapshots.get(snapshot.id);
    if (entry && snapshot.sha256 === entry.snapshot.sha256 &&
        snapshot.lineCount === entry.snapshot.lineCount && snapshot.status === entry.snapshot.status) return entry;
    return undefined;
  }

  /** @type {SourcePort} */
  const source = {
    async acquire(input, signal) {
      checkOpen(signal);
      if (input?.kind !== 'local_text') {
        throw new LocalSourceError('unsupported_capability', 'The source must be a local UTF-8 text file.');
      }
      try {
        const { bytes, source: original } = await capture(input, signal);
        checkOpen(signal);
        if (!bytes.length || bytes.length > MAX_SOURCE_BYTES) {
          throw new LocalSourceError('source_unavailable', 'The local source is empty or exceeds the source size limit.');
        }
        const text = decodeSourceBytes(bytes);
        if (!text.length) throw new LocalSourceError('source_unavailable', 'The local source contains no text.');
        const index = indexLines(text);
        /** @type {SourceSnapshot} */
        const snapshot = Object.freeze({
          id: randomUUID(), sha256: hashSourceBytes(bytes), lineCount: index.lineCount, status: 'complete'
        });
        snapshots.set(snapshot.id, { snapshot, input: original, text, index });
        return snapshot;
      } catch (error) {
        checkOpen(signal);
        if (error instanceof LocalSourceError) throw error;
        throw new LocalSourceError('source_unavailable', 'The local source could not be read as UTF-8 text.');
      }
    },

    async readLines(snapshot, range, signal) {
      checkOpen(signal);
      if (!isLineRange(range)) throw new RangeError('The line range must be one-based and inclusive.');
      const entry = findEntry(snapshot);
      if (!entry) throw new LocalSourceError('source_changed', 'The snapshot does not match this local source scope.');
      const lines = pageLines(entry, range, limits);
      return { snapshotId: entry.snapshot.id, sha256: entry.snapshot.sha256, lines,
        complete: lines.length === range.endLine - range.startLine + 1 };
    },

    async confirm(snapshot, signal) {
      checkCancellation(signal);
      const entry = findEntry(snapshot);
      if (!entry) return { snapshotIntact: false, inputStable: null };
      let inputStable = null;
      try {
        inputStable = await confirmInput(entry.input, snapshot, signal);
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error &&
            ['source_changed', 'policy_denied', 'ENOENT', 'ENOTDIR'].includes(String(error.code))) inputStable = false;
      }
      checkCancellation(signal);
      return disposed ? { snapshotIntact: false, inputStable: null } : { snapshotIntact: true, inputStable };
    }
  };

  return {
    source,
    dispose() {
      disposed = true;
      snapshots.clear();
    }
  };
}

/**
 * Create one run's local SourcePort. Relative refs are resolved under the
 * trusted root. The adapter supplies the same page limits it gives to Core.
 * Dispose the scope after the run to release its in-memory snapshots.
 * @param {{root: string, readLimits: ReadLimits}} options
 */
function createLocalSource({ root, readLimits }) {
  if (typeof root !== 'string' || !root.trim()) throw new TypeError('An authorized local directory is required.');
  const base = path.resolve(root);
  // Match the native realpath used for source files, including Windows short names.
  const authorized = fs.realpathSync.native(base);
  if (!fs.statSync(authorized).isDirectory()) throw new TypeError('The authorized local root must be a directory.');

  return createTextSnapshots({
    readLimits,
    async capture(input, signal) {
      if (!isLocalTextPath(input.ref)) {
        throw new LocalSourceError('unsupported_capability', 'The local source must be a .txt, .md, or .markdown path.');
      }
      const requested = path.resolve(base, input.ref);
      if (!inside(base, requested) && !inside(authorized, requested)) {
        throw new LocalSourceError('policy_denied', 'The local source is outside the authorized directory.');
      }
      const file = await inspectPath(requested, authorized);
      const bytes = await readStableBytes(requested, authorized, file, signal);
      return { bytes, source: { requested, file } };
    },
    async confirmInput({ requested, file }, snapshot, signal) {
      const current = await inspectPath(requested, authorized);
      if (!current.stat.isFile() || path.relative(file.file, current.file) ||
          !sameIdentity(file.stat, current.stat) || file.stat.size !== current.stat.size) return false;
      const bytes = await readStableBytes(requested, authorized, current, signal);
      return hashSourceBytes(bytes) === snapshot.sha256;
    }
  });
}

module.exports = { createLocalSource, createTextSnapshots, isLocalTextPath, LocalSourceError };
