// tests/e2e-dsh.test.js — 端到端脚本里「不需要宿主」的那部分
//
// 用与固定 DSH 宿主相同的事件格式，检查调用、完整返回值与落盘文件的对应关系。
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { read } = require('../lib/core/read');
const { hashSourceBytes } = require('../lib/source-proof');
const replay = require('./fixtures/f03/replay.cjs');
const { attestInstall, fixtureProof, packageTreeSha256, readiness, smokeFailure, verifyCliRun, verifyDshRun, verifyReading } =
  require('../benchmarks/evaluation/live-smoke.cjs');

const { PATCH, TASK, SOURCE, newestNote, verifySavedNote, plan } = require('../scripts/e2e-dsh');

// 素材路径曾经是「共用金丝雀的」：金丝雀把 source.md 移进 cases/ 之后，E2E 直接崩在
// copyFileSync 的 ENOENT 上，而且是在装完 dsh、装完插件之后才崩。素材各自持有 + 这条断言
// 就是为了让这类耦合在本地就红，而不是在 CI 里白跑一轮。
test('the E2E fixture exists, lives under fixtures/e2e, and can fill a 300-word note', () => {
  assert.ok(fs.existsSync(SOURCE), 'missing fixture: ' + SOURCE);
  assert.ok(SOURCE.replace(/\\/g, '/').includes('tests/fixtures/e2e/'), 'fixture must not be shared with the canary: ' + SOURCE);
  const text = fs.readFileSync(SOURCE, 'utf8');
  assert.ok(text.length >= 200, 'fixture too short for MIN_WORDS=300: ' + text.length);
});

test('isolated profile keeps the official provider and a readable full session log', () => {
  assert.ok(PATCH.includes('  provider: deepseek-official'), PATCH);
  assert.ok(PATCH.includes('    model: ' + (process.env.E2E_MODEL || 'deepseek-v4-pro')), PATCH);
  assert.ok(PATCH.includes("    root: !!js dshHomePath('sessions')"), PATCH);
  assert.ok(PATCH.includes('    compression: none'), PATCH);
});

test('the task names the plugin tool and asks to save its note into ./output', () => {
  assert.ok(TASK.includes('./input.md'));
  assert.ok(TASK.includes('./output'));
  assert.ok(TASK.includes('deep_read_summarize'));
});

const sessionId = 'session-e2e';
const call = { type: 'tool_call', tool: 'deep_read_summarize', callId: 'call-1' };
// headless marks long tool results as truncated even when the invocation succeeded.
const result = { type: 'tool_result', callId: call.callId, status: 'completed', result: '{"ok":tr', truncated: true };
const note = '> 待核验\n\n' + '原文'.repeat(3000) + '\n结论 A';

function stream(events, reason = 'completed') {
  return [{ type: 'session', sessionId }, ...events, { type: 'final', sessionId, reason: { kind: reason } }]
    .map(event => JSON.stringify(event)).join('\n') + '\n';
}

function journal(t, value = { ok: true, qualityPassed: false, note }, callId = call.callId, id = sessionId) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-session-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '--project--', id);
  fs.mkdirSync(dir, { recursive: true });
  const message = { toolCallId: callId, role: 'tool', content: [{ type: 'text', text: JSON.stringify(value) }] };
  const rows = [{ type: 'session', id }, { type: 'tool/result', surfaceOp: 'append', data: { message } }];
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  return root;
}

test('a saved note matches the complete result, including a quality warning and the tail beyond stdout', t => {
  const root = journal(t);
  const stdout = stream([call, result]);
  assert.equal(verifySavedNote(stdout, root, note.replace(/\n/g, '\r\n') + '\r\n'), call.callId);
  for (const changed of [note.replace('结论 A', '结论 B'), note.replace('> 待核验\n\n', ''), note + ' ']) {
    assert.throws(() => verifySavedNote(stdout, root, changed), /正文与工具返回的 note 不一致/);
  }
});

