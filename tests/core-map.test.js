'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { test } = require('node:test');

const { runMap } = require('../lib/core/map');
const { createLocalSource } = require('../lib/hosts/local-source');
const replay = require('./fixtures/f03/replay.cjs');

const SOURCE = path.join(__dirname, 'fixtures/e2e/source.md');
const SOURCE_SHA256 = 'e262ea1f470478134fc6268395ed10802837f490465f452e4c4eed96000a8234';

async function setup(t, { options = {}, text, signal, caseId, structuredOutput, hostLimit = 4, modelLimit = 1 } = {}) {
  const { control, events } = replay.makeControl(signal);
  const { host } = replay.makeReplayHost();
  const { request, ports } = await host.open({ modelRef: replay.MODEL_REF }, control);
  request.options = { ...request.options, maxChunks: 2, ...options };

  const temp = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temp, 'drs-core-map-'));
  const file = path.join(root, request.source.ref);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (text === undefined) fs.copyFileSync(SOURCE, file);
  else fs.writeFileSync(file, text, 'utf8');
  const readLimits = { maxLines: 2, maxBytes: 512, maxLineChars: 256 };
  const scope = createLocalSource({ root, readLimits });
  t.after(() => {
    scope.dispose();
    const resolved = fs.realpathSync.native(root);
    assert.equal(path.dirname(resolved), temp);
    assert.match(path.basename(resolved), /^drs-core-map-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });

  const readPages = [];
  ports.source = { ...scope.source, async readLines(...args) {
    const page = await scope.source.readLines(...args);
    readPages.push(page);
    return page;
  } };
  ports.readLimits = readLimits;
  ports.maxInFlight = hostLimit;
  const fixture = replay.makeReplayProvider({ caseId, structuredOutput });
  const provider = { ...fixture.provider, async describeModel(...args) {
    return { ...await fixture.provider.describeModel(...args), maxInFlight: modelLimit };
  } };
  return { request, ports, control, events, provider, calls: fixture.calls, readPages,
    run: () => runMap(request, ports, provider, control) };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function failure(code) {
  return { status: 'failed', error: { code, message: 'Fixture failure.' }, route: null, usage: null };
}

test('explicit type wins and Task 05 replay reads the real snapshot through the Core plan', async t => {
  const f = await setup(t);
  f.request.typeHint = 'paper';
  const result = await f.run();
  assert.equal(result.status, 'completed');
  assert.equal(result.kind, 'paper');
  assert.equal(result.snapshot.sha256, SOURCE_SHA256);
  assert.equal(result.snapshot.lineCount, replay.LINES.length);
  assert.equal(result.coverageComplete, true);
  assert.deepEqual(result.failedChunks, []);
  assert.deepEqual(result.chunks.map(chunk => chunk.range), [{ startLine: 1, endLine: 6 }, { startLine: 7, endLine: 9 }]);
  assert.deepEqual(result.chunks.map(chunk => chunk.note), [replay.LINES[0], replay.LINES[6]]);
  assert.deepEqual(f.calls.map(call => call.phase), ['map', 'map']);
  const sourceMessages = f.calls.flatMap(call => call.messages[1].content.split('\n').slice(0, -1));
  assert.deepEqual(sourceMessages, replay.LINES.map((line, i) => (i + 1) + ': ' + line));
  assert.ok(f.readPages.length > 1);
  assert.deepEqual(f.readPages.flatMap(page => page.lines.map(row => row.number)), replay.LINES.map((_, i) => i + 1));
  assert.ok(f.calls.every(call => !JSON.stringify(call).includes(f.request.source.ref)));
  assert.deepEqual(f.events.map(event => event.seq), f.events.map((_, i) => i + 1));
});

test('automatic classification replays both structured forms before Map', async t => {
  for (const structuredOutput of ['schema', 'json_text']) {
    const f = await setup(t, { structuredOutput });
    f.request.typeHint = 'auto';
    const result = await f.run();
    assert.equal(result.status, 'completed');
    assert.equal(result.kind, 'blog');
    assert.deepEqual(f.calls.map(call => call.phase), ['classify', 'map', 'map']);
    assert.deepEqual(f.calls[0].output.schema.properties.kind.enum, ['book', 'paper', 'video', 'blog', 'web']);
    assert.equal(f.calls[0].output.kind, 'structured');
    assert.ok(f.calls[0].messages[1].content.startsWith('1: ' + replay.QUOTE));
    assert.deepEqual(result.modelCalls.map(call => call.callId), ['classify', 'map-1', 'map-2']);
  }
});

test('automatic classification sends only a bounded UTF-8 snapshot preview', async t => {
  const lines = Array.from({ length: 32 }, (_, i) => '段落 ' + (i + 1) + ' ' + '🚲'.repeat(90));
  const f = await setup(t, { text: lines.join('\n'), options: { contextBudget: false }, modelLimit: 2 });
  f.request.typeHint = 'auto';
  const calls = [];
  const provider = { ...f.provider, async generate(call, signal) {
    calls.push(call);
    if (call.phase === 'classify') return f.provider.generate(call, signal);
    return { status: 'completed', output: { kind: 'text', text: 'Fixture Map result.' }, route: null, usage: null };
  } };
  const result = await runMap(f.request, f.ports, provider, f.control);
  assert.equal(result.status, 'completed');
  assert.equal(result.contextBudget.reason, 'disabled');
  assert.equal(calls[0].phase, 'classify');
  const preview = calls[0].messages[1].content;
  assert.ok(preview.startsWith('1: 段落 1'));
  assert.ok(Buffer.byteLength(preview) <= 2048);
  assert.ok(!preview.includes('段落 30'));
  assert.ok(!/[\uD800-\uDBFF]$/.test(preview));
  assert.ok(calls.slice(1).some(call => call.messages[1].content.includes('段落 30')));
});

test('invalid explicit types and unavailable structured classification produce no generation', async t => {
  const f = await setup(t, { structuredOutput: 'none' });
  let descriptions = 0;
  const provider = { ...f.provider, async describeModel(...args) {
    descriptions++;
    return f.provider.describeModel(...args);
  } };
  f.request.typeHint = 'repo';
  const invalid = await runMap(f.request, f.ports, provider, f.control);
  assert.equal(invalid.stage, 'classify');
  assert.equal(invalid.error.code, 'unsupported_capability');
  assert.equal(descriptions, 0);
  f.request.typeHint = 'auto';
  const unsupported = await runMap(f.request, f.ports, provider, f.control);
  assert.equal(unsupported.stage, 'classify');
  assert.equal(unsupported.error.code, 'unsupported_capability');
  assert.equal(descriptions, 1);
  assert.deepEqual(f.calls, []);
});

test('malformed and out-of-scope classifications fail before any Map', async t => {
  for (const output of [{ kind: 'json', value: { kind: 'repo' } },
    { kind: 'text', text: '{not JSON}' }, { kind: 'json', value: { kind: 'web', extra: true } }]) {
    const f = await setup(t);
    f.request.typeHint = 'auto';
    const phases = [];
    const provider = { ...f.provider, async generate(call) {
      phases.push(call.phase);
      return { status: 'completed', output, route: null, usage: null };
    } };
    const result = await runMap(f.request, f.ports, provider, f.control);
    assert.equal(result.status, 'failed');
    assert.equal(result.stage, 'classify');
    assert.equal(result.error.code, 'invalid_output');
    assert.deepEqual(phases, ['classify']);
  }
});

test('authorization denial and failure stop before source access or any Provider call', async t => {
  const f = await setup(t);
  f.request.typeHint = 'auto';
  const contacted = [];
  const count = name => async () => { contacted.push(name); };
  const provider = { ...f.provider, describeModel: count('describe'), countTokens: count('count'), generate: count('generate') };
  const source = { acquire: count('acquire'), readLines: count('read'), confirm: count('confirm') };
  for (const authorizeModel of [async () => 'denied', async () => { throw new Error('policy store unavailable'); }]) {
    const result = await runMap(f.request, { ...f.ports, source, authorizeModel }, provider, f.control);
    assert.equal(result.status, 'failed');
    assert.equal(result.error.code, 'policy_denied');
    assert.deepEqual(contacted, []);
  }
});

test('Map respects the lowest request, host or Provider concurrency limit', async t => {
  for (const [requestLimit, hostLimit, modelLimit, expected] of [[2, 4, 4, 2], [4, 1, 4, 1], [4, 4, 3, 3]]) {
    const f = await setup(t, { options: { contextBudget: false, maxChunks: 4, readConcurrency: requestLimit },
      hostLimit, modelLimit });
    let active = 0, peak = 0;
    const provider = { ...f.provider, async generate(call, signal) {
      active++;
      peak = Math.max(peak, active);
      try {
        await nextTurn();
        return await f.provider.generate(call, signal);
      } finally {
        active--;
      }
    } };
    const result = await runMap(f.request, f.ports, provider, f.control);
    assert.equal(result.status, 'completed');
    assert.equal(result.chunks.length, 4);
    assert.equal(peak, expected);
  }
});

test('late completion of the first worker leaves chunks and model calls in source order', { timeout: 5000 }, async t => {
  const f = await setup(t, { options: { contextBudget: false, maxChunks: 4 }, modelLimit: 2 });
  const releaseFirst = deferred();
  const later = deferred();
  const finished = [];
  const provider = { ...f.provider, async generate(call, signal) {
    if (call.callId === 'map-1') await releaseFirst.promise;
    const result = await f.provider.generate(call, signal);
    finished.push(call.callId);
    if (call.callId === 'map-3') later.resolve();
    return result;
  } };
  const pending = runMap(f.request, f.ports, provider, f.control);
  try {
    await Promise.race([later.promise, pending.then(() => assert.fail('Map returned before the held chunk was released'))]);
    assert.deepEqual(finished, ['map-2', 'map-3']);
  } finally {
    releaseFirst.resolve();
  }
  const result = await pending;
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.chunks.map(chunk => chunk.chunkId), ['1', '2', '3', '4']);
  assert.deepEqual(result.modelCalls.map(call => call.callId), ['map-1', 'map-2', 'map-3', 'map-4']);
});

