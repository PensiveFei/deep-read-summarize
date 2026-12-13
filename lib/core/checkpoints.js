'use strict';

const { CONTRACT_VERSION, isCompletedChunk } = require('./contracts');

const SOURCE_HASH = /^[a-f0-9]{64}$/;
// Bump when the numbered source prompt or Map record identity changes.
const MAP_KEY_VERSION = 'deepread-core-map-v1';

/** @typedef {import('./contracts').CompletedChunk} CompletedChunk */
/** @typedef {import('./contracts').LineRange} LineRange */
/** @typedef {import('./contracts').ModelRequest} ModelRequest */
/** @typedef {import('./contracts').ModelRoute} ModelRoute */
/** @typedef {'cache' | 'checkpoint'} StorageKind */

function named(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/** @param {ModelRoute | null} route */
function routeIdentity(route) {
  if (!route || ![route.provider, route.model, route.revision].every(named)) return null;
  return [route.provider, route.model, route.revision];
}

/**
 * Resume saves each observed successful Map result. The reusable cache only
 * receives candidates after the caller finishes the independent source check.
 * The host hashes opaque keys for storage and chooses the workspace scope.
 * @param {{
 *   store?: import('./contracts').CheckpointStore,
 *   options: import('./contracts').ReadOptions,
 *   sourceSha256: string,
 *   provider: import('./contracts').ModelProvider,
 *   model: import('./contracts').ModelProfile,
 *   run: ReturnType<typeof import('./run-control').createRun>
 * }} context
 */
function createMapCheckpoints({ store, options, sourceSha256, provider, model, run }) {
  const useCache = options.readCache === true;
  const useResume = options.resumeReads === true;
  if (!store || (!useCache && !useResume) || !SOURCE_HASH.test(sourceSha256) || !named(provider.id)) return null;

  const route = routeIdentity(model.resolvedRoute);
  if (!route) return null;
  const { target } = provider;
  const origin = target.mode === 'direct' ? target.origin : null;
  if (target.mode === 'direct' && !named(origin)) return null;

  const scope = [MAP_KEY_VERSION, CONTRACT_VERSION, sourceSha256, provider.id, target.mode, origin, route, model.outputLimit];
  /** @type {StorageKind[]} */
  const modes = [];
  if (useCache) modes.push('cache');
  if (useResume) modes.push('checkpoint');
  /** @type {Map<string, CompletedChunk>} */
  const pendingCache = new Map();

  /**
   * The acquired digest and inclusive range bind the source text in the user
   * message. The version also binds its line-number formatting.
   * @param {StorageKind} mode @param {ModelRequest} call @param {string} chunkId @param {LineRange} range
   */
  function keyFor(mode, call, chunkId, { startLine, endLine }) {
    return JSON.stringify([scope, mode, chunkId, startLine, endLine, call.modelRef,
      call.maxOutputTokens, call.output.kind, call.messages[0].content]);
  }

  /** @param {string} key @param {CompletedChunk} chunk @param {StorageKind} mode */
  async function write(key, chunk, mode) {
    try {
      await run.call(signal => store.write(key, chunk, signal));
    } catch (_) {
      run.check();
      run.emit('map', mode === 'checkpoint' ? 'checkpoint_write_failed' : 'cache_write_failed', chunk.chunkId);
    }
  }

  return {
    /** @param {ModelRequest} call @param {string} chunkId @param {LineRange} range */
    async read(call, chunkId, range) {
      for (const mode of modes) {
        const key = keyFor(mode, call, chunkId, range);
        let chunk;
        try {
          chunk = await run.call(signal => store.read(key, signal));
        } catch (_) {
          run.check();
          run.emit('map', mode === 'checkpoint' ? 'checkpoint_read_failed' : 'cache_read_failed', chunkId);
          continue;
        }
        if (!isCompletedChunk(chunk) || chunk.chunkId !== chunkId ||
            chunk.range.startLine !== range.startLine || chunk.range.endLine !== range.endLine) continue;
        if (mode === 'checkpoint' && useCache) {
          pendingCache.set(keyFor('cache', call, chunkId, range), { chunkId, range, note: chunk.note });
        }
        return { mode, note: chunk.note };
      }
      return null;
    },

    /** @param {ModelRequest} call @param {CompletedChunk} chunk @param {ModelRoute | null} observedRoute */
    async save(call, chunk, observedRoute) {
      const actual = routeIdentity(observedRoute);
      if (!actual || actual.some((part, position) => part !== route[position])) return;
      const { chunkId, range } = chunk;
      if (useResume) await write(keyFor('checkpoint', call, chunkId, range), chunk, 'checkpoint');
      if (useCache) pendingCache.set(keyFor('cache', call, chunkId, range), chunk);
    },

    async publishReviewed() {
      for (const [key, chunk] of pendingCache) await write(key, chunk, 'cache');
      pendingCache.clear();
    }
  };
}

module.exports = { createMapCheckpoints };
