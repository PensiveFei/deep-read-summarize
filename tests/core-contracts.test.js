'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');

const contracts = require('../lib/core/contracts');
const replay = require('./fixtures/f03/replay.cjs');
const { scoreCase } = require('../benchmarks/quality/score');

const SOURCE_SHA256 = 'e262ea1f470478134fc6268395ed10802837f490465f452e4c4eed96000a8234';
const NOTE_SHA256 = 'a8307bbbfdb471623bf38dbbc33194723f256ad6da9fd3443b130c08707ba55c';
const RANGES = [{ startLine: 1, endLine: 4 }, { startLine: 5, endLine: 9 }];

test('v1 fixes the common vocabulary and inclusive physical line range', () => {
  assert.equal(contracts.CONTRACT_VERSION, 1);
  assert.deepEqual(contracts.PHASES, ['acquire', 'classify', 'plan', 'map', 'reduce', 'verify', 'repair']);
  assert.deepEqual(contracts.MODEL_PHASES, ['classify', 'map', 'reduce', 'verify', 'repair']);
  assert.deepEqual(contracts.SOURCE_STATUSES, ['complete', 'partial', 'unknown']);
  assert.deepEqual(contracts.CITATION_STATUSES, ['verified', 'mismatch', 'unverified', 'not_applicable']);
  assert.deepEqual(contracts.ERROR_CODES, [
    'unsupported_capability', 'policy_denied', 'source_unavailable', 'source_changed', 'budget_exceeded',
    'invalid_output', 'auth_failed', 'rate_limited', 'timeout', 'unavailable', 'cancelled'
  ]);
  assert.deepEqual(contracts.DELIVERY_REASONS, ['conflict', 'access_denied', 'write_failed', 'cancelled']);
  assert.ok(Object.isFrozen(contracts.PHASES));
  assert.ok(contracts.isLineRange({ startLine: 1, endLine: 1 }));
  for (const range of [null, { startLine: 0, endLine: 1 }, { startLine: 2, endLine: 1 },
    { startLine: 1.5, endLine: 3 }, { startLine: '1', endLine: 3 }, { startLine: 1, endLine: Infinity }]) {
    assert.equal(contracts.isLineRange(range), false);
  }
});

test('host opens the same stable source independently of the selected model', async () => {
  const { host } = replay.makeReplayHost();
  const { control } = replay.makeControl();
  const { request, ports } = await host.open({ modelRef: replay.MODEL_REF }, control);
  const other = await host.open({ modelRef: 'another-model' }, control);
  assert.equal(request.contractVersion, 1);
  assert.deepEqual(other.request, { ...request, modelRef: 'another-model' });
  const snapshot = await ports.source.acquire(request.source, control.signal);
  assert.deepEqual(snapshot, await other.ports.source.acquire(other.request.source, control.signal));
  assert.equal(snapshot.sha256, SOURCE_SHA256);
  assert.equal(snapshot.lineCount, 9);
  const page = await ports.source.readLines(snapshot, { startLine: 1, endLine: 2 }, control.signal);
  assert.deepEqual(page, {
    snapshotId: snapshot.id, sha256: SOURCE_SHA256,
    lines: [{ number: 1, text: replay.QUOTE }, { number: 2, text: '' }], complete: true
  });
  const truncated = await ports.source.readLines(snapshot, { startLine: 9, endLine: 10 }, control.signal);
  assert.equal(truncated.complete, false);
  assert.deepEqual(truncated.lines.map(line => line.number), [9]);
  assert.deepEqual(await ports.source.confirm(snapshot, control.signal), { snapshotIntact: true, inputStable: true });
  assert.deepEqual(await ports.source.confirm({ ...snapshot, sha256: 'changed' }, control.signal),
    { snapshotIntact: false, inputStable: false });
  assert.equal(await ports.authorizeModel({ mode: 'replay' }, request.source, control.signal), 'allowed');
  assert.equal(await ports.authorizeModel({ mode: 'direct', origin: 'https://api.deepseek.com' },
    request.source, control.signal), 'denied');
  assert.equal(await ports.authorizeModel({ mode: 'replay' }, { ...request.source, ref: 'another-source' },
    control.signal), 'denied');
});