test('a handwritten note, a different tool, an unrelated result, or a failed call cannot pass', t => {
  const root = journal(t);
  for (const events of [[], [{ type: 'text', text: JSON.stringify(call) }],
    [{ ...call, tool: 'write' }, result], [call], [result, call], [call, { ...result, callId: 'other' }],
    [call, { ...result, status: 'error' }]]) {
    assert.throws(() => verifySavedNote(stream(events), root, note), /没有成功调用/);
  }
  assert.throws(() => verifySavedNote(stream([call, result], 'cancelled'), root, note), /已完成的 DSH 主会话/);
});

test('only a matching successful plugin result from the primary session counts', t => {
  const stdout = stream([call, result]);
  for (const value of [{ ok: false, note }, { ok: true, note: '' }]) {
    assert.throws(() => verifySavedNote(stdout, journal(t, value), note), /完整成功结果/);
  }
  assert.throws(() => verifySavedNote(stdout, journal(t, undefined, 'other'), note), /完整成功结果/);
  assert.throws(() => verifySavedNote(stdout, journal(t, undefined, call.callId, 'session-child'), note), /主会话完整日志/);
});

test('newestNote ignores non-markdown files and picks the latest note', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-note-'));
  try {
    fs.writeFileSync(path.join(dir, 'old.md'), '# old');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a note');
    fs.writeFileSync(path.join(dir, 'new.md'), '# new');
    const past = Date.now() / 1000 - 100;
    fs.utimesSync(path.join(dir, 'old.md'), past, past);
    assert.equal(path.basename(newestNote(dir)), 'new.md');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the work tree is created outside the repository', () => {
  const paths = plan();
  assert.ok(paths.work.startsWith(os.tmpdir()), paths.work);
  assert.ok(!paths.work.startsWith(process.cwd()), paths.work);
  assert.ok(paths.home.endsWith('dsh-home'));
});

test('DSH local and global npm Windows shims resolve to the Node entry', t => {
  const { dshInvocation } = require('../scripts/e2e-dsh');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-shim-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const modules = path.join(root, 'node_modules');
  const entry = path.join(modules, '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  const globalShim = path.join(root, 'dsh.cmd');
  assert.equal(dshInvocation(globalShim), null);
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.writeFileSync(entry, '');
  for (const shim of [globalShim, path.join(modules, '.bin', 'dsh.cmd')]) {
    assert.deepEqual(dshInvocation(shim), { command: process.execPath, prefix: [entry] });
  }
});

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'drs-live-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function coreResult() {
  const { host } = replay.makeReplayHost();
  const { provider } = replay.makeReplayProvider();
  const { control } = replay.makeControl();
  const { request, ports } = await host.open({ modelRef: replay.MODEL_REF }, control);
  const result = await read({ ...request, typeHint: 'auto', options: { ...request.options, lengthMode: 'concise' } },
    ports, provider, control);
  assert.equal(result.status, 'completed');
  assert.equal(result.qualityPassed, true, result.issues.join('\n'));
  return result;
}

