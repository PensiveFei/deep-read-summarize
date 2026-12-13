'use strict';

const path = require('node:path');
const { isCompletedChunk } = require('../core/contracts');
const { createCoreNoteStore } = require('../read-cache');

/**
 * The Host Adapter supplies its trusted workspace cache root. Construction is
 * side-effect free. The directory is created on the first enabled write.
 * @param {{root: string}} options
 * @returns {import('../core/contracts').CheckpointStore}
 */
function createLocalCheckpointStore({ root }) {
  if (typeof root !== 'string' || !root.trim()) throw new TypeError('A local checkpoint root is required.');
  const store = createCoreNoteStore(path.resolve(root));

  return {
    async read(key, signal) {
      signal.throwIfAborted();
      const payload = store.read(key);
      if (!payload) return null;
      try {
        const chunk = JSON.parse(payload);
        return isCompletedChunk(chunk) ? chunk : null;
      } catch (_) {
        return null;
      }
    },

    async write(key, chunk, signal) {
      signal.throwIfAborted();
      if (!isCompletedChunk(chunk)) throw new TypeError('A valid completed chunk is required.');
      const { chunkId, range: { startLine, endLine }, note } = chunk;
      if (!await store.write(key, JSON.stringify({ chunkId, range: { startLine, endLine }, note }), signal)) {
        throw new Error('The local checkpoint could not be written.');
      }
    }
  };
}

module.exports = { createLocalCheckpointStore };