test('transient Map failures retry with distinct call IDs; truncation stays terminal', async t => {
  const f = await setup(t, { options: { readRetries: 2 } });
  const requested = [], counted = [];
  const provider = { ...f.provider,
    async countTokens(call) { counted.push(call.callId); return { kind: 'tokenizer', count: 400 }; },
    async generate(call, signal) {
      requested.push(call.callId);
      if (call.callId === 'map-1') return failure('rate_limited');
      if (call.callId === 'map-1-2') return failure('timeout');
      if (call.callId === 'map-1-3') return { status: 'completed', output: { kind: 'text', text: replay.QUOTE }, route: null, usage: null };
      return { status: 'stopped', reason: 'length', route: null, usage: null };
    }
  };
  const result = await runMap(f.request, f.ports, provider, f.control);
  assert.equal(result.status, 'completed');
  assert.deepEqual(counted, ['map-1', 'map-2']);
  assert.deepEqual(requested, ['map-1', 'map-1-2', 'map-1-3', 'map-2']);
  assert.deepEqual(result.chunks.map(chunk => [chunk.status, chunk.attempts]), [['completed', 3], ['failed', 1]]);
  assert.equal(result.chunks[1].error.code, 'budget_exceeded');
  assert.equal(result.modelCalls[0].observation.usage, null);
  assert.deepEqual(f.events.filter(event => event.state === 'retrying').map(event => event.chunkId), ['1', '1']);
});