function dshEvidence(t, result, { omit, diskNote = result.note, toolArgs, requestedModel = 'parent-model' } = {}) {
  const work = tempDir(t);
  const sessions = path.join(work, 'sessions');
  const journalDir = path.join(sessions, 'project', sessionId);
  const filePath = './output/note.md';
  const file = path.join(work, filePath);
  fs.mkdirSync(journalDir, { recursive: true });
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, diskNote);
  const value = {
    ok: true, contractVersion: result.contractVersion, qualityPassed: result.qualityPassed,
    coverageComplete: result.coverageComplete, sourceStatus: result.sourceStatus, filePath, note: result.note,
    delivery: { status: 'returned' }, citationVerification: { status: result.citationVerification },
    modelProvider: { id: 'dsh-managed', target: { mode: 'delegated' }, requestedModel,
      requestedRoute: { provider: 'deepseek-official', model: requestedModel } },
    qualityEvidence: {
      sourceSha256: result.evidence.sourceSha256, totalLines: result.evidence.sourceLineCount, failedChunkIds: [],
      citations: result.citations, modelCalls: result.evidence.modelCalls.map(item => ({
        ...item, observation: { route: null, usage: null }
      })),
      citationChecks: result.evidence.citationEvidence.map(({ quote, sourceQuote, range }) =>
        ({ quote, sourceQuote, ...range, verified: true }))
    }
  };
  const rows = [{ type: 'session', id: sessionId }];
  const events = [{ type: 'session', sessionId, cwd: work }];
  function success(name, args, text, meta) {
    if (omit === name) return;
    const callId = 'call-' + name;
    const message = { toolCallId: callId, isError: false, content: [{ type: 'text', text }] };
    events.push({ type: 'tool_call', callId, tool: name }, { type: 'tool_result', callId, status: 'completed' });
    rows.push({ type: 'tool/call', data: { name, callId, arguments: JSON.stringify(args) } },
      { type: 'tool/result', surfaceOp: 'append', data: { message, meta } });
  }
  success('deep_read_summarize', toolArgs ?? { input: './input.md', type: 'auto', options: { lengthMode: 'concise', minWords: 1 } },
    JSON.stringify(value));
  success('write', { file_path: filePath, content: result.note }, 'created', { operation: 'create', path: file });
  const readLines = diskNote.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  success('read', { file_path: filePath }, 'read', { path: file, offset: 1, totalLines: readLines.length,
    lines: readLines.map((text, index) => ({ number: index + 1, text })) });
  events.push({ type: 'final', sessionId, reason: { kind: 'completed' } });
  const jsonl = records => records.map(event => JSON.stringify(event)).join('\n') + '\n';
  fs.writeFileSync(path.join(journalDir, 'session.v4.jsonl'), jsonl(rows));
  return { stdout: jsonl(events), sessions, work, source: fixtureProof(fs.readFileSync(SOURCE)),
    provider: 'dsh-managed', model: 'parent-model', parentModel: 'parent-model' };
}

test('Desktop checks the entire compressed journal including any frames after a valid delivery', async t => {
  const zlib = require('node:zlib');
  const { verifyDesktop } = require('../benchmarks/evaluation/desktop.cjs');
  const { work, sessions } = dshEvidence(t, await coreResult());
  fs.copyFileSync(SOURCE, path.join(work, 'input.md'));
  const file = path.join(sessions, 'project', sessionId, 'session.v4.jsonl');
  const raw = fs.readFileSync(file);
  const packed = file + '.zstd';
  const verify = () => verifyDesktop(work, packed);
  fs.writeFileSync(packed, 'corrupt');
  if (!zlib.zstdDecompressSync) {
    assert.throws(verify, /zstd_unavailable/);
    return;
  }
  assert.throws(verify, /invalid_zstd_journal/);
  const first = raw.indexOf(10) + 1;
  const split = raw.findIndex(byte => byte >= 128) + 1;
  assert.ok(split > first);
  const frames = [raw.subarray(0, first), raw.subarray(first, split), raw.subarray(split)]
    .map(bytes => zlib.zstdCompressSync(bytes));
  const complete = Buffer.concat(frames);
  fs.writeFileSync(packed, complete);
  const proof = verify();
  assert.equal(proof.journalSha256, hashSourceBytes(raw));
  assert.equal(proof.storedJournalSha256, hashSourceBytes(complete));
  assert.equal(proof.guiAuthorization, 'pending');
  const duplicate = zlib.zstdCompressSync(raw.subarray(first, raw.indexOf(10, first) + 1));
  fs.appendFileSync(packed, duplicate);
  assert.throws(verify, /missing_or_duplicate_deep_read/);
  const tail = zlib.zstdCompressSync('{}\n');
  for (let i = 1; i < tail.length; i++) {
    fs.writeFileSync(packed, Buffer.concat([complete, tail.subarray(0, i)]));
    assert.throws(verify, /invalid_zstd_journal/);
  }
});

