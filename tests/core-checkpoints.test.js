'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: nextTurn, setTimeout: wait } = require('node:timers/promises');
const { test } = require('node:test');

const { read } = require('../lib/core/read');
const { createLocalSource } = require('../lib/hosts/local-source');
const { createLocalCheckpointStore } = require('../lib/hosts/local-checkpoints');
const legacy = require('../lib/read-cache');
const replay = require('./fixtures/f03/replay.cjs');

const FIXTURE = path.join(__dirname, 'fixtures/e2e/source.md');
const NAMESPACE = '.deepread-core-checkpoints-v1';
const LIMITS = { maxLines: 3, maxBytes: 1024, maxLineChars: 256 };
const ROUTE = { provider: 'fixture-replay', model: replay.MODEL_REF, revision: '1' };

function workspace(t) {
  const tmp = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tmp, 'drs-core-checkpoints-'));
  const source = path.join(root, 'source.md');
  fs.copyFileSync(FIXTURE, source);
  t.after(() => {
    const resolved = fs.realpathSync.native(root);
    assert.equal(path.dirname(resolved), tmp);
    assert.match(path.basename(resolved), /^drs-core-checkpoints-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return { root, source, directory: path.join(root, NAMESPACE) };
}

function records({ directory }) {
  return fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => name.endsWith('.json')) : [];
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function draftFrom(call, citationLine) {
  const match = /模板：\n(---[\s\S]*?\n---)/.exec(call.messages[1].content);
  assert.ok(match);
  return [match[1], '# 写清提交信息', '## 1. 概述', '记录改动原因。', '## 2. 结构', '说明验证结果。',
    '## 3. 概念', '保留回滚的边界。', '## 4. 引用', '“' + replay.QUOTE + '”（第 ' + citationLine + ' 行）'].join('\n');
}

function auditFrom(call) {
  const blocks = [...call.messages[1].content.matchAll(/^块 (\d+)（原文行 (\d+)–(\d+)）\n((?:^\d+: .*\n)+)/gm)]
    .map(([, chunkId, start, end, text]) => {
      const startLine = Number(start), endLine = Number(end);
      const rows = text.slice(0, -1).split('\n');
      const physicalLines = replay.LINES.slice(startLine - 1, endLine);
      assert.deepEqual(rows, physicalLines.map((line, index) => (startLine + index) + ': ' + line));
      return { chunkId, startLine, endLine, covered: true, sourceExcerpt: physicalLines.find(line => line.trim()) };
    });
  assert.ok(blocks.length, 'QC has to receive the original rows');
  const first = blocks.find(block => block.startLine === 1);
  return {
    sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
    issues: [], chunkChecks: blocks, citationChecks: first ? [{
      chunkId: first.chunkId, startLine: 1, endLine: 1, quote: replay.QUOTE, sourceQuote: replay.QUOTE, location: '第 1 行', verified: true
    }] : []
  };
}

function setup(t, ws, {
  options = {}, signal, resolvedRoute = ROUTE, actualRoute = resolvedRoute, citationLine = 1,
  maxOutputTokens = 512, providerId = 'fixture-replay', modelRef = replay.MODEL_REF, typeHint = 'blog', store, mapReply
} = {}) {
  const { control, events } = replay.makeControl(signal);
  const scope = createLocalSource({ root: ws.root, readLimits: LIMITS });
  t.after(() => scope.dispose());
  const calls = [], pages = [], confirmations = [];
  const localStore = store ?? createLocalCheckpointStore({ root: ws.root });
  const request = { contractVersion: 1, source: { kind: 'local_text', ref: path.basename(ws.source) },
    modelRef, typeHint, options: { minWords: 1, lengthMode: 'concise', maxChunks: 2, readRetries: 0, contextBudget: false, ...options } };
  const ports = {
    readLimits: LIMITS, maxInFlight: 1, authorizeModel: async () => 'allowed', checkpoints: localStore,
    source: {
      ...scope.source,
      async readLines(snapshot, range, signal) {
        pages.push({ sha256: snapshot.sha256, range, review: calls.some(call => call.phase === 'reduce') });
        return scope.source.readLines(snapshot, range, signal);
      },
      async confirm(snapshot, signal) {
        confirmations.push(snapshot.sha256);
        return scope.source.confirm(snapshot, signal);
      }
    }
  };
  const text = value => ({ status: 'completed', output: { kind: 'text', text: value }, route: actualRoute, usage: null });
  const provider = {
    id: providerId, target: { mode: 'replay' },
    async describeModel() {
      return { contextWindow: 8192, maxOutputTokens, outputLimit: 'enforced', structuredOutput: 'schema', maxInFlight: 1, resolvedRoute };
    },
    async generate(call, callSignal) {
      callSignal.throwIfAborted();
      calls.push(call);
      switch (call.phase) {
        case 'map':
          return mapReply ? mapReply(call, callSignal, text) : text('完成精读 ' + call.callId);
        case 'reduce':
          return text(draftFrom(call, citationLine));
        case 'verify':
          return { status: 'completed', output: { kind: 'json', value: auditFrom(call) }, route: actualRoute, usage: null };
        default:
          assert.fail('Unexpected fixture phase ' + call.phase);
      }
    }
  };
  return { ports, events, pages, confirmations, calls,
    mapIds: () => calls.filter(call => call.phase === 'map').map(call => call.callId),
    read: () => read(request, ports, provider, control) };
}

const RESUME = { resumeReads: true };
const CACHE = { readCache: true };
const BOTH = { ...RESUME, ...CACHE };

test('Core cache and resume are off by default even with a configured store', async t => {
  const ws = workspace(t);
  let storeCalls = 0;
  const store = {
    async read() { storeCalls++; throw new Error('Disabled store read'); },
    async write() { storeCalls++; throw new Error('Disabled store write'); }
  };
  const first = setup(t, ws, { store });
  const second = setup(t, ws);
  assert.equal((await first.read()).qualityPassed, true);
  assert.equal((await second.read()).qualityPassed, true);
  assert.deepEqual(first.mapIds(), ['map-1', 'map-2']);
  assert.deepEqual(second.mapIds(), first.mapIds());
  assert.equal(storeCalls, 0);
  assert.equal(fs.existsSync(ws.directory), false);
});

test('cancellation preserves a durable completed block and never writes the late block', { timeout: 10000 }, async t => {
  const ws = workspace(t);
  const controller = new AbortController();
  const options = { ...RESUME, maxChunks: 3 };
  const pending = deferred(), waiting = deferred();
  const first = setup(t, ws, { options, signal: controller.signal,
    mapReply(call, signal, text) {
      if (call.callId === 'map-1') return text('已经写完的块');
      waiting.resolve(signal);
      return pending.promise.then(() => text('迟到的结果'));
    }
  });
  t.after(() => pending.resolve());
  const running = first.read();
  const callSignal = await waiting.promise;
  assert.equal(records(ws).length, 1, 'the first block is on disk before the second finishes');
  controller.abort();
  const result = await running;
  assert.equal(result.status, 'cancelled');
  assert.equal(result.stage, 'map');
  assert.equal(callSignal.aborted, true);
  const events = first.events.slice();
  pending.resolve();
  await nextTurn();
  assert.deepEqual(first.events, events);
  assert.equal(records(ws).length, 1);

  const next = setup(t, ws, { options });
  assert.equal((await next.read()).qualityPassed, true);
  assert.deepEqual(first.mapIds(), ['map-1', 'map-2']);
  assert.deepEqual(next.mapIds(), ['map-2', 'map-3']);
  assert.deepEqual(next.events.filter(event => event.state === 'resumed').map(event => event.chunkId), ['1']);
  assert.match(next.calls.find(call => call.phase === 'reduce').messages[1].content, /已经写完的块/);
  assert.equal(records(ws).length, 3);
});

test('a partial run resumes only the failed block and promotes both blocks after QC', async t => {
  const ws = workspace(t);
  const first = setup(t, ws, { options: BOTH,
    mapReply: (call, _, text) => call.callId === 'map-2'
      ? { status: 'failed', error: { code: 'unavailable', message: 'Fixture failure.' }, route: null, usage: null }
      : text('已核对的块')
  });
  const partial = await first.read();
  assert.equal(partial.status, 'completed');
  assert.equal(partial.qualityPassed, false);
  assert.deepEqual(partial.failedChunks, ['2']);
  assert.equal(records(ws).length, 1, 'failed quality does not promote notes to the persistent cache');

  const second = setup(t, ws, { options: BOTH });
  assert.equal((await second.read()).qualityPassed, true);
  assert.deepEqual(second.mapIds(), ['map-2']);
  assert.deepEqual(second.events.filter(event => event.state === 'resumed').map(event => event.chunkId), ['1']);
  assert.equal(records(ws).length, 4, 'checkpoint and verified cache entries coexist');
  const third = setup(t, ws, { options: CACHE });
  assert.equal((await third.read()).qualityPassed, true);
  assert.deepEqual(third.mapIds(), []);
});

test('persistent hits reread source and rerun citation QC, with no recalled calls counted as generation', async t => {
  const ws = workspace(t);
  const first = setup(t, ws, { options: CACHE });
  const initial = await first.read();
  assert.equal(initial.qualityPassed, true);
  assert.equal(records(ws).length, 2);

  const second = setup(t, ws, { options: CACHE, citationLine: 2 });
  const result = await second.read();
  assert.equal(result.status, 'completed');
  assert.deepEqual(second.mapIds(), []);
  assert.deepEqual(second.events.filter(event => event.state === 'cache_hit').map(event => event.chunkId), ['1', '2']);
  assert.deepEqual(result.evidence.modelCalls.map(call => call.phase), ['reduce', 'verify']);
  assert.equal(result.evidence.sourceSha256, initial.evidence.sourceSha256);
  const acquire = second.pages.filter(page => !page.review).map(page => [page.sha256, page.range]);
  const review = second.pages.filter(page => page.review).map(page => [page.sha256, page.range]);
  assert.ok(acquire.length > 1);
  assert.deepEqual(review, acquire);
  assert.deepEqual(second.confirmations, [initial.evidence.sourceSha256]);
  assert.equal(result.coverageComplete, true);
  assert.equal(result.qualityPassed, false);
  assert.equal(result.citationVerification, 'mismatch');
  assert.match(result.note, /质量提示/);
});

test('denied authorization never accesses a populated checkpoint store', async t => {
  const ws = workspace(t);
  const first = setup(t, ws, { options: RESUME });
  assert.equal((await first.read()).qualityPassed, true);
  assert.equal(records(ws).length, 2);
  const actualStore = createLocalCheckpointStore({ root: ws.root });
  const hits = [];
  const store = {
    async read(...args) { hits.push('read'); return actualStore.read(...args); },
    async write(...args) { hits.push('write'); return actualStore.write(...args); }
  };
  const denied = setup(t, ws, { options: RESUME, store });
  denied.ports.authorizeModel = async () => 'denied';
  const result = await denied.read();
  assert.equal(result.error.code, 'policy_denied');
  assert.deepEqual(hits, []);
  assert.deepEqual(denied.pages, []);
  assert.deepEqual(denied.calls, []);
});

test('raw source bytes, resolved model identity, prompt and limits invalidate stored Map work', async t => {
  const ws = workspace(t);
  const bytes = fs.readFileSync(ws.source);
  const baseline = setup(t, ws, { options: BOTH });
  const initial = await baseline.read();
  assert.equal(initial.qualityPassed, true);
  assert.equal(records(ws).length, 4);
  const same = setup(t, ws, { options: BOTH });
  await same.read();
  assert.deepEqual(same.mapIds(), []);

  const changedNewlines = bytes.toString('utf8').includes('\r\n') ? '\n' : '\r\n';
  fs.writeFileSync(ws.source, replay.LINES.join(changedNewlines) + changedNewlines);
  const rewritten = setup(t, ws, { options: BOTH });
  const changed = await rewritten.read();
  assert.equal(changed.qualityPassed, true);
  assert.notEqual(changed.evidence.sourceSha256, initial.evidence.sourceSha256);
  assert.deepEqual(rewritten.mapIds(), ['map-1', 'map-2']);
  fs.writeFileSync(ws.source, bytes);

  for (const config of [
    { resolvedRoute: { ...ROUTE, revision: '2' } },
    { providerId: 'independent-provider' },
    { modelRef: replay.MODEL_REF + '-alternate' },
    { maxOutputTokens: 640 },
    { typeHint: 'paper' },
    { options: { contextBudget: 'auto' }, maxOutputTokens: 1024 }
  ]) {
    const current = setup(t, ws, { ...config, options: { ...BOTH, ...config.options } });
    const result = await current.read();
    assert.equal(result.qualityPassed, true);
    assert.ok(current.mapIds().length);
    assert.ok(current.events.every(event => !['resumed', 'cache_hit'].includes(event.state)));
  }
});

test('unresolved revisions skip persistent lookup, and unobserved or different actual routes are never stored', async t => {
  const ws = workspace(t);
  await setup(t, ws, { options: BOTH }).read();
  const count = records(ws).length;
  assert.equal(count, 4);
  // Even a hot store must remain untouched when the model profile is unpinned.
  const unknown = setup(t, ws, { options: BOTH, resolvedRoute: { ...ROUTE, revision: null } });
  assert.equal((await unknown.read()).qualityPassed, true);
  assert.deepEqual(unknown.mapIds(), ['map-1', 'map-2']);
  assert.equal(records(ws).length, count);

  for (const actualRoute of [null, { ...ROUTE, revision: 'different' }]) {
    const cold = workspace(t);
    const f = setup(t, cold, { options: BOTH, actualRoute });
    assert.equal((await f.read()).qualityPassed, true);
    assert.deepEqual(f.mapIds(), ['map-1', 'map-2']);
    assert.equal(records(cold).length, 0);
  }
});

test('malformed and tampered cache files are misses and only affected chunks regenerate', async t => {
  const ws = workspace(t);
  await setup(t, ws, { options: RESUME }).read();
  const files = records(ws);
  assert.equal(files.length, 2);
  function fileFor(chunkId) {
    return files.map(name => path.join(ws.directory, name)).find(file =>
      JSON.parse(JSON.parse(fs.readFileSync(file, 'utf8')).note).chunkId === chunkId);
  }
  const first = fileFor('1'), second = fileFor('2');
  assert.ok(first && second);
  const data = JSON.parse(fs.readFileSync(second, 'utf8'));
  data.note = data.note.replace('map-2', 'map-3');
  fs.writeFileSync(second, JSON.stringify(data));
  const tampered = setup(t, ws, { options: RESUME });
  assert.equal((await tampered.read()).qualityPassed, true);
  assert.deepEqual(tampered.mapIds(), ['map-2']);

  fs.writeFileSync(first, '{"version":');
  const invalid = setup(t, ws, { options: RESUME });
  assert.equal((await invalid.read()).qualityPassed, true);
  assert.deepEqual(invalid.mapIds(), ['map-1']);

  const store = {
    async read() { return { chunkId: '99', range: { startLine: 1, endLine: 1 }, note: 'wrong chunk' }; },
    async write() {}
  };
  const foreign = setup(t, ws, { options: RESUME, store });
  assert.equal((await foreign.read()).qualityPassed, true);
  assert.deepEqual(foreign.mapIds(), ['map-1', 'map-2']);
});

test('unwritable storage leaves usable notes and emits chunk-level write failures', async t => {
  const ws = workspace(t);
  fs.writeFileSync(ws.directory, 'not a directory');
  for (let n = 0; n < 2; n++) {
    const f = setup(t, ws, { options: BOTH });
    assert.equal((await f.read()).qualityPassed, true);
    assert.deepEqual(f.mapIds(), ['map-1', 'map-2']);
    assert.deepEqual(f.events.filter(event => event.state === 'checkpoint_write_failed').map(event => event.chunkId), ['1', '2']);
    assert.deepEqual(f.events.filter(event => event.state === 'cache_write_failed').map(event => event.chunkId), ['1', '2']);
  }
});

test('local notes are scoped to their workspace and kept outside legacy namespaces', async t => {
  const a = workspace(t), b = workspace(t);
  const first = createLocalCheckpointStore({ root: a.root }), second = createLocalCheckpointStore({ root: b.root });
  const signal = new AbortController().signal;
  const key = '../opaque/deepread';
  const filename = createHash('sha256').update(key).digest('hex');
  const chunk = { chunkId: '1', range: { startLine: 1, endLine: 4 }, note: 'new Core chunk' };

  assert.equal(legacy.write(a.root, filename, 'legacy checkpoint', true), true);
  assert.equal(await first.read(key, signal), null);
  await first.write(key, chunk, signal);
  assert.deepEqual(await first.read(key, signal), chunk);
  assert.equal(await second.read(key, signal), null);
  assert.deepEqual(records(a), [filename + '.json']);
  assert.equal(legacy.read(a.root, filename, true), 'legacy checkpoint');
});

test('Windows atomic replacement retries a sharing error and stops retrying after abort', { skip: process.platform !== 'win32' }, async t => {
  const ws = workspace(t);
  const store = createLocalCheckpointStore({ root: ws.root });
  const signal = new AbortController().signal;
  const previous = { chunkId: '1', range: { startLine: 1, endLine: 1 }, note: 'original' };
  const updated = { ...previous, note: 'replacement' };
  await store.write('key', previous, signal);
  const rename = fs.renameSync;
  const controller = new AbortController();
  let tries = 0, abortOnAttempt = false;

  fs.renameSync = (from, to) => {
    if (path.dirname(to) !== ws.directory) return rename(from, to);
    tries++;
    if (abortOnAttempt) controller.abort();
    if (tries === 1 || abortOnAttempt) throw Object.assign(new Error('Fixture file is busy'), { code: 'EPERM' });
    return rename(from, to);
  };
  try {
    await store.write('key', updated, signal);
    assert.equal(tries, 2);
    assert.deepEqual(await store.read('key', signal), updated);
    abortOnAttempt = true;
    await assert.rejects(store.write('key', previous, controller.signal), { name: 'AbortError' });
    assert.equal(tries, 3);
    assert.deepEqual(await store.read('key', signal), updated);
    assert.equal(fs.readdirSync(ws.directory).length, 1);
  } finally {
    fs.renameSync = rename;
  }
});

test('separate local writers publish only complete records to the same key', { timeout: 15000 }, async t => {
  const ws = workspace(t);
  const storagePath = require.resolve('../lib/hosts/local-checkpoints');
  const worker = [
    'const { createLocalCheckpointStore } = require(process.argv[1]);',
    'const store = createLocalCheckpointStore({ root: process.argv[2] });',
    'process.once("message", async sender => {',
    '  const signal = new AbortController().signal;',
    '  const range = { startLine: 1, endLine: 1 };',
    '  try {',
    '    for (const key of ["shared", "writer-" + sender]) {',
    '      await store.write(key, { chunkId: "1", range, note: sender.repeat(128 * 1024) }, signal);',
    '    }',
    '  } catch (error) {',
    '    console.error(error); process.exitCode = 1;',
    '  } finally { process.disconnect(); }',
    '});',
    'process.send("ready");'
  ].join('\n');
  const labels = ['A', 'B', 'C', 'D'];
  const notes = labels.map(label => label.repeat(128 * 1024));
  const store = createLocalCheckpointStore({ root: ws.root });
  const signal = new AbortController().signal;
  const old = { chunkId: '1', range: { startLine: 1, endLine: 1 }, note: 'last complete version' };
  await store.write('shared', old, signal);
  const writers = labels.map(label => {
    const child = spawn(process.execPath, ['-e', worker, storagePath, ws.root], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let errors = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', value => { errors += value; });
    const complete = once(child, 'close').then(([code]) => assert.equal(code, 0, errors));
    const ready = Promise.race([
      once(child, 'message').then(([message]) => assert.equal(message, 'ready')),
      complete.then(() => assert.fail('Writer exited before the readiness signal'))
    ]);
    t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
    return { child, label, ready, complete };
  });
  let finished = false;
  const completed = Promise.all(writers.map(writer => writer.complete)).finally(() => { finished = true; });
  const inspectDuringWrites = async () => {
    await Promise.all(writers.map(writer => writer.ready));
    for (const { child, label } of writers) child.send(label);
    do {
      const record = await store.read('shared', signal);
      assert.ok(record && (record.note === old.note || notes.includes(record.note)));
      await wait(3);
    } while (!finished);
  };
  await Promise.all([completed, inspectDuringWrites()]);

  const shared = await store.read('shared', signal);
  assert.ok(notes.includes(shared?.note));
  for (const [index, label] of labels.entries()) assert.equal((await store.read('writer-' + label, signal))?.note, notes[index]);
  assert.equal(fs.readdirSync(ws.directory).length, labels.length + 1);
});
