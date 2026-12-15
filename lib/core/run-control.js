'use strict';

const { ERROR_CODES } = require('./contracts');
const { estimateTokens } = require('./planning');

/** @typedef {import('./contracts').ErrorCode} ErrorCode */
/** @typedef {import('./contracts').ModelRequest} ModelRequest */
/** @typedef {import('./contracts').ReadEvidence['modelCalls'][number]} ModelCall */
/** @typedef {{inputBudget: number}} InputBudget */

class PhaseError extends Error {
  /** @param {ErrorCode} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** @param {any} error @param {ErrorCode} code @param {string} message @returns {import('./contracts').Problem} */
function problem(error, code, message) {
  if (error instanceof PhaseError) return { code: error.code, message: error.message };
  return { code: ERROR_CODES.includes(error?.code) ? error.code : code, message };
}

// One signal covers authorization, source pages and all Provider calls. Race
// each wait so a port that ignores cancellation cannot hold the run open.
/** @param {Pick<import('./contracts').RunControl, 'signal' | 'deadlineAtMs' | 'now'>} control */
function runWindow(control) {
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort(new PhaseError('cancelled', 'The read was cancelled.'));
  const expire = () => controller.abort(new PhaseError('timeout', 'The read deadline was reached.'));
  control.signal.addEventListener('abort', cancel, { once: true });
  if (control.signal.aborted) cancel();
  const delay = control.deadlineAtMs - control.now();
  const timer = delay > 0 && delay <= 0x7fffffff ? setTimeout(expire, delay) : undefined;

  function check() {
    if (!signal.aborted && control.now() >= control.deadlineAtMs) expire();
    signal.throwIfAborted();
  }

  /** @template T @param {(signal: AbortSignal) => T | PromiseLike<T>} operation */
  async function call(operation) {
    check();
    let onAbort;
    const stopped = new Promise((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      // Attach both handlers before invoking the port, including sync throws.
      const work = Promise.resolve().then(() => {
        check();
        return operation(signal);
      });
      const result = await Promise.race([work, stopped]);
      check();
      return result;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  return {
    call, check, cancel, stop: error => controller.abort(error),
    close() {
      clearTimeout(timer);
      control.signal.removeEventListener('abort', cancel);
    }
  };
}

/** @param {import('./contracts').ModelResult} reply @returns {import('./contracts').Problem} */
function modelProblem(reply) {
  if (reply?.status === 'failed' && ERROR_CODES.includes(reply.error?.code)) {
    return { code: reply.error.code, message: reply.error.message || 'The model request failed.' };
  }
  if (reply?.status === 'stopped') {
    if (reply.reason === 'length') return { code: 'budget_exceeded', message: 'The model reached its output limit.' };
    if (reply.reason === 'policy') return { code: 'policy_denied', message: 'The model declined the request.' };
  }
  return { code: 'invalid_output', message: 'The model returned an invalid result.' };
}

/**
 * @param {import('./contracts').RunControl} control
 * @param {import('./contracts').ModelProvider} provider
 */
function createRun(control, provider) {
  const run = runWindow(control);
  let sequence = 0;

  /** @param {ModelRequest} request */
  async function measure(request) {
    if (typeof provider.countTokens === 'function') {
      try {
        const measured = await run.call(signal => provider.countTokens(request, signal));
        if (Number.isSafeInteger(measured?.count) && measured.count > 0) return measured.count;
      } catch (_) {
        run.check();
      }
    }
    return request.messages.reduce((sum, message) => sum + estimateTokens(message.content), 0);
  }

  /** @param {ModelRequest} request @param {InputBudget | null} budget */
  async function assertFits(request, budget) {
    if (budget && await measure(request) > budget.inputBudget) {
      throw new PhaseError('budget_exceeded', 'The rendered model request exceeds its input budget.');
    }
  }

  /** @param {ModelRequest} modelRequest @param {ModelCall[]} calls */
  async function generate(modelRequest, calls) {
    /** @type {import('./contracts').ModelResult} */
    let reply;
    try {
      reply = await run.call(signal => provider.generate(modelRequest, signal));
    } catch (error) {
      run.check();
      reply = { status: 'failed', error: problem(error, 'unavailable', 'The model request failed.'), route: null, usage: null };
    }
    if ((reply?.status === 'stopped' && reply.reason === 'cancelled') ||
        (reply?.status === 'failed' && reply.error?.code === 'cancelled')) run.cancel();
    run.check();
    calls.push({ callId: modelRequest.callId, phase: modelRequest.phase,
      observation: { route: reply?.route ?? null, usage: reply?.usage ?? null } });
    return reply;
  }

  return {
    ...run,
    measure, assertFits, generate,
    /** @param {import('./contracts').Phase} phase @param {string} state @param {string} [chunkId] */
    emit: (phase, state, chunkId) => control.emit({
      runId: control.runId, seq: ++sequence, phase, state, ...(chunkId ? { chunkId } : {})
    })
  };
}

module.exports = { createRun, runWindow, modelProblem, PhaseError, problem };