test('Desktop journal verifies delivery only, without inferring GUI consent or printing private content', async t => {
  const { verifyDesktop } = require('../benchmarks/evaluation/desktop.cjs');
  const result = await coreResult();
  const { work, sessions } = dshEvidence(t, result);
  const file = path.join(sessions, 'project', sessionId, 'session.v4.jsonl');
  const input = path.join(work, 'input.md');
  fs.copyFileSync(SOURCE, input);
  const proof = verifyDesktop(work, file);
  assert.equal(proof.deliveryVerified, true);
  assert.equal(proof.requestedProvider, 'deepseek-official');
  assert.throws(() => verifyDesktop(work, file, 'deepseek-account'), /wrong_route/);
  assert.throws(() => verifyDesktop(work, file, 'unknown'), /invalid_expected_provider/);
  assert.equal(proof.guiAuthorization, 'pending');
  assert.equal(proof.hostVersion, 'pending');
  assert.equal(proof.installedPackage, 'pending');
  assert.equal(proof.noteSha256, hashSourceBytes(Buffer.from(result.note)));
  assert.ok(!JSON.stringify(proof).includes(sessionId));
  assert.ok(!JSON.stringify(proof).includes(work));
  const original = fs.readFileSync(file, 'utf8').trim().split('\n').map(s => JSON.parse(s));
  const mutate = change => {
    const rows = structuredClone(original);
    change(rows);
    fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  };
  mutate(rows => rows[6].data.meta.lines.pop());
  assert.throws(() => verifyDesktop(work, file), /incomplete_readback/);
  mutate(rows => { rows[4].data.message.isError = true; });
  assert.throws(() => verifyDesktop(work, file), /failed_or_missing_write/);
  mutate(rows => rows.push(rows[2]));
  assert.throws(() => verifyDesktop(work, file), /failed_or_missing_deep_read/);
  mutate(rows => rows.splice(1, 0, ...rows.splice(5, 2)));
  assert.throws(() => verifyDesktop(work, file), /out_of_order/);
  mutate(rows => { rows[0].id = 'session-other'; });
  assert.throws(() => verifyDesktop(work, file), /wrong_session/);
  mutate(rows => { rows[3].data.callId = rows[1].data.callId; });
  assert.throws(() => verifyDesktop(work, file), /bad_call_id/);
  mutate(rows => { rows[2].data.message.content[0].text = rows[2].data.message.content[0].text.replace('dsh-managed', 'deepseek'); });
  assert.throws(() => verifyDesktop(work, file), /wrong_route/);
  mutate(rows => {
    const entry = rows[2].data.message.content[0];
    const value = JSON.parse(entry.text);
    value.modelProvider.requestedRoute.provider = 'deepseek-account';
    entry.text = JSON.stringify(value);
  });
  assert.throws(() => verifyDesktop(work, file), /wrong_route/);
  const account = verifyDesktop(work, file, 'deepseek-account');
  assert.equal(account.requestedProvider, 'deepseek-account');
  assert.equal(account.guiAuthorization, 'pending');
  mutate(() => {});
  fs.appendFileSync(input, 'extra');
  assert.throws(() => verifyDesktop(work, file), /wrong_fixture/);
  fs.copyFileSync(SOURCE, input);
  fs.appendFileSync(path.join(work, 'output', 'note.md'), 'extra');
  assert.throws(() => verifyDesktop(work, file), /wrong_delivery/);
});

test('v1 DSH binds the Core note to a completed parent tool, write and read in the same session', async t => {
  const result = await coreResult();
  const input = dshEvidence(t, result, { diskNote: result.note.replace(/\n/g, '\r\n') + '\r\n' });
  const { proof } = verifyDshRun(input);
  assert.equal(proof.contractVersion, 1);
  assert.equal(proof.qualityPassed, true);
  assert.deepEqual(proof.citations.map(citation => citation.location), [{ startLine: 1, endLine: 1 }]);
  assert.equal(proof.invocation.callId, 'call-deep_read_summarize');
  assert.equal(proof.delivery.writeCallId, 'call-write');
  assert.equal(proof.delivery.readCallId, 'call-read');
  assert.ok(proof.modelCalls.every(call => call.route === null && call.usage === null));
});

