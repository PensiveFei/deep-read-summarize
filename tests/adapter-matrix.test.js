'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { compare, compareContracts, evaluateMatrix, runSuite } = require('../benchmarks/evaluation/run');
const { DEEPSEEK_DEFAULT_MODEL } = require('../lib/providers/deepseek');
const { LINES, MODEL_REF } = require('./fixtures/f03/replay.cjs');

let running;
function getMatrix() {
  return running ??= evaluateMatrix();
}
function find(suite, id) {
  const row = suite.cases.find(item => item.caseId === id);
  assert.ok(row, 'expected case ' + id);
  return row;
}

test('one replay Provider reaches the real CLI and registered DSH tool with the same Core contract', async () => {
  const report = await getMatrix();
  const { cli, dsh } = report.suites;
  assert.equal(report.passed, true, JSON.stringify({
    failures: Object.values(report.suites).flatMap(suite => suite.cases.filter(row => row.state !== 'passed')
      .map(({ caseId, reason }) => ({ caseId, reason }))), hostAxis: report.hostAxis, providerAxis: report.providerAxis,
    expectedDifferences: report.expectedDifferences
  }));
  assert.deepEqual(cli.manifest.provider, { id: 'fixture-replay', requestedModel: MODEL_REF });
  assert.deepEqual(dsh.manifest.provider, cli.manifest.provider);
  assert.equal(cli.manifest.corpusSha256, dsh.manifest.corpusSha256);
  assert.equal(cli.manifest.coreSha256, dsh.manifest.coreSha256);
  assert.match(cli.manifest.coreSha256, /^[0-9a-f]{64}$/);
  assert.equal(report.sameCore, true);

  const cliRead = find(cli, 'success'), dshRead = find(dsh, 'success');
  assert.deepEqual(cliRead.contract, dshRead.contract);
  assert.deepEqual(cliRead.providerCalls, { replay: 6, managed: 0, direct: 0, credentials: 0 });
  assert.deepEqual(dshRead.providerCalls, cliRead.providerCalls);
  assert.deepEqual(cliRead.delivery, { status: 'saved', matchesNote: true });
  assert.equal(cliRead.entryDelivery, 'saved');
  assert.equal(dshRead.entryDelivery, 'returned');
  assert.equal(cliRead.result.note, dshRead.result.note);
  assert.equal(cliRead.result.qualityPassed, true);
  assert.deepEqual(cliRead.result.citations, [{ quote: LINES[0], location: { startLine: 1, endLine: 1 }, status: 'verified' }]);
  assert.deepEqual(cliRead.contract.requests.find(request => request.phase === 'reduce').reduceOrder,
    [{ chunks: '1', startLine: 1, endLine: 6 }, { chunks: '2', startLine: 7, endLine: 9 }]);
  assert.deepEqual(cliRead.result.evidence.modelCalls.map(call => call.phase), ['classify', 'map', 'map', 'reduce', 'verify', 'verify']);
});

test('the same DSH host adapter swaps between real managed and DeepSeek Provider bindings', async () => {
  const { suites: { managed, direct }, providerAxis } = await getMatrix();
  assert.equal(providerAxis.equal, true);
  const a = find(managed, 'success'), b = find(direct, 'success');
  assert.deepEqual(a.contract, b.contract);
  assert.deepEqual(a.providerCalls, { replay: 0, managed: 5, direct: 0, credentials: 0 });
  assert.deepEqual(b.providerCalls, { replay: 0, managed: 0, direct: 5, credentials: 5 });
  assert.deepEqual(a.actualRoute, { provider: 'fixture-dsh', model: MODEL_REF, revision: '1' });
  assert.deepEqual(b.actualRoute, { provider: 'deepseek', model: DEEPSEEK_DEFAULT_MODEL, revision: null });
  assert.deepEqual(a.usage, { inputTokens: 175, outputTokens: 75 });
  assert.deepEqual(b.usage, a.usage);
  assert.deepEqual(a.contract.requests.filter(call => call.output === 'structured').map(call => call.phase), ['classify', 'verify']);
  for (const suite of [managed, direct]) {
    const bad = find(suite, 'invalid_classification');
    assert.equal(bad.result.stage, 'classify');
    assert.equal(bad.result.error.code, 'invalid_output');
    assert.equal(bad.contract.requests.length, 1);
    assert.equal(bad.delivery, null);
  }
});