test('partial and total Map failure preserve ordered gaps and do not invent notes', async t => {
  const f = await setup(t, { caseId: 'failed_chunk', options: { readRetries: 1 } });
  const partial = await f.run();
  assert.equal(partial.status, 'completed');
  assert.equal(partial.coverageComplete, true);
  assert.deepEqual(partial.failedChunks, ['2']);
  assert.equal(partial.chunks[0].note, replay.QUOTE);
  assert.equal(partial.chunks[1].attempts, 2);
  assert.equal(partial.chunks[1].note, undefined);

  const all = await setup(t, { options: { readRetries: 0 }, modelLimit: 2 });
  const provider = { ...all.provider, async generate() { return failure('unavailable'); } };
  const result = await runMap(all.request, all.ports, provider, all.control);
  assert.equal(result.status, 'failed');
  assert.equal(result.stage, 'map');
  assert.equal(result.error.code, 'unavailable');
  assert.deepEqual(result.failedChunks, ['1', '2']);
  assert.deepEqual(result.chunks.map(chunk => [chunk.status, chunk.attempts]), [['failed', 1], ['failed', 1]]);
  assert.ok(result.chunks.every(chunk => !Object.hasOwn(chunk, 'note')));
});

test('a foreign page or a budget failure cannot start Map', async t => {
  const f = await setup(t, { options: { maxChunks: 1 } });
  const corrupted = { ...f.ports.source, async readLines(...args) {
    return { ...await f.ports.source.readLines(...args), sha256: 'foreign' };
  } };
  const wrong = await runMap(f.request, { ...f.ports, source: corrupted }, f.provider, f.control);
  assert.equal(wrong.error.code, 'source_changed');
  const tooLarge = await f.run();
  assert.equal(tooLarge.status, 'failed');
  assert.equal(tooLarge.stage, 'plan');
  assert.equal(tooLarge.error.code, 'budget_exceeded');
  assert.deepEqual(f.calls, []);
});