test('the model seam declares capabilities and preserves unsupported and cancelled outcomes', async () => {
  const { control } = replay.makeControl();
  /** @type {import('../lib/core/contracts').ModelRequest} */
  const request = {
    callId: 'verify', phase: 'verify', modelRef: replay.MODEL_REF,
    messages: [{ role: 'user', content: replay.QUOTE }], output: { kind: 'structured', schema: { type: 'object' } },
    maxOutputTokens: 128, deadlineAtMs: control.deadlineAtMs
  };
  const noStructured = replay.makeReplayProvider({ structuredOutput: 'none' });
  const profile = await noStructured.provider.describeModel(request.modelRef, control.signal);
  assert.equal(contracts.supportsModelOutput(profile, { kind: 'text' }), true);
  assert.equal(contracts.supportsModelOutput(profile, request.output), false);
  assert.deepEqual(await noStructured.provider.generate(request, control.signal), {
    status: 'failed', error: { code: 'unsupported_capability', message: 'Structured output is unavailable.' },
    route: null, usage: null
  });
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await noStructured.provider.generate(request, controller.signal), {
    status: 'stopped', reason: 'cancelled', route: null, usage: null
  });
  assert.equal(noStructured.calls.length, 0);

  const schema = replay.makeReplayProvider();
  const jsonText = replay.makeReplayProvider({ structuredOutput: 'json_text' });
  const native = await schema.provider.generate(request, control.signal);
  const text = await jsonText.provider.generate(request, control.signal);
  assert.equal(native.status, 'completed');
  assert.equal(text.status, 'completed');
  assert.equal(native.output.kind, 'json');
  assert.equal(text.output.kind, 'text');
  assert.deepEqual(JSON.parse(text.output.text), native.output.value);
  assert.equal(native.usage, null);
});

test('replay pins v1 result, Markdown bytes, trace and the legacy tool response', async () => {
  const run = await replay.runReplay();
  const { result, legacy, events, modelRequests, disposals } = run;
  assert.deepEqual(run, await replay.runReplay());
  assert.equal(JSON.stringify(run), JSON.stringify(await replay.runReplay()));
  assert.equal(run.fixedTime, Date.UTC(2026, 11, 10, 12));
  assert.equal(result.status, 'completed');
  assert.equal(result.contractVersion, 1);
  assert.equal(result.suggestedName, '写清提交信息.md');
  assert.equal(result.sourceStatus, 'complete');
  assert.equal(result.coverageComplete, true);
  assert.deepEqual(result.failedChunks, []);
  assert.equal(result.citationVerification, 'verified');
  assert.deepEqual(result.citations, [{ quote: replay.QUOTE, location: { startLine: 1, endLine: 1 }, status: 'verified' }]);
  assert.equal(result.qualityPassed, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.evidence.sourceSha256, SOURCE_SHA256);
  assert.equal(result.evidence.sourceLineCount, 9);
  assert.deepEqual(result.evidence.ranges, RANGES);
  assert.deepEqual(result.evidence.citationEvidence, [{
    quote: replay.QUOTE, sourceQuote: replay.QUOTE, range: { startLine: 1, endLine: 1 }
  }]);
  assert.equal(createHash('sha256').update(result.note).digest('hex'), NOTE_SHA256);
  assert.equal(legacy.note, result.note);
  assert.deepEqual(Object.keys(legacy).sort(), [
    'chunksCount', 'citationVerification', 'contextBudget', 'coverageComplete', 'failedChunks', 'fastMode',
    'filePath', 'kind', 'lengthMode', 'minWords', 'note', 'ok', 'qualityChecks', 'qualityEvidence',
    'qualityIssues', 'qualityPassed', 'readTimings', 'sourceComplete', 'sourceStatus', 'textSource', 'timings', 'title'
  ]);
  assert.deepEqual({
    ok: legacy.ok, kind: legacy.kind, filePath: legacy.filePath, sourceComplete: legacy.sourceComplete,
    failedChunks: legacy.failedChunks, citationVerification: legacy.citationVerification, qualityPassed: legacy.qualityPassed
  }, {
    ok: true, kind: 'blog', filePath: './output/写清提交信息.md', sourceComplete: true,
    failedChunks: 0, citationVerification: { status: 'verified', checked: 1 }, qualityPassed: true
  });
  assert.deepEqual(legacy.timings, { detect: 0, fetch: 0, read: 0, draft: 0, quality: 0, total: null });
  assert.equal(disposals, 2);
  assert.deepEqual(events.map(({ seq, phase, chunkId }) => [seq, phase, chunkId ?? null]), [
    [1, 'acquire', null], [2, 'map', '1'], [3, 'map', '2'], [4, 'reduce', null], [5, 'verify', null]
  ]);
  assert.ok(events.every(event => event.runId === 'f03-replay' && event.state === 'started'));
  assert.deepEqual(modelRequests.map(({ callId, phase, output }) => [callId, phase, output]), [
    ['map-1', 'map', 'text'], ['map-2', 'map', 'text'], ['reduce', 'reduce', 'text'], ['verify', 'verify', 'structured']
  ]);
  assert.ok(modelRequests.every(call => call.deadlineAtMs === replay.FIXED_TIME + 30000));
  assert.deepEqual(result.evidence.modelCalls, modelRequests.map(({ callId, phase }) => ({
    callId, phase, observation: { route: { provider: 'fixture-replay', model: replay.MODEL_REF, revision: '1' }, usage: null }
  })));
});