test('fixture faults preserve evidence failures and produce the expected differences between adapters', async () => {
  const { suites: { cli, dsh, managed, direct }, expectedDifferences } = await getMatrix();
  assert.deepEqual(expectedDifferences, { capacity: true, truncation: true, conflict: true });
  for (const suite of [cli, dsh]) {
    const correct = find(suite, 'success'), crlf = find(suite, 'crlf'), wrong = find(suite, 'wrong_locator');
    assert.notEqual(crlf.result.evidence.sourceSha256, correct.result.evidence.sourceSha256);
    assert.deepEqual(crlf.result.evidence.ranges, correct.result.evidence.ranges);
    assert.equal(wrong.result.citationVerification, 'mismatch');
    assert.equal(wrong.result.qualityPassed, false);
    assert.deepEqual(wrong.quality.citations, { total: 1, verified: 0, mismatch: 1, unverified: 0 });
    assert.equal(wrong.quality.facts, null);
    assert.equal(wrong.quality.claims, null);
    const partial = find(suite, 'failed_chunk');
    assert.deepEqual(partial.result.failedChunks, ['2']);
    assert.equal(partial.result.qualityPassed, false);
    assert.ok(partial.contract.events.some(event => event.phase === 'map' && event.chunkId === '2' && event.state === 'retrying'));
    assert.equal(find(suite, 'all_chunks_failed').result.stage, 'map');
    const missing = find(suite, 'no_structured_output');
    assert.equal(missing.result.error.code, 'unsupported_capability');
    assert.deepEqual(missing.contract.requests, []);
    assert.deepEqual(find(suite, 'save_conflict').delivery, { status: 'not_saved', reason: 'conflict', originalPreserved: true });
  }
  assert.deepEqual(find(managed, 'capacity_unknown').contract.budget.mode, 'characters');
  assert.equal(find(direct, 'capacity_unknown').contract.budget.mode, 'estimated-tokens');
  assert.equal(find(direct, 'truncate_reduce').result.error.code, 'budget_exceeded');
  assert.equal(find(direct, 'truncate_reduce').delivery, null);
});

test('contract comparison fails on changed prompts, results, missing evidence or a different Core', async () => {
  const { suites: { cli, dsh } } = await getMatrix();
  const changed = structuredClone(dsh);
  const row = find(changed, 'success');
  row.contract.read.citations[0].location.startLine = 2;
  row.contract.requests.find(request => request.phase === 'reduce').reduceOrder.reverse();
  assert.deepEqual(compareContracts(cli, changed, ['success']), { comparable: true, equal: false, caseIds: ['success'],
    differences: [{ caseId: 'success', fields: ['read', 'requests'] }] });
  delete row.contract.read;
  assert.deepEqual(compareContracts(changed, changed, ['success']).differences, [{ caseId: 'success', fields: ['case_state'] }]);
  changed.manifest.coreSha256 = 'different';
  assert.equal(compareContracts(cli, changed, ['success']).comparable, false);
});

test('the lab records launcher failures and skips without treating either as a pass', async () => {
  const sample = await runSuite({ cases: ['exception', 'wrong_id', 'skipped'], mode: 'replay' }, async id => {
    if (id === 'exception') throw new Error('fixture launcher interrupted');
    if (id === 'wrong_id') return { caseId: 'other', state: 'passed', mode: 'replay' };
    return { caseId: id, state: 'skipped', mode: 'replay', reason: 'fixture unavailable' };
  });
  assert.deepEqual(sample.cases.map(row => row.state), ['failed', 'failed', 'skipped']);
  assert.match(sample.cases[0].reason, /fixture launcher interrupted/);
  assert.match(sample.cases[1].reason, /requested case/);
  await assert.rejects(runSuite({ cases: ['duplicate', 'duplicate'] }, () => assert.fail()), /distinct case IDs/);
});

test('quality comparisons require aligned scope, an observed pinned route and complete human reviews', async () => {
  const { suites: { cli } } = await getMatrix();
  function onlySuccess(suite) {
    return structuredClone({ manifest: { ...suite.manifest, cases: ['success'] }, cases: [find(suite, 'success')] });
  }
  const candidate = onlySuccess(cli), baseline = onlySuccess(cli);
  assert.deepEqual(compare(candidate, baseline), { comparable: false, reason: 'human_review_incomplete' });
  candidate.cases[0].actualRoute.revision = null;
  assert.deepEqual(compare(candidate, baseline), { comparable: false, reason: 'model_identity_unknown_or_different' });
  candidate.cases[0].actualRoute.revision = baseline.cases[0].actualRoute.revision;
  candidate.manifest.options.minWords = 12;
  assert.equal(compare(candidate, baseline).comparable, false);
  candidate.manifest.options.minWords = baseline.manifest.options.minWords;
  // Synthetic reviewer data here exercises the comparison math only.
  Object.assign(candidate.cases[0].quality, { facts: { total: 2, covered: 2 }, claims: { total: 1, unsupported: 0 } });
  Object.assign(baseline.cases[0].quality, { facts: { total: 2, covered: 1 }, claims: { total: 1, unsupported: 1 } });
  assert.deepEqual(compare(candidate, baseline), { comparable: true,
    metrics: { coverageDelta: 0.5, citationRateDelta: 0, unsupportedClaimsDelta: -1 } });
});
