'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const files = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { createLocalSource } = require('../lib/hosts/local-source');
const { MAX_SOURCE_BYTES, readLocalInput } = require('../lib/source-proof');

function fixture(t, overrides = {}) {
  const temp = fs.realpathSync(os.tmpdir());
  const parent = fs.mkdtempSync(path.join(temp, 'deep-read-local-source-'));
  const root = path.join(parent, 'allowed');
  const outside = path.join(parent, 'allowed-other');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  const readLimits = { maxLines: 12, maxBytes: 1024, maxLineChars: 256, ...overrides };
  const scope = createLocalSource({ root, readLimits });
  t.after(() => {
    scope.dispose();
    const resolved = fs.realpathSync(parent);
    assert.equal(path.dirname(resolved), temp);
    assert.match(path.basename(resolved), /^deep-read-local-source-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const input = ref => ({ kind: 'local_text', ref });
  const signal = new AbortController().signal;
  return {
    root, outside, scope, source: scope.source, signal, input,
    put(ref, text) {
      const file = path.join(root, ref);
      fs.writeFileSync(file, text);
      return file;
    },
    acquire: ref => scope.source.acquire(input(ref), signal),
    page: (snapshot, startLine, endLine) => scope.source.readLines(snapshot, { startLine, endLine }, signal),
    confirm: snapshot => scope.source.confirm(snapshot, signal)
  };
}

function texts(page) {
  return page.lines.map(({ number, text }) => [number, text]);
}

test('LF and CRLF use the same physical lines and different original-byte SHA-256 hashes', async t => {
  const f = fixture(t);
  const lf = Buffer.from('第一行\n\n末行 🚲\n');
  const crlf = Buffer.from('第一行\r\n\r\n末行 🚲\r\n');
  const lfPath = f.put('lines.txt', lf);
  const crlfPath = f.put('lines.MD', crlf);
  const [one, two] = await Promise.all([f.acquire('lines.txt'), f.acquire(crlfPath)]);

  for (const { raw, file, snapshot } of [{ raw: lf, file: lfPath, snapshot: one }, { raw: crlf, file: crlfPath, snapshot: two }]) {
    assert.equal(snapshot.sha256, createHash('sha256').update(raw).digest('hex'));
    assert.equal(snapshot.sha256, readLocalInput(file).digest);
    assert.equal(snapshot.status, 'complete');
    assert.equal(snapshot.lineCount, 3);
    const page = await f.page(snapshot, 2, 3);
    assert.equal(page.snapshotId, snapshot.id);
    assert.equal(page.sha256, snapshot.sha256);
    assert.equal(page.complete, true);
    assert.deepEqual(texts(page), [[2, ''], [3, '末行 🚲']]);
    assert.deepEqual(await f.confirm(snapshot), { snapshotIntact: true, inputStable: true });
  }
  assert.notEqual(one.sha256, two.sha256);
  assert.notEqual(one.id, two.id);
});

test('EOF counts physical lines with blank lines, an optional BOM, and no phantom final line', async t => {
  const f = fixture(t);
  for (const [value, lines] of [
    ['最后一行', ['最后一行']], ['只一行\r\n', ['只一行']], ['\n\n', ['', '']],
    ['甲\r乙\r\n丙', ['甲', '乙', '丙']], ['\ufeff甲\n\ufeff乙', ['甲', '\ufeff乙']]
  ]) {
    f.put('eof.markdown', value);
    const snapshot = await f.acquire('eof.markdown');
    assert.equal(snapshot.sha256, createHash('sha256').update(value, 'utf8').digest('hex'));
    assert.equal(snapshot.lineCount, lines.length);
    assert.deepEqual(texts(await f.page(snapshot, 1, lines.length)), lines.map((text, i) => [i + 1, text]));
    const atEnd = await f.page(snapshot, lines.length, lines.length + 1);
    assert.deepEqual(texts(atEnd), [[lines.length, lines[lines.length - 1]]]);
    assert.equal(atEnd.complete, false);
    const pastEnd = await f.page(snapshot, lines.length + 1, lines.length + 1);
    assert.deepEqual(pastEnd.lines, []);
    assert.equal(pastEnd.complete, false);
  }
});

test('line pagination keeps contiguous absolute numbers and marks a page clipped by its line limit', async t => {
  const f = fixture(t, { maxLines: 2 });
  const lines = Array.from({ length: 517 }, (_, i) => i === 255 ? '' : String(i + 1));
  f.put('indexed.txt', lines.join('\r\n'));
  const snapshot = await f.acquire('indexed.txt');
  assert.equal(snapshot.lineCount, 517);
  const first = await f.page(snapshot, 256, 259);
  assert.deepEqual(texts(first), [[256, ''], [257, '257']]);
  assert.equal(first.complete, false);
  const second = await f.page(snapshot, 258, 259);
  assert.deepEqual(texts(second), [[258, '258'], [259, '259']]);
  assert.equal(second.complete, true);
  assert.deepEqual(texts(await f.page(snapshot, 513, 514)), [[513, '513'], [514, '514']]);
  await assert.rejects(f.page(snapshot, 0, 2), RangeError);
  await assert.rejects(f.page(snapshot, 3, 2), RangeError);
});

test('UTF-8 page budget includes separators and returns a prefix of whole lines', async t => {
  const f = fixture(t, { maxBytes: 6 });
  f.put('bytes.txt', '甲\r\nAB\r\n🚲');
  const snapshot = await f.acquire('bytes.txt');
  const first = await f.page(snapshot, 1, 3);
  assert.deepEqual(texts(first), [[1, '甲'], [2, 'AB']]);
  assert.equal(first.complete, false, 'three-byte character, LF, and AB exactly fill the budget');
  const last = await f.page(snapshot, 3, 3);
  assert.deepEqual(texts(last), [[3, '🚲']]);
  assert.equal(last.complete, true);
  f.put('single.txt', '甲乙丙');
  const single = await f.acquire('single.txt');
  assert.deepEqual(await f.page(single, 1, 1), {
    snapshotId: single.id, sha256: single.sha256, lines: [], complete: false
  });
});

test('a long physical line stops the page without truncating or skipping it', async t => {
  const f = fixture(t, { maxBytes: 256 * 1024, maxLineChars: 16 });
  f.put('long.txt', '开头\n' + 'x'.repeat(128 * 1024) + '\n结尾');
  const snapshot = await f.acquire('long.txt');
  assert.equal(snapshot.lineCount, 3);
  const prefix = await f.page(snapshot, 1, 3);
  assert.deepEqual(texts(prefix), [[1, '开头']]);
  assert.equal(prefix.complete, false);
  const blocked = await f.page(snapshot, 2, 3);
  assert.deepEqual(texts(blocked), []);
  assert.equal(blocked.complete, false);
  const suffix = await f.page(snapshot, 3, 3);
  assert.deepEqual(texts(suffix), [[3, '结尾']]);
  assert.equal(suffix.complete, true);
});

test('unsupported refs and invalid, empty, missing, and oversized files fail explicitly', async t => {
  const f = fixture(t);
  f.put('bad.txt', Buffer.from([0xef, 0xbb, 0xbf, 0xc3, 0x28]));
  f.put('empty.txt', '');
  f.put('only-bom.md', '\ufeff');
  const huge = f.put('huge.txt', 'x');
  fs.truncateSync(huge, MAX_SOURCE_BYTES + 1);
  fs.mkdirSync(path.join(f.root, 'directory.md'));
  for (const ref of ['bad.txt', 'empty.txt', 'only-bom.md', 'missing.md', 'huge.txt', 'directory.md']) {
    await assert.rejects(f.acquire(ref), { code: 'source_unavailable' }, ref);
  }
  for (const ref of ['data.json', 'https://example.test/readme.md', 'file:///readme.md']) {
    await assert.rejects(f.acquire(ref), { code: 'unsupported_capability' }, ref);
  }
  await assert.rejects(f.source.acquire({ kind: 'web', ref: 'file.md' }, f.signal),
    { code: 'unsupported_capability' });
});

test('authorization denies traversal, sibling roots, and a link out before opening any file', async t => {
  const f = fixture(t);
  const external = path.join(f.outside, 'secret.md');
  fs.writeFileSync(external, 'different scope');
  fs.symlinkSync(f.outside, path.join(f.root, 'outside-link'), process.platform === 'win32' ? 'junction' : 'dir');
  const open = t.mock.method(files, 'open');
  for (const ref of [external, path.join('..', 'allowed-other', 'secret.md'), path.join('outside-link', 'secret.md')]) {
    await assert.rejects(f.acquire(ref), { code: 'policy_denied' });
  }
  assert.equal(open.mock.callCount(), 0);
});

test('an internal link may be read and a retargeted link cannot reopen an out-of-scope file', async t => {
  const f = fixture(t);
  const dir = path.join(f.root, 'inside');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'input.md'), '内部原文');
  fs.writeFileSync(path.join(f.outside, 'input.md'), '外部原文');
  const link = path.join(f.root, 'link');
  const kind = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(dir, link, kind);
  const snapshot = await f.acquire(path.join('link', 'input.md'));
  fs.unlinkSync(link);
  fs.symlinkSync(f.outside, link, kind);
  const open = t.mock.method(files, 'open');
  assert.deepEqual(await f.confirm(snapshot), { snapshotIntact: true, inputStable: false });
  assert.equal(open.mock.callCount(), 0);
  assert.deepEqual(texts(await f.page(snapshot, 1, 1)), [[1, '内部原文']]);
});

test('same-size edits and deleted paths do not change an acquired snapshot', async t => {
  const f = fixture(t);
  const file = f.put('editable.md', '原文\n第二行\n');
  const snapshot = await f.acquire('editable.md');
  const before = fs.statSync(file);
  f.put('editable.md', '改写\n第二行\n');
  fs.utimesSync(file, before.atime, before.mtime);
  assert.equal(fs.statSync(file).size, before.size);
  assert.deepEqual(await f.confirm(snapshot), { snapshotIntact: true, inputStable: false });
  const saved = await f.page(snapshot, 1, 2);
  assert.deepEqual(texts(saved), [[1, '原文'], [2, '第二行']]);
  assert.equal(saved.sha256, snapshot.sha256);
  saved.lines[0].text = 'tampered page';
  assert.deepEqual(texts(await f.page(snapshot, 1, 2)), [[1, '原文'], [2, '第二行']]);
  const newer = await f.acquire('editable.md');
  assert.notEqual(newer.id, snapshot.id);
  assert.notEqual(newer.sha256, snapshot.sha256);
  assert.deepEqual(await f.confirm(newer), { snapshotIntact: true, inputStable: true });
  fs.unlinkSync(file);
  assert.deepEqual(await f.confirm(newer), { snapshotIntact: true, inputStable: false });
  fs.mkdirSync(file);
  assert.deepEqual(await f.confirm(newer), { snapshotIntact: true, inputStable: false });
});

test('replacement with identical bytes is a different source file', async t => {
  const f = fixture(t);
  const file = f.put('replaced.txt', '相同内容');
  const snapshot = await f.acquire('replaced.txt');
  fs.renameSync(file, path.join(f.root, 'previous.txt'));
  f.put('replaced.txt', '相同内容');
  assert.equal((await f.acquire('replaced.txt')).sha256, snapshot.sha256);
  assert.deepEqual(await f.confirm(snapshot), { snapshotIntact: true, inputStable: false });
});

test('a change during acquisition rejects the snapshot and closes the file handle', async t => {
  const f = fixture(t);
  const file = f.put('changing.md', 'old\n');
  const open = files.open;
  let closed = false;
  t.mock.method(files, 'open', async (...args) => {
    const handle = await open(...args);
    const read = handle.read.bind(handle);
    const close = handle.close.bind(handle);
    handle.read = async (...readArgs) => {
      const result = await read(...readArgs);
      fs.writeFileSync(file, 'new\n');
      fs.utimesSync(file, 1000, 1000);
      return result;
    };
    handle.close = async () => {
      await close();
      closed = true;
    };
    return handle;
  });

  await assert.rejects(f.acquire('changing.md'), { code: 'source_changed' });
  assert.equal(closed, true);
});

test('I/O errors during confirmation leave input stability unknown', async t => {
  const f = fixture(t);
  f.put('unreadable.md', '原文');
  const snapshot = await f.acquire('unreadable.md');
  t.mock.method(files, 'open', async () => {
    throw Object.assign(new Error('cannot open source'), { code: 'EACCES' });
  });
  assert.deepEqual(await f.confirm(snapshot), { snapshotIntact: true, inputStable: null });
});

test('snapshot metadata is checked against its scope and cleared on disposal', async t => {
  const f = fixture(t);
  f.put('owned.md', '内容');
  const snapshot = await f.acquire('owned.md');
  const other = createLocalSource({ root: f.root, readLimits: { maxLines: 1, maxBytes: 20, maxLineChars: 10 } });
  t.after(other.dispose);
  assert.ok(Object.isFrozen(snapshot));
  assert.equal((await f.page({ ...snapshot }, 1, 1)).complete, true);
  const tampered = { ...snapshot, sha256: 'different' };
  await assert.rejects(f.page(tampered, 1, 1), { code: 'source_changed' });
  assert.deepEqual(await f.confirm(tampered), { snapshotIntact: false, inputStable: null });
  await assert.rejects(other.source.readLines(snapshot, { startLine: 1, endLine: 1 }, f.signal), { code: 'source_changed' });
  f.scope.dispose();
  assert.deepEqual(await f.confirm(snapshot), { snapshotIntact: false, inputStable: null });
  await assert.rejects(f.page(snapshot, 1, 1), { code: 'source_unavailable' });
  await assert.rejects(f.acquire('owned.md'), { code: 'source_unavailable' });
});

test('cancellation prevents returning source bytes or stale confirmations', async t => {
  const f = fixture(t);
  f.put('cancel.md', '原文');
  const snapshot = await f.acquire('cancel.md');
  const controller = new AbortController();
  controller.abort();
  const signal = controller.signal;
  const open = t.mock.method(files, 'open');
  await assert.rejects(f.source.acquire(f.input('cancel.md'), signal), { code: 'cancelled' });
  await assert.rejects(f.source.readLines(snapshot, { startLine: 1, endLine: 1 }, signal), { code: 'cancelled' });
  await assert.rejects(f.source.confirm(snapshot, signal), { code: 'cancelled' });
  assert.equal(open.mock.callCount(), 0);
});