test('missing DSH files distinguish an absent call, failed tool or missing write without disclosing raw events', async t => {
  const result = await coreResult();
  const input = dshEvidence(t, result);
  fs.unlinkSync(path.join(input.work, 'output', 'note.md'));
  const events = input.stdout.trim().split('\n').map(line => JSON.parse(line));
  function reason(stream, expected) {
    const stdout = stream.map(event => JSON.stringify({ ...event, private: 'never print me' })).join('\n');
    assert.throws(() => verifyDshRun({ ...input, stdout }), err => expected.test(err.message) && !err.message.includes('never print me'));
  }
  reason(events.slice(0, 1), /No parent deep_read_summarize call/);
  reason(events.slice(0, 2), /Incomplete parent deep_read_summarize call/);
  reason(events.slice(0, 3), /No parent write call/);
  reason(events.slice(0, 4), /Incomplete parent write call/);
  reason(events, /Parent write completed without/);
});

test('v1 DSH rejects a missing tool call, a handwritten or altered note, and the wrong profile route', async t => {
  const result = await coreResult();
  assert.throws(() => verifyDshRun(dshEvidence(t, result, { omit: 'deep_read_summarize' })), /没有成功调用/);
  assert.throws(() => verifyDshRun(dshEvidence(t, result, { omit: 'write' })), /parent-session write/);
  assert.throws(() => verifyDshRun(dshEvidence(t, result, { omit: 'read' })), /parent-session read/);
  assert.throws(() => verifyDshRun(dshEvidence(t, result, { diskNote: result.note + '\nwrong' })), /正文与工具返回/);
  assert.throws(() => verifyDshRun(dshEvidence(t, result, { requestedModel: 'unexpected' })), /wrong precision-reading/);
  assert.throws(() => verifyDshRun(dshEvidence(t, result, {
    toolArgs: { input: './other.md', type: 'auto', options: { lengthMode: 'concise', minWords: 1 } }
  })), /parent-session deep_read_summarize/);
});

test('public smoke diagnostics distinguish parent receipts without exporting rejected notes or session data', async t => {
  const result = await coreResult();
  const secret = 'private local text';
  function rejected(input, expected) {
    assert.throws(() => verifyDshRun(input), err => {
      assert.equal(smokeFailure(err), 'DSH parent delivery failed (' + expected + ').');
      return true;
    });
  }
  rejected(dshEvidence(t, result, { diskNote: result.note + secret }), 'saved_note_mismatch');
  rejected(dshEvidence(t, result, { omit: 'deep_read_summarize' }), 'missing_tool_call');
  const input = dshEvidence(t, result);
  rejected({ ...input, stdout: stream([], 'cancelled') }, 'incomplete_session');
  rejected({ ...input, stdout: secret }, 'unreadable_session');
  const log = path.join(input.sessions, 'project', sessionId, 'session.v4.jsonl');
  const rows = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  function change(cb) {
    const copy = structuredClone(rows);
    cb(copy);
    fs.writeFileSync(log, copy.map(row => JSON.stringify(row)).join('\n'));
  }
  change(r => { r[0].id = secret; });
  rejected(input, 'journal_session_mismatch');
  change(r => { r[2].data.message.content[0].text = JSON.stringify({ ok: false, error: secret }); });
  rejected(input, 'missing_tool_result');
  change(r => { r[3].data.arguments = secret; });
  rejected(input, 'unreadable_tool_arguments');
  fs.unlinkSync(log);
  rejected(input, 'missing_or_duplicate_journal');
  const unknown = Object.assign(new Error(secret), { code: 'saved_note_mismatch' });
  assert.equal(smokeFailure(unknown), 'Runtime or delivery proof was invalid.');
});

