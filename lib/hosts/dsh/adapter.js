'use strict';

const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { CONTRACT_VERSION } = require('../../core/contracts');
const { MAX_SOURCE_BYTES, hashSourceBytes } = require('../../source-proof');
const { createTextSnapshots, isLocalTextPath, LocalSourceError } = require('../local-source');

/** @typedef {import('../../core/contracts').HostAdapter} HostAdapter */
/** @typedef {import('../../core/contracts').ReadOptions} ReadOptions */
/** @typedef {import('../../core/contracts').ModelTarget} ModelTarget */
/** @typedef {{origin: string | null, sourcePaths: readonly string[]}} DirectSourcePolicy */
/** @typedef {{id: string, target: ModelTarget, requestedModel: string | null,
 *   requestedRoute?: {provider: string, model: string} | null}} ModelProviderEvidence */
/** @typedef {{readMaxLines?: number, readMaxBytes?: number, readMaxLineChars?: number}} PageOptions */
/** @typedef {Omit<Required<ReadOptions>, 'contextBudget'> & {outputDir: string, contextBudget: false | 'auto' | (PageOptions & {contextWindow?: number, outputReserve?: number})}} ToolOptions */
/** @typedef {{input: string, type: string, options: ToolOptions}} ToolInput */
/** @typedef {{targetKey: string}} FsTarget */
/** @typedef {{version: string, type: string, size?: number}} FsInfo */
/**
 * @typedef {{
 *   resolve(path: string, options: {cwd: string | undefined, signal: AbortSignal}): Promise<FsTarget>,
 *   stat(target: FsTarget, signal: AbortSignal): Promise<FsInfo | undefined>,
 *   readBytes(target: FsTarget, signal: AbortSignal, maxBytes: number): Promise<Uint8Array>,
 *   processPath?(target: FsTarget): string
 * }} DshFileSystem
 */
/** @typedef {{ensure(parent: object, signal: AbortSignal): Promise<string | undefined>}} WorkingDirectory */

const TEXT_TYPES = new Set(['auto', 'book', 'paper', 'video', 'blog', 'web']);
const DENIED = new Set(['FS_PERMISSION_DENIED', 'FS_SANDBOX_DENIED']);
const MISSING = new Set(['FS_NOT_FOUND', 'FS_NOT_REGULAR_FILE', 'FS_NOT_FILE', 'FS_TOO_LARGE']);

/** @param {string} input @param {string} type */
function canReadLocalText(input, type) {
  return TEXT_TYPES.has(type) && isLocalTextPath(input.trim()) && !/[a-z][a-z0-9+.-]*:\/\//i.test(input);
}

/**
 * Use the calling session's working directory and DSH filesystem service,
 * the same path resolution boundary used by the host's read tool.
 * @param {{fs: DshFileSystem, workingDirectory: WorkingDirectory, parent: object, modelRef: string,
 *   directPolicy?: DirectSourcePolicy, modelMode?: 'delegated' | 'replay'}} options
 */
