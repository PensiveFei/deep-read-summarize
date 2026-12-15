'use strict';

const { ERROR_CODES } = require('../core/contracts');

/** @typedef {import('../core/contracts').ModelProvider} ModelProvider */
/**
 * The owning host binds its live session behind this v1 interface.
 * @typedef {{describeModel: ModelProvider['describeModel'], execute: ModelProvider['generate']}} ManagedExecutor
 */

const TARGET = Object.freeze(/** @type {const} */ ({ mode: 'delegated' }));
const CANCELLED = Object.freeze(/** @type {const} */ ({ status: 'stopped', reason: 'cancelled', route: null, usage: null }));

/**
 * @param {{executor: ManagedExecutor, id?: string}} options
 * @returns {ModelProvider}
 */
function createManagedProvider({ executor, id = 'managed' }) {
  if (typeof id !== 'string' || !id.trim() ||
      typeof executor?.describeModel !== 'function' || typeof executor?.execute !== 'function') {
    throw new TypeError('A provider ID and a managed executor are required.');
  }
  /** @type {ModelProvider} */
  const provider = {
    id,
    target: TARGET,
    async describeModel(modelRef, signal) {
      signal.throwIfAborted();
      const profile = await executor.describeModel(modelRef, signal);
      signal.throwIfAborted();
      return profile;
    },
    async generate(request, signal) {
      if (signal.aborted) return CANCELLED;
      try {
        const result = await executor.execute(request, signal);
        return signal.aborted ? CANCELLED : result;
      } catch (error) {
        if (signal.aborted || error?.name === 'AbortError' || error?.code === 'cancelled') return CANCELLED;
        const code = ERROR_CODES.includes(error?.code) ? error.code : 'unavailable';
        return { status: 'failed', error: { code, message: 'The delegated model request failed.' }, route: null, usage: null };
      }
    }
  };
  return Object.freeze(provider);
}

module.exports = { createManagedProvider };
