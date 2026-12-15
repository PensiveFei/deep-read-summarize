'use strict';

const fs = require('node:fs');
const files = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { parseArgs } = require('node:util');
const { CONTRACT_VERSION } = require('../core/contracts');
const { PhaseError } = require('../core/run-control');
const { createLocalSource, isLocalTextPath } = require('./local-source');

/** @typedef {import('../core/contracts').ReadRequest} ReadRequest */
/** @typedef {import('../core/contracts').HostAdapter} HostAdapter */
/** @typedef {import('../core/contracts').RunControl} RunControl */
/** @typedef {import('../core/contracts').ModelTarget} ModelTarget */
/** @typedef {import('../core/contracts').DeliveryRequest} DeliveryRequest */
/** @typedef {import('../core/contracts').DeliveryResult} DeliveryResult */
/** @typedef {'markdown' | 'json'} OutputFormat */
/** @typedef {{sourcePath: string, typeHint: ReadRequest['typeHint'], options: ReadRequest['options']}} CliInput */
/** @typedef {{status: 'not_saved', reason: NonNullable<DeliveryResult['reason']>}} DeliveryFailure */

const TEXT_TYPES = ['auto', 'book', 'paper', 'video', 'blog', 'web'];
const READ_LIMITS = Object.freeze({ maxLines: 1000, maxBytes: 48 * 1024, maxLineChars: 16 * 1024 });
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

const USAGE = [
  'Usage: node scripts/deepread.js --provider <id> [options] <source>',
  '',
  '  <source>                 One local UTF-8 .txt, .md, or .markdown file',
  '  --provider <id>          Select the model provider for this source',
  '  --model <id>             Override the provider default model',
  '  --type <type>            auto, book, paper, video, blog, or web (default: auto)',
  '  --length <mode>          standard or concise (default: standard)',
  '  --min-words <n>          Override the selected length preset minimum',
  '  --format <format>        markdown or json (default: markdown)',
  '  -o, --output <path>      Save in an existing directory instead of writing to stdout',
  '  --overwrite              Replace an existing regular output file',
  '  --timeout-ms <n>         Read deadline in milliseconds (default: 300000)',
  '  -h, --help               Show usage',
  ''
].join('\n');

/** @param {unknown} value @returns {value is string} */
function validPath(value) {
  return typeof value === 'string' && value.trim().length > 0 && !/[\u0000\r\n]/.test(value) &&
    !/^(?:file:|[a-z][a-z0-9+.-]*:\/\/)/i.test(value);
}

function integerOption(value, flag, max) {
  const number = Number(value);
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(number) || number < 1 || number > max) {
    throw new Error(flag + ' expects an integer from 1 to ' + max + '.');
  }
  return number;
}

/** @param {string[]} argv */
function parseCliArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv, strict: true, allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' }, provider: { type: 'string' }, model: { type: 'string' },
        type: { type: 'string', default: 'auto' }, length: { type: 'string', default: 'standard' },
        'min-words': { type: 'string' }, format: { type: 'string', default: 'markdown' },
        output: { type: 'string', short: 'o' }, overwrite: { type: 'boolean' }, 'timeout-ms': { type: 'string' }
      }
    });
  } catch (_) {
    throw new Error('Invalid arguments. Run with --help for usage.');
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: /** @type {const} */ (true) };
  if (positionals.length !== 1 || !isLocalTextPath(positionals[0])) {
    throw new Error('Specify one local UTF-8 .txt, .md, or .markdown source file.');
  }
  if (!TEXT_TYPES.includes(values.type)) throw new Error('--type must be auto, book, paper, video, blog, or web.');
  if (values.length !== 'standard' && values.length !== 'concise') throw new Error('--length must be standard or concise.');
  if (values.format !== 'markdown' && values.format !== 'json') throw new Error('--format must be markdown or json.');
  if (values.output !== undefined && !validPath(values.output)) throw new Error('--output expects a local file path.');
  if (values.overwrite && values.output === undefined) throw new Error('--overwrite requires --output.');

  /** @type {CliInput} */
  const input = {
    sourcePath: positionals[0],
    typeHint: /** @type {CliInput['typeHint']} */ (values.type),
    options: {
      lengthMode: values.length,
      ...(values['min-words'] === undefined ? {} : { minWords: integerOption(values['min-words'], '--min-words', 100000) })
    }
  };
  /** @type {DeliveryRequest} */
  const delivery = values.output === undefined ? { mode: 'return' }
    : { mode: 'save', destination: values.output, replace: values.overwrite === true };
  const timeoutMs = values['timeout-ms'] === undefined ? DEFAULT_TIMEOUT_MS
    : integerOption(values['timeout-ms'], '--timeout-ms', 0x7fffffff);
  const format = /** @type {OutputFormat} */ (values.format);
  return { help: /** @type {const} */ (false), input, provider: values.provider, model: values.model, format, delivery, timeoutMs };
}

/** @param {NonNullable<DeliveryResult['reason']>} reason @returns {DeliveryFailure} */
function notSaved(reason) {
  return { status: 'not_saved', reason };
}