test('cancellation returns promptly, closes the signal, and ignores a non-cooperative late result', { timeout: 5000 }, async t => {
  const controller = new AbortController();
  const f = await setup(t, { signal: controller.signal, options: { readConcurrency: 1 } });
  const firstStarted = deferred();
  const release = deferred();
  const calls = [];
  let finished = false;
  const provider = { ...f.provider, async generate(call, signal) {
    calls.push(call.callId);
    firstStarted.resolve(signal);
    await release.promise;
    finished = true;
    return { status: 'completed', output: { kind: 'text', text: 'LATE RESULT' }, route: null, usage: null };
  } };
  const pending = runMap(f.request, f.ports, provider, f.control);
  try {
    const signal = await Promise.race([firstStarted.promise, pending.then(() => assert.fail('Expected an active Map call'))]);
    controller.abort();
    const result = await pending;
    assert.equal(result.status, 'cancelled');
    assert.equal(result.stage, 'map');
    assert.equal(result.error.code, 'cancelled');
    assert.equal(signal.aborted, true);
    assert.equal(finished, false);
    const emitted = f.events.slice();
    release.resolve();
    await nextTurn();
    assert.equal(finished, true);
    assert.deepEqual(calls, ['map-1']);
    assert.deepEqual(f.events, emitted);
    assert.ok(!JSON.stringify(result).includes('LATE RESULT'));
    assert.ok(!Object.hasOwn(result, 'chunks'));
  } finally {
    release.resolve();
  }
});

test('a deadline reached during a transient failure prevents further attempts', async t => {
  const f = await setup(t, { options: { readRetries: 3 } });
  let now = replay.FIXED_TIME;
  let calls = 0;
  const control = { ...f.control, now: () => now };
  const provider = { ...f.provider, async generate() {
    calls++;
    now = control.deadlineAtMs;
    return failure('rate_limited');
  } };
  const result = await runMap(f.request, f.ports, provider, control);
  assert.equal(result.status, 'failed');
  assert.equal(result.stage, 'map');
  assert.equal(result.error.code, 'timeout');
  assert.equal(calls, 1);
});