test('v1 verification rejects old responses, false quality, and shifted physical lines even if reported verified', async () => {
  const result = await coreResult();
  const source = fixtureProof(fs.readFileSync(SOURCE));
  assert.throws(() => verifyReading({ ...result, contractVersion: undefined }, source, 'dsh-managed'), /Core v1/);
  assert.throws(() => verifyReading({ ...result, contractVersion: 2 }, source, 'dsh-managed'), /Core v1/);
  assert.throws(() => verifyReading({ ...result, qualityPassed: false }, source, 'dsh-managed'), /quality or source/);
  const range = { startLine: 2, endLine: 2 };
  const wrong = {
    ...result, note: result.note.replace('原文第 1 行', '原文第 2 行'),
    citations: result.citations.map(item => ({ ...item, location: range })),
    evidence: { ...result.evidence, citationEvidence: result.evidence.citationEvidence.map(item => ({ ...item, range })) }
  };
  assert.throws(() => verifyReading(wrong, source, 'dsh-managed'), /physical source lines/);
  const alternate = '另一条被低估的原则是';
  const location = { startLine: 7, endLine: 7 };
  const correctButNotRequired = {
    ...result, note: result.note.replace('“' + replay.QUOTE + '”（原文第 1 行）', '“' + alternate + '”（原文第 7 行）'),
    citations: [{ quote: alternate, location, status: 'verified' }],
    evidence: { ...result.evidence, citationEvidence: [{ quote: alternate, sourceQuote: alternate, range: location }] }
  };
  assert.throws(() => verifyReading(correctButNotRequired, source, 'dsh-managed'), /missing the expected public-fixture/);
});

test('v1 smoke reports failed quality checks without publishing untrusted details or changing the verdict', async () => {
  const result = await coreResult();
  const source = fixtureProof(fs.readFileSync(SOURCE));
  const secret = 'private-child-detail';
  function rejected(change, categories) {
    assert.throws(() => verifyReading({ ...result, ...change }, source, 'deepseek'), error =>
      error.message === 'Core quality or source coverage did not pass (' + categories + ').');
  }
  rejected({ sourceStatus: secret }, 'source');
  rejected({ coverageComplete: false, failedChunks: [secret] }, 'coverage, failed_chunks');
  rejected({ failedChunks: null }, 'missing_chunk_receipt');
  rejected({ qualityPassed: false, issues: [secret], citationVerification: secret }, 'quality, citations');
  rejected({ qualityPassed: false, citationVerification: 'mismatch', note: secret,
    issues: ['分块 1 的核验摘录与原文不符（' + secret + '）。', null] },
  'quality, structure, citation_mismatch, excerpt');
  rejected({ qualityPassed: false, issues: ['原文核验失败（verify / ' + secret + '）。'] }, 'quality, review');
  rejected({ qualityPassed: false, issues: ['frontmatter 字段缺失或不符合本次模板：' + secret] }, 'quality, metadata');
  rejected({ qualityPassed: false, issues: { message: secret } }, 'quality');
  rejected({ qualityPassed: null, note: null, citationVerification: 'unverified' },
    'quality, structure, citation_unverified');
  rejected({ qualityPassed: false, citationVerification: 'unverified', citationReason: 'missing_evidence',
    issues: ['关键引用缺少对应的原文核验记录：' + secret, '笔记中的引文缺少可核验的原文行号。'] },
    'quality, citation_unverified, missing_evidence, missing_locator');
  rejected({ qualityPassed: false, citationVerification: 'unverified', citationReason: secret, issues: [secret] },
    'quality, citation_unverified');
});

test('v1 CLI requires a successful save receipt, direct model evidence and valid Core result JSON', async t => {
  const result = await coreResult();
  const file = path.join(tempDir(t), 'result.json');
  const run = { status: 0, stdout: '', stderr: '[deepread] Saved ' + JSON.stringify(file) + '.\n' };
  const args = { run, file, source: fixtureProof(fs.readFileSync(SOURCE)), model: 'direct-model', args: [] };
  fs.writeFileSync(file, JSON.stringify(result));
  assert.throws(() => verifyCliRun(args), /direct DeepSeek route/);
  const route = { provider: 'deepseek', model: 'observed-model', revision: null };
  const usage = { inputTokens: 20, outputTokens: 10 };
  result.evidence.modelCalls = result.evidence.modelCalls.map(item => ({ ...item, observation: { route, usage } }));
  fs.writeFileSync(file, JSON.stringify(result));
  const { proof, note: savedNote, savedJson } = verifyCliRun(args);
  assert.equal(savedNote, result.note);
  assert.equal(proof.delivery.status, 'saved');
  assert.equal(proof.delivery.sha256, hashSourceBytes(Buffer.from(savedJson)));
  assert.deepEqual(proof.modelCalls[0].route, route);
  assert.deepEqual(proof.modelCalls[0].usage, usage);
  assert.throws(() => verifyCliRun({ ...args, run: { ...run, stderr: '' } }), /did not confirm saving/);
});

