'use strict';

const { randomUUID } = require('node:crypto');
const { readWithDiagnostics } = require('../core/read');
const { problem } = require('../core/run-control');
const { createCliHostAdapter, parseCliArgs, USAGE } = require('../hosts/cli');
const { createDeepSeekProvider, DEEPSEEK_ORIGIN } = require('../providers/deepseek');

const DELIVERY_MESSAGES = {
  conflict: 'Output path already exists. Choose a different path or pass --overwrite for a regular file.',
  access_denied: 'Access to the output was denied.',
  write_failed: 'Could not write the output.'
};

/** @typedef {import('../core/contracts').RunEvent} RunEvent */
/** @typedef {import('../core/contracts').DeliveryResult} DeliveryResult */
/** @typedef {Awaited<ReturnType<typeof readWithDiagnostics>> & {events: RunEvent[], delivery?: DeliveryResult}} RunObservation */

/**
 * @param {string[]} argv
 * @param {{
 *   cwd: string, signal: AbortSignal, stdout: NodeJS.WritableStream, stderr: NodeJS.WritableStream,
 *   transport: Parameters<typeof createDeepSeekProvider>[0]['transport'],
 *   getApiKey: Parameters<typeof createDeepSeekProvider>[0]['getApiKey'],
 *   replay?: {modelRef: string, provider: import('../core/contracts').ModelProvider},
 *   now?: () => number, observe?: (run: RunObservation) => void
 * }} runtime
 */
async function runCli(argv, { cwd, signal, stdout, stderr, transport, getApiKey, replay, now = Date.now, observe }) {
  if (replay && replay.provider.target.mode !== 'replay') throw new TypeError('Only a replay binding may be injected here.');
  const report = message => stderr.write('[deepread] ' + message + '\n');
  function cancelled() {
    report('Cancelled.');
    return 130;
  }

  let command;
  try {
    command = parseCliArgs(argv);
  } catch (error) {
    report(error.message);
    return 2;
  }
  if (command.help) {
    stdout.write(USAGE + '\n--provider deepseek allows sending the selected file to ' + DEEPSEEK_ORIGIN +
      '.\nSet DEEPSEEK_API_KEY in the environment before running the command.\n');
    return 0;
  }
  if (command.provider !== (replay?.provider.id ?? 'deepseek')) {
    report('Pass --provider deepseek to authorize sending the selected source to DeepSeek.');
    return 2;
  }
  if (command.model !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(command.model)) {
    report('--model expects a DeepSeek model ID.');
    return 2;
  }

  /** @type {RunEvent[] | undefined} */
  const events = observe ? [] : undefined;
  /** @type {import('../core/contracts').RunControl} */
  const control = {
    runId: randomUUID(), signal, now, deadlineAtMs: now() + command.timeoutMs,
    emit(event) {
      events?.push(event);
      const { phase, state, chunkId } = event;
      report(phase + (chunkId ? ' ' + chunkId : '') + ' ' + state);
    }
  };
  const adapter = createCliHostAdapter({
    cwd, stdout, format: command.format, permittedTarget: replay?.provider.target ?? { mode: 'direct', origin: DEEPSEEK_ORIGIN }
  });

  function deliveryError(outcome) {
    if (outcome.reason === 'cancelled') return cancelled();
    report(DELIVERY_MESSAGES[outcome.reason] ?? DELIVERY_MESSAGES.write_failed);
    return 1;
  }

  try {
    const delivery = adapter.prepareDelivery(command.delivery, control);
    if ('failure' in delivery) return deliveryError(delivery.failure);
    const { request, ports } = await adapter.open({ ...command.input, modelRef: command.model ?? replay?.modelRef ?? 'deepseek' }, control);
    const provider = replay?.provider ?? createDeepSeekProvider({
      transport, getApiKey, model: command.model, modelRef: request.modelRef, source: request.source,
      authorizeModel: ports.authorizeModel, now
    });
    const run = await readWithDiagnostics(request, ports, provider, control);
    const { result } = run;
    if (result.status !== 'completed') observe?.({ ...run, events });
    if (signal.aborted || result.status === 'cancelled') return cancelled();
    if (result.status !== 'completed') {
      report(result.stage + ' ' + result.error.code + '. ' + result.error.message);
      return 1;
    }

    const outcome = await adapter.deliver(result, delivery.request, control);
    observe?.({ ...run, events, delivery: outcome });
    if (outcome.status === 'not_saved') return deliveryError(outcome);
    if (!result.qualityPassed) report('The note did not pass all quality checks. Review the result before use.');
    if (outcome.status === 'saved') report('Saved ' + JSON.stringify(outcome.path) + '.');
    return 0;
  } catch (error) {
    if (signal.aborted) return cancelled();
    const issue = problem(error, 'source_unavailable', 'Could not open the local source or complete the run.');
    report(issue.code + '. ' + issue.message);
    return 1;
  } finally {
    adapter.dispose();
  }
}

module.exports = { runCli };
