'use strict';

const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { CONTRACT_VERSION } = require('../core/contracts');
const { readWithDiagnostics } = require('../core/read');
const { createDeepSeekProvider, DEEPSEEK_ORIGIN, DEEPSEEK_DEFAULT_MODEL } = require('../providers/deepseek');
const { createManagedProvider } = require('../providers/managed');
const { createDshManagedExecutor } = require('../hosts/dsh/managed-executor');
const { createDshHostAdapter, canReadLocalText, formatDshResult } = require('../hosts/dsh/adapter');
const { isLocalTextPath } = require('../hosts/local-source');

const MODEL_REF = 'dsh-current';
const DIRECT_TARGET = Object.freeze(/** @type {const} */ ({ mode: 'direct', origin: DEEPSEEK_ORIGIN }));

/** Read and copy the profile's plugin-only authorization at activation. */
function selectDshDirectProfile(config) {
  const settings = Object.hasOwn(config ?? {}, 'coreLocalText') ? config.coreLocalText : undefined;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
      !Object.hasOwn(settings, 'provider') || settings.provider !== 'deepseek') return undefined;
  const configuredModel = Object.hasOwn(settings, 'model') ? settings.model : DEEPSEEK_DEFAULT_MODEL;
  const model = typeof configuredModel === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(configuredModel)
    ? configuredModel : null;
  const paths = Object.hasOwn(settings, 'allowedSources') && Array.isArray(settings.allowedSources)
    ? [...settings.allowedSources] : [];
  const sourcePaths = paths.every(file => isLocalTextPath(file) && path.isAbsolute(file))
    ? Object.freeze(paths.map(file => path.resolve(file))) : Object.freeze([]);
  const origin = Object.hasOwn(settings, 'allowedOrigin') && settings.allowedOrigin === DEEPSEEK_ORIGIN
    ? DEEPSEEK_ORIGIN : null;
  return Object.freeze({ model, policy: Object.freeze({ origin, sourcePaths }) });
}

/**
 * One optional Core route per tool registration. The registration owns all
 * active Core invocations and cancels them when its DSH services are removed.
 */
function createDshCoreRoute({ engine, getService, usesCustomParser, direct, transport, getApiKey, replay, now = Date.now, observe }) {
  if (replay && replay.provider.target.mode !== 'replay') throw new TypeError('Only a replay binding may be injected here.');
  const lifetime = new AbortController();
  const active = new Set();
  const directEvidence = direct ? { id: 'deepseek', target: DIRECT_TARGET, requestedModel: direct.model } : undefined;

  function unavailable(input, code, message) {
    if (!direct) return null;
    return Promise.resolve(formatDshResult({
      result: { status: 'failed', contractVersion: CONTRACT_VERSION, stage: 'acquire', error: { code, message } },
      diagnostics: null
    }, input, undefined, { events: [], total: 0, modelProvider: directEvidence }));
  }

  function execute(input, exec) {
    if (lifetime.signal.aborted) throw new Error('deep_read_summarize was cancelled');
    if (!canReadLocalText(input.input, input.type) || usesCustomParser(input.type)) {
      return unavailable(input, 'unsupported_capability', 'Direct DeepSeek requires a local UTF-8 text file with a built-in text type.');
    }
    if (direct && !direct.model) return unavailable(input, 'unsupported_capability', 'The profile supplied an invalid DeepSeek model ID.');
    const fs = getService('fs');
    const workingDirectory = getService('workingDirectory');
    if (typeof fs?.resolve !== 'function' || typeof fs?.stat !== 'function' ||
        typeof fs?.readBytes !== 'function' || typeof workingDirectory?.ensure !== 'function' ||
        (direct && (typeof fs.processPath !== 'function' || typeof transport !== 'function'))) {
      return unavailable(input, 'unavailable', 'The DSH services for DeepSeek direct reading are unavailable.');
    }

    const call = run(input, exec, fs, workingDirectory);
    active.add(call);
    const finished = () => active.delete(call);
    void call.then(finished, finished);
    return call;
  }

  function managedProvider(parent, tasks) {
    const bound = createDshManagedExecutor({ engine, parent, llm: getService('llm'), modelRef: MODEL_REF, now });
    const provider = createManagedProvider({
      id: 'dsh-managed',
      executor: {
        describeModel: bound.describeModel,
        execute(request, signal) {
          const task = bound.execute(request, signal);
          tasks.add(task);
          const done = () => tasks.delete(task);
          void task.then(done, done);
          return task;
        }
      }
    });
    return { provider, getRequestedRoute: bound.getRequestedRoute };
  }

  async function run(input, exec, fs, workingDirectory) {
    const controller = new AbortController();
    const signals = [lifetime.signal, exec.signal].filter(Boolean);
    const cancel = () => controller.abort();
    for (const signal of signals) {
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
    }

    const modelRef = direct ? direct.model : replay?.modelRef ?? MODEL_REF;
    const adapter = createDshHostAdapter({
      fs, workingDirectory, parent: exec.agent, modelRef, directPolicy: direct?.policy, modelMode: replay ? 'replay' : 'delegated'
    });
    const tasks = new Set();
    const start = now();
    const events = [];
    const control = {
      runId: randomUUID(), signal: controller.signal,
      // The existing DSH tool signal carries the host's cancellation/timeout.
      deadlineAtMs: Number.MAX_SAFE_INTEGER, now,
      emit(event) { events.push({ ...event, at: now() }); }
    };

    try {
      const { request, ports } = await adapter.open(input, control);
      const managed = direct || replay ? undefined : managedProvider(exec.agent, tasks);
      const provider = direct ? createDeepSeekProvider({
        transport, getApiKey, model: direct.model, modelRef, source: request.source, authorizeModel: ports.authorizeModel, now
      }) : replay?.provider ?? managed.provider;
      const run = await readWithDiagnostics(request, ports, provider, control);
      const delivery = run.result.status === 'completed'
        ? await adapter.deliver(run.result, { mode: 'return' }, control)
        : undefined;
      if (controller.signal.aborted) throw new Error('deep_read_summarize was cancelled');
      observe?.({ ...run, events, delivery });
      const requestedRoute = managed?.getRequestedRoute();
      const modelProvider = directEvidence ?? {
        id: provider.id, target: provider.target, requestedModel: managed ? requestedRoute?.model ?? null : modelRef,
        ...(managed ? { requestedRoute } : {})
      };
      return formatDshResult(run, input, delivery, { events, total: Math.max(0, now() - start), modelProvider });
    } finally {
      // Core can settle before an aborted delegated workflow finishes disposal.
      await Promise.allSettled(tasks);
      adapter.dispose();
      for (const signal of signals) signal.removeEventListener('abort', cancel);
    }
  }

  return {
    execute,
    async dispose() {
      lifetime.abort();
      await Promise.allSettled(active);
    }
  };
}

module.exports = { createDshCoreRoute, selectDshDirectProfile };