function createDshHostAdapter({ fs, workingDirectory, parent, modelRef, directPolicy, modelMode = 'delegated' }) {
  /** @type {ReturnType<typeof createTextSnapshots> | undefined} */
  let scope;

  /** @param {FsTarget} target @param {string} allowed */
  function matchesProcessPath(target, allowed) {
    const resolved = fs.processPath?.(target);
    // Windows volumes can contain case-sensitive directories. Compare the
    // canonical spelling rather than folding case in the final policy check.
    return typeof resolved === 'string' && path.isAbsolute(resolved) && path.resolve(resolved) === allowed;
  }

  async function inspect(requested, cwd, signal) {
    signal.throwIfAborted();
    const target = await fs.resolve(requested, { cwd, signal });
    const info = await fs.stat(target, signal);
    signal.throwIfAborted();
    return { target, info };
  }

  async function readStable(requested, cwd, observed, signal) {
    const { target, info } = observed;
    if (info?.type !== 'file' || typeof info.version !== 'string' ||
        (info.size !== undefined && (info.size < 1 || info.size > MAX_SOURCE_BYTES))) {
      throw new LocalSourceError('source_unavailable', 'The DSH source must be a non-empty regular text file within the size limit.');
    }
    const bytes = await fs.readBytes(target, signal, MAX_SOURCE_BYTES);
    const current = await inspect(requested, cwd, signal);
    if (target.targetKey !== current.target.targetKey || current.info?.type !== 'file' ||
        info.version !== current.info.version || (info.size !== undefined && bytes.length !== info.size)) {
      throw new LocalSourceError('source_changed', 'The DSH source changed while it was being read.');
    }
    return bytes;
  }

  /** @type {HostAdapter} */
  const adapter = {
    async open(input, control) {
      control.signal.throwIfAborted();
      const { input: requested, type, options } = /** @type {ToolInput} */ (input);
      const filename = requested.trim();
      if (scope || !canReadLocalText(filename, type)) {
        throw new LocalSourceError('unsupported_capability', 'This DSH run requires a local UTF-8 text file.');
      }
      const ref = randomUUID();
      /** @type {{cwd: string | undefined, key: string, file: string} | undefined} */
      let authorized;
      const budget = typeof options.contextBudget === 'object' ? options.contextBudget : {};
      const readLimits = {
        maxLines: budget.readMaxLines ?? 1000,
        maxBytes: budget.readMaxBytes ?? 48 * 1024,
        maxLineChars: budget.readMaxLineChars ?? 1900
      };

      scope = createTextSnapshots({
        readLimits,
        async capture(source, signal) {
          if (source.ref !== ref) throw new LocalSourceError('policy_denied', 'The source reference is outside the DSH tool invocation.');
          try {
            if (directPolicy && !authorized) throw new LocalSourceError('policy_denied', 'The profile did not authorize this source.');
            const cwd = authorized ? authorized.cwd : await workingDirectory.ensure(parent, signal);
            const observed = await inspect(filename, cwd, signal);
            if (authorized && (observed.target.targetKey !== authorized.key ||
                !matchesProcessPath(observed.target, authorized.file))) {
              throw new LocalSourceError('policy_denied', 'The source no longer matches the profile authorization.');
            }
            const bytes = await readStable(filename, cwd, observed, signal);
            return { bytes, source: { cwd, key: observed.target.targetKey } };
          } catch (error) {
            if (DENIED.has(error?.code)) throw new LocalSourceError('policy_denied', 'DSH denied reading the requested source.');
            throw error;
          }
        },
        async confirmInput(original, snapshot, signal) {
          try {
            const current = await inspect(filename, original.cwd, signal);
            // DSH versions also track metadata changes. Each read checks its own
            // version window, then we compare the actual bytes across stages.
            if (current.target.targetKey !== original.key || current.info?.type !== 'file' ||
                (authorized && !matchesProcessPath(current.target, authorized.file))) {
              return false;
            }
            const bytes = await readStable(filename, original.cwd, current, signal);
            return hashSourceBytes(bytes) === snapshot.sha256;
          } catch (error) {
            if (DENIED.has(error?.code) || MISSING.has(error?.code)) return false;
            throw error;
          }
        }
      });
      const { lengthMode, minWords, fastMode, frontmatter, requireCitations, maxChunks, readConcurrency,
        readRetries, maxRetries, contextBudget, readCache, resumeReads } = options;
      return {
        request: {
          contractVersion: CONTRACT_VERSION, source: { kind: 'local_text', ref },
          typeHint: /** @type {import('../../core/contracts').ReadRequest['typeHint']} */ (type), modelRef,
          options: { lengthMode, minWords, fastMode, frontmatter, requireCitations, maxChunks, readConcurrency,
            readRetries, maxRetries, contextBudget: /** @type {ReadOptions['contextBudget']} */ (contextBudget), readCache, resumeReads }
        },
        ports: {
          source: scope.source, readLimits, maxInFlight: readConcurrency,
          async authorizeModel(target, source, signal) {
            signal.throwIfAborted();
            if (source.kind !== 'local_text' || source.ref !== ref) return 'denied';
            if (!directPolicy) return target.mode === modelMode ? 'allowed' : 'denied';
            if (target.mode !== 'direct' || target.origin !== directPolicy.origin ||
                !directPolicy.sourcePaths.length || typeof fs.processPath !== 'function') return 'denied';

            const cwd = authorized ? authorized.cwd : await workingDirectory.ensure(parent, signal);
            if (!path.isAbsolute(filename) && !(typeof cwd === 'string' && path.isAbsolute(cwd))) return 'denied';
            const candidate = path.resolve(cwd ?? '', filename);
            const allowed = directPolicy.sourcePaths.find(file => path.relative(file, candidate) === '');
            if (!allowed) return 'denied';

            // Check the backend's canonical path without interpreting its opaque key.
            // The lexical check above also avoids resolving unapproved inputs.
            const resolved = await fs.resolve(filename, { cwd, signal });
            signal.throwIfAborted();
            if (!matchesProcessPath(resolved, allowed) || (authorized && authorized.key !== resolved.targetKey)) return 'denied';
            authorized ??= { cwd, key: resolved.targetKey, file: allowed };
            return 'allowed';
          }
        }
      };
    },

    async deliver(_read, request, control) {
      if (control.signal.aborted) return { status: 'not_saved', reason: 'cancelled' };
      if (request.mode === 'return') return { status: 'returned' };
      return { status: 'not_saved', reason: 'access_denied' };
    }
  };

  return { ...adapter, dispose() { scope?.dispose(); } };
}