/** @param {any} error @param {AbortSignal} signal */
function deliveryFailure(error, signal) {
  if (signal.aborted) return notSaved('cancelled');
  if (error?.code === 'EEXIST' || error?.code === 'EISDIR') return notSaved('conflict');
  if (error?.code === 'EACCES' || error?.code === 'EPERM' || error?.code === 'EROFS') return notSaved('access_denied');
  return notSaved('write_failed');
}

/**
 * @param {string} destination
 * @param {string} content
 * @param {boolean} replace
 * @param {AbortSignal} signal
 * @returns {Promise<DeliveryResult>}
 */
async function saveFile(destination, content, replace, signal) {
  const staging = path.join(path.dirname(destination), '.deepread-' + randomUUID() + '.tmp');
  let temporary;
  try {
    signal.throwIfAborted();
    const handle = await files.open(staging, 'wx', 0o600);
    temporary = staging;
    try {
      signal.throwIfAborted();
      await handle.writeFile(content, 'utf8');
      signal.throwIfAborted();
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Commit without yielding between the cancellation check and publication.
    // A hard link publishes only if the path is free, including during a race.
    signal.throwIfAborted();
    if (replace) {
      fs.renameSync(staging, destination);
      temporary = undefined;
    } else {
      fs.linkSync(staging, destination);
    }
    return { status: 'saved', path: destination };
  } catch (error) {
    return deliveryFailure(error, signal);
  } finally {
    if (temporary) await files.unlink(temporary).catch(() => {});
  }
}

/** @param {{cwd: string, permittedTarget: ModelTarget, format: OutputFormat, stdout: NodeJS.WritableStream}} options */
function createCliHostAdapter({ cwd, permittedTarget, format, stdout }) {
  /** @type {ReturnType<typeof createLocalSource> | undefined} */
  let scope;

  /**
   * Check predictable conflicts before sending the source, then check again
   * before staging. The final no-overwrite guarantee is the atomic link.
   * @param {DeliveryRequest} request @param {RunControl} control
   * @returns {{request: DeliveryRequest} | {failure: DeliveryFailure}}
   */
  function prepareDelivery(request, control) {
    const { signal } = control;
    if (signal.aborted) return { failure: notSaved('cancelled') };
    if (request.mode === 'return') return { request };
    if (!validPath(request.destination)) return { failure: notSaved('access_denied') };

    try {
      const absolute = path.resolve(cwd, request.destination);
      const name = path.basename(absolute);
      if (!name) return { failure: notSaved('conflict') };
      const parent = fs.realpathSync.native(path.dirname(absolute));
      if (!fs.statSync(parent).isDirectory()) return { failure: notSaved('write_failed') };
      const destination = path.join(parent, name);
      const existing = fs.lstatSync(destination, { throwIfNoEntry: false });
      if (existing && (!request.replace || !existing.isFile())) return { failure: notSaved('conflict') };
      return { request: { ...request, destination } };
    } catch (error) {
      return { failure: deliveryFailure(error, signal) };
    }
  }

  /** @type {HostAdapter} */
  const adapter = {
    async open(rawInput, control) {
      const { sourcePath, modelRef, typeHint, options } = /** @type {CliInput & Pick<ReadRequest, 'modelRef'>} */ (rawInput);
      control.signal.throwIfAborted();
      if (!isLocalTextPath(sourcePath)) throw new PhaseError('unsupported_capability', 'Expected one local UTF-8 text file.');
      const ref = path.resolve(cwd, sourcePath);
      scope = createLocalSource({ root: path.dirname(ref), readLimits: READ_LIMITS });
      return {
        request: { contractVersion: CONTRACT_VERSION, source: { kind: 'local_text', ref }, modelRef, typeHint, options },
        ports: {
          source: scope.source, readLimits: READ_LIMITS, maxInFlight: 1,
          async authorizeModel(target, source, signal) {
            signal.throwIfAborted();
            const allowed = target.mode === permittedTarget.mode && (target.mode !== 'direct' ||
              (permittedTarget.mode === 'direct' && target.origin === permittedTarget.origin));
            return allowed && source.kind === 'local_text' && source.ref === ref ? 'allowed' : 'denied';
          }
        }
      };
    },

    async deliver(result, request, control) {
      const prepared = prepareDelivery(request, control);
      if ('failure' in prepared) return prepared.failure;
      const content = format === 'json' ? JSON.stringify(result, null, 2) + '\n'
        : result.note + (result.note.endsWith('\n') ? '' : '\n');
      if (prepared.request.mode === 'save') {
        return saveFile(prepared.request.destination, content, prepared.request.replace === true, control.signal);
      }
      try {
        control.signal.throwIfAborted();
        await new Promise((resolve, reject) => stdout.write(content, error => error ? reject(error) : resolve(undefined)));
        return { status: 'returned' };
      } catch (error) {
        return deliveryFailure(error, control.signal);
      }
    }
  };

  return { ...adapter, prepareDelivery, dispose() { scope?.dispose(); } };
}

module.exports = { createCliHostAdapter, parseCliArgs, USAGE };