test('CLI failure diagnostics distinguish process, reading and delivery errors without publishing stderr', t => {
  const file = path.join(tempDir(t), 'private-name.json');
  const secret = 'private-child-detail';
  const run = { status: 1, stdout: '', stderr: secret };
  const fails = (overrides, expected) => {
    assert.throws(() => verifyCliRun({ run: { ...run, ...overrides }, file }), error => {
      assert.match(error.message, expected);
      assert.ok(!error.message.includes(secret) && !error.message.includes(file));
      return true;
    });
  };
  fails({ error: { code: 'ETIMEDOUT', message: secret } }, /timed out/);
  fails({ status: 2 }, /arguments/);
  fails({ stderr: secret + '\r\n[deepread] classify auth_failed. ' + secret + '\r\n' }, /classify \(auth_failed\)/);
  const denied = '[deepread] classify policy_denied. ';
  const balance = 'The DeepSeek account has insufficient balance.';
  fails({ stderr: secret + '\n' + denied + balance + '\n' }, /classify \(policy_denied, provider request denied\)\.$/);
  fails({ stderr: denied + 'A redirect from the fixed DeepSeek endpoint was refused.' }, /policy_denied, redirect refused/);
  fails({ stderr: denied + 'The host has not authorized this source for DeepSeek.' }, /policy_denied, source not authorized/);
  fails({ stderr: denied + 'The host did not authorize model access to the source.' }, /policy_denied, source not authorized/);
  fails({ stderr: denied + 'The model declined the request.' }, /policy_denied, model declined/);
  fails({ stderr: denied + balance + secret }, /classify \(policy_denied\)\.$/);
  fails({ stderr: denied + secret + balance }, /classify \(policy_denied\)\.$/);
  fails({ stderr: '[deepread] secretstage auth_failed. ' + secret }, /exited unsuccessfully/);
  fails({ stderr: '[deepread] map secretcode. ' + secret }, /exited unsuccessfully/);
  fails({ stderr: '[deepread] Access to the output was denied.\n' }, /access the output/);
  const saved = { status: 0, stderr: '[deepread] Saved ' + JSON.stringify(file) + '.\n' };
  fails({ ...saved, stdout: secret }, /stdout/);
  fails(saved, /no matching result/);
  fs.writeFileSync(file, secret);
  fails(saved, /not valid JSON/);
});

test('the same version installed with different bytes cannot satisfy the candidate package proof', t => {
  const root = tempDir(t);
  const installed = path.join(root, 'node_modules', 'deep-read-summarize');
  fs.mkdirSync(installed, { recursive: true });
  const tarball = path.join(root, 'candidate.tgz');
  fs.writeFileSync(tarball, 'packed bytes');
  fs.writeFileSync(path.join(installed, 'package.json'), '{"name":"deep-read-summarize","version":"0.8.1"}');
  const entry = path.join(installed, 'index.js');
  fs.writeFileSync(entry, 'candidate code');
  const candidate = { tarball, sha256: hashSourceBytes(fs.readFileSync(tarball)), packageTreeSha256: packageTreeSha256(installed) };
  assert.equal(attestInstall(candidate, root), fs.realpathSync.native(installed));
  fs.writeFileSync(entry, 'different code');
  assert.throws(() => attestInstall(candidate, root), /differs from the candidate/);
  fs.writeFileSync(tarball, 'changed packed bytes');
  assert.throws(() => attestInstall(candidate, root), /tarball changed/);
});

test('unapproved or uncredentialed v1 smoke cases stay pending independently', () => {
  assert.deepEqual(readiness({ live: false, key: undefined, needsDsh: true }), [
    'authorization_required', 'missing_deepseek_api_key'
  ]);
  assert.deepEqual(readiness({ live: true, key: undefined, needsDsh: false }), ['missing_deepseek_api_key']);
  assert.deepEqual(readiness({ live: true, key: true, needsDsh: true }), ['pinned_dsh_unavailable']);
  assert.deepEqual(readiness({ live: true, key: true, needsDsh: false }), []);
});