test('replay preserves the task 01 correction for a correct quote at the wrong line', async () => {
  const correct = await replay.runReplay();
  const { legacy, result } = await replay.runReplay('wrong_locator');
  assert.equal(result.status, 'completed');
  assert.equal(result.qualityPassed, false);
  assert.deepEqual(result.citations, [{ quote: replay.QUOTE, location: { startLine: 2, endLine: 2 }, status: 'mismatch' }]);
  assert.deepEqual(legacy.citationVerification, { status: 'mismatch', checked: 0, reason: 'note_line_mismatch' });
  assert.deepEqual(legacy.qualityEvidence.citationChecks, correct.legacy.qualityEvidence.citationChecks);
  const caseInfo = { id: 'f03-public-replay', source: replay.LINES, quotes: [{ text: replay.QUOTE, line: 1 }] };
  assert.deepEqual(scoreCase(caseInfo, correct.legacy).citations,
    { total: 1, verified: 1, mismatch: 0, unverified: 0 });
  assert.deepEqual(scoreCase(caseInfo, legacy).citations, { total: 1, verified: 0, mismatch: 1, unverified: 0 });
});

test('replay retains the failed chunk and exposes an acquisition failure separately', async () => {
  const partial = await replay.runReplay('failed_chunk');
  assert.equal(partial.result.status, 'completed');
  assert.equal(partial.result.sourceStatus, 'complete');
  assert.equal(partial.result.coverageComplete, true);
  assert.equal(partial.result.qualityPassed, false);
  assert.deepEqual(partial.result.failedChunks, ['2']);
  assert.deepEqual(partial.result.evidence.ranges, RANGES);
  assert.equal(partial.legacy.failedChunks, 1);
  assert.equal(partial.legacy.qualityChecks.coverage, false);
  assert.equal(partial.legacy.readTimings[1].succeeded, false);
  assert.match(partial.result.note, /失败块：2/);

  const missing = await replay.runReplay('source_unavailable');
  assert.deepEqual(missing.result, {
    status: 'failed', contractVersion: 1, stage: 'acquire',
    error: { code: 'source_unavailable', message: 'Fixed unavailable source.' }
  });
  assert.equal(missing.legacy.ok, false);
  assert.equal(missing.legacy.stage, 'fetch');
  assert.equal(missing.legacy.fatal, false);
  assert.equal(missing.disposals, 1);
  assert.deepEqual(missing.modelRequests, []);
});

test('delivery distinguishes returned, saved, conflict, and cancelled from read quality', async () => {
  const { result } = await replay.runReplay('failed_chunk');
  assert.equal(result.status, 'completed');
  assert.equal(result.qualityPassed, false);
  const { host, saved } = replay.makeReplayHost();
  const { control } = replay.makeControl();
  const destination = 'notes/replay.md';
  assert.deepEqual(await host.deliver(result, { mode: 'return' }, control), { status: 'returned' });
  assert.equal(saved.size, 0);
  assert.deepEqual(await host.deliver(result, { mode: 'save', destination }, control), { status: 'saved', path: destination });
  assert.equal(saved.get(destination), result.note);
  const changed = { ...result, note: '# Changed' };
  assert.deepEqual(await host.deliver(changed, { mode: 'save', destination }, control),
    { status: 'not_saved', reason: 'conflict' });
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await host.deliver(changed, { mode: 'save', destination, replace: true },
    replay.makeControl(controller.signal).control), { status: 'not_saved', reason: 'cancelled' });
  assert.equal(saved.get(destination), result.note);
  assert.deepEqual(await host.deliver(changed, { mode: 'save', destination, replace: true }, control),
    { status: 'saved', path: destination });
  assert.equal(saved.get(destination), changed.note);
});

test('cold replay has identical output with no DSH, API key or network and a different timezone', async () => {
  const expected = await replay.runReplay();
  const script = [
    "const Module = require('node:module');",
    "const blocked = new Set(['net', 'tls', 'http', 'https', 'http2', 'dns', 'dgram', 'undici']);",
    'const load = Module._load;',
    'Module._load = function (id, ...args) {',
    "  if (id.startsWith('@deepseek-ai/') || blocked.has(id.replace(/^node:/, ''))) throw new Error('unexpected dependency ' + id);",
    '  return load.call(this, id, ...args);',
    '};',
    "globalThis.fetch = () => { throw new Error('unexpected network request'); };",
    "if (process.env.DEEPSEEK_API_KEY) throw new Error('unexpected DeepSeek credential');",
    "require('./tests/fixtures/f03/replay.cjs').runReplay().then(result => {",
    '  process.stdout.write(JSON.stringify(result));',
    '}).catch(error => { console.error(error); process.exitCode = 1; });'
  ].join('\n');
  const env = { TZ: 'Pacific/Kiritimati' };
  for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'HOME']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const output = execFileSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'), env, encoding: 'utf8', timeout: 10000
  });
  assert.equal(output, JSON.stringify(expected));
});