const LEGACY_STAGE = {
  acquire: 'fetch', classify: 'detect', plan: 'context_budget', map: 'read', reduce: 'draft', verify: 'quality', repair: 'quality'
};

function elapsedStages(events) {
  const started = new Map();
  const durations = new Map();
  const hits = new Map();
  for (const { phase, state, chunkId, at } of events) {
    const key = chunkId ? phase + ':' + chunkId : phase;
    if (state === 'started') started.set(key, at);
    if (state === 'resumed' || state === 'cache_hit') hits.set(chunkId, state);
    if ((state === 'completed' || state === 'failed') && started.has(key)) {
      durations.set(key, (durations.get(key) ?? 0) + Math.max(0, at - started.get(key)));
      started.delete(key);
    }
  }
  return { elapsed: key => durations.get(key) ?? 0, hits };
}

/**
 * Convert the shared result into the original tool response shape. Delivery
 * reports that the main agent received Markdown for a later write.
 * @param {Awaited<ReturnType<typeof import('../../core/read').readWithDiagnostics>>} run
 * @param {ToolInput} input
 * @param {import('../../core/contracts').DeliveryResult | undefined} delivery
 * @param {{events: (import('../../core/contracts').RunEvent & {at: number})[], total: number, modelProvider?: ModelProviderEvidence}} trace
 */
function formatDshResult({ result, diagnostics }, input, delivery, trace) {
  if (result.status === 'cancelled') throw new Error('deep_read_summarize was cancelled');
  const { elapsed, hits } = elapsedStages(trace.events);
  const timings = { detect: elapsed('classify'), fetch: elapsed('acquire') + elapsed('plan'), read: elapsed('map'),
    draft: elapsed('reduce'), quality: elapsed('verify') + elapsed('repair'), total: trace.total };
  const providerFields = trace.modelProvider ? { modelProvider: trace.modelProvider } : {};
  if (result.status !== 'completed') {
    const stage = result.error.code === 'budget_exceeded' ? 'context_budget' : LEGACY_STAGE[result.stage];
    return { ok: false, contractVersion: result.contractVersion, stage, fatal: false, message: result.error.message,
      error: result.error, timings, readTimings: [], ...providerFields };
  }
  const { options } = input;
  const readTimings = diagnostics.chunks.map(({ chunkId, range, attempts, succeeded }) => ({
    chunkId: Number(chunkId), ...range, elapsedMs: elapsed('map:' + chunkId), succeeded,
    cacheHit: hits.get(chunkId) === 'cache_hit', ...(hits.get(chunkId) === 'resumed' ? { resumed: true } : {}), attempts
  }));
  const legacyChunkIds = rows => rows.map(row => ({ ...row, chunkId: Number(row.chunkId) }));
  return {
    ok: true, contractVersion: result.contractVersion, kind: diagnostics.kind, title: diagnostics.title,
    filePath: options.outputDir.replace(/[\\/]+$/, '') + '/' + result.suggestedName,
    chunksCount: diagnostics.chunks.length, lengthMode: options.lengthMode, minWords: options.minWords, fastMode: options.fastMode,
    qualityPassed: result.qualityPassed, qualityIssues: result.issues, qualityChecks: diagnostics.qualityChecks,
    qualityEvidence: {
      sourceFile: input.input.trim(), sourceSha256: result.evidence.sourceSha256, totalLines: result.evidence.sourceLineCount,
      failedChunkIds: result.failedChunks.map(Number), chunkChecks: legacyChunkIds(diagnostics.chunkChecks),
      citationChecks: legacyChunkIds(diagnostics.citationChecks),
      citations: result.citations, modelCalls: result.evidence.modelCalls
    },
    citationVerification: diagnostics.citationVerification, failedChunks: result.failedChunks.length,
    coverageComplete: result.coverageComplete, textSource: 'local-text', sourceStatus: result.sourceStatus,
    sourceComplete: result.sourceStatus === 'complete', note: result.note, delivery, timings, readTimings,
    ...(options.contextBudget === false ? {} : { contextBudget: diagnostics.contextBudget }), ...providerFields
  };
}

module.exports = { createDshHostAdapter, canReadLocalText, formatDshResult };
