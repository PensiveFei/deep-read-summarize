'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const { CONTRACT_VERSION } = require('../../lib/core/contracts');
const { DEEPSEEK_DEFAULT_MODEL } = require('../../lib/providers/deepseek');
const { scoreCase } = require('../quality/score');
const { launchCase, sourceBytes, sha256, lf, ROOT, LINES, MODEL_REF } = require('./adapters.cjs');

const HOST_CASES = Object.freeze(['success', 'crlf', 'wrong_locator', 'failed_chunk', 'all_chunks_failed',
  'no_structured_output', 'save_conflict']);
const PROVIDER_CASES = Object.freeze(['success', 'invalid_classification', 'truncate_reduce', 'capacity_unknown']);
const HOST_PARITY = HOST_CASES.filter(id => id !== 'save_conflict');
const PROVIDER_PARITY = ['success', 'invalid_classification'];
const STATES = ['passed', 'failed', 'skipped'];
const MODES = ['replay', 'mock_transport', 'live'];
const CONTRACT_FIELDS = ['read', 'events', 'requests', 'budget', 'delivery'];
const COMMON_OPTIONS = { typeHint: 'auto', lengthMode: 'concise', minWords: 1, requireCitations: true,
  maxInFlight: 1, readRetries: 1, readCache: false, resumeReads: false };

function errorSummary(error) {
  return String(error?.message ?? error).split(/\r?\n/)[0].slice(0, 350);
}

async function runSuite(manifest, launch) {
  const ids = manifest?.cases;
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
    throw new TypeError('The evaluation manifest needs distinct case IDs.');
  }
  const cases = [];
  for (const caseId of ids) {
    const start = Date.now();
    try {
      const row = await launch(caseId);
      if (row?.caseId !== caseId || !STATES.includes(row.state) || !MODES.includes(row.mode)) {
        throw new Error('The launcher did not return the requested case and its state.');
      }
      cases.push({ ...row, elapsedMs: Date.now() - start });
    } catch (error) {
      cases.push({ caseId, mode: manifest.mode ?? 'replay', state: 'failed', reason: errorSummary(error), elapsedMs: Date.now() - start });
    }
  }
  return { manifest, cases };
}

function aligned(a, b) {
  return !!a && !!b && !!a.corpusSha256 && !!a.promptVersion && a.contractVersion === CONTRACT_VERSION &&
    a.options && Array.isArray(a.cases) && a.cases.length > 0 &&
    a.corpusSha256 === b.corpusSha256 && a.contractVersion === b.contractVersion &&
    a.promptVersion === b.promptVersion && isDeepStrictEqual(a.options, b.options) && isDeepStrictEqual(a.cases, b.cases);
}

function pickedCases(report, ids) {
  return ids.map(id => report.cases.find(row => row.caseId === id));
}

function hasContract(row) {
  const contract = row?.contract;
  const read = contract?.read;
  if (row?.state !== 'passed' || read?.contractVersion !== CONTRACT_VERSION ||
      !Array.isArray(contract.events) || !Array.isArray(contract.requests) ||
      !CONTRACT_FIELDS.every(field => Object.hasOwn(contract, field))) return false;
  return read.status === 'completed' ? typeof read.note === 'string' && typeof read.qualityPassed === 'boolean' &&
    Array.isArray(read.evidence?.ranges) && Array.isArray(read.citations)
    : ['failed', 'cancelled'].includes(read.status) && typeof read.errorCode === 'string';
}

// Functional equality for controlled fixtures. Keep the observed route and
// usage available in the report without requiring two Providers to report the same identity.
function compareContracts(candidate, baseline, caseIds = candidate.manifest.cases) {
  const { manifest: a } = candidate, { manifest: b } = baseline;
  if (!aligned(a, b) || !a.coreSha256 || a.candidateSha !== b.candidateSha || a.coreSha256 !== b.coreSha256) {
    return { comparable: false, reason: 'candidate_core_or_settings_differ' };
  }
  const actual = pickedCases(candidate, caseIds), expected = pickedCases(baseline, caseIds);
  const differences = [];
  for (const [index, caseId] of caseIds.entries()) {
    if (!hasContract(actual[index]) || !hasContract(expected[index])) {
      differences.push({ caseId, fields: ['case_state'] });
      continue;
    }
    const fields = CONTRACT_FIELDS
      .filter(field => !isDeepStrictEqual(actual[index].contract[field], expected[index].contract[field]));
    if (fields.length) differences.push({ caseId, fields });
  }
  return { comparable: true, equal: caseIds.length > 0 && differences.length === 0, caseIds, differences };
}

function qualityTotals(rows) {
  const sum = get => rows.reduce((total, row) => total + get(row.quality), 0);
  const facts = sum(quality => quality.facts.total), citations = sum(quality => quality.citations.total);
  return { coverage: facts ? sum(quality => quality.facts.covered) / facts : null,
    citationRate: citations ? sum(quality => quality.citations.verified) / citations : null,
    unsupportedClaims: sum(quality => quality.claims.unsupported) };
}

function hasReviewedTotals(quality) {
  const facts = quality?.facts, claims = quality?.claims, citations = quality?.citations;
  const count = (value, total) => Number.isSafeInteger(total) && Number.isSafeInteger(value) && value >= 0 && value <= total;
  return facts?.total > 0 && count(facts.covered, facts.total) &&
    claims?.total > 0 && count(claims.unsupported, claims.total) && count(citations?.verified, citations?.total);
}

// Quality differences require aligned runs with observed pinned models and
// human reviews. A successful replay is a contract check, not a quality comparison.
function compare(candidate, baseline) {
  const a = candidate?.manifest, b = baseline?.manifest;
  if (!aligned(a, b) || !a?.cases?.length || !isDeepStrictEqual(a.host, b.host) || !isDeepStrictEqual(a.provider, b.provider)) {
    return { comparable: false, reason: 'corpus_host_provider_or_settings_differ' };
  }
  const actual = pickedCases(candidate, a.cases), expected = pickedCases(baseline, a.cases);
  if (actual.some((row, i) => row?.state !== 'passed' || expected[i]?.state !== 'passed' ||
      row.result?.status !== 'completed' || expected[i].result?.status !== 'completed' || row.mode !== expected[i].mode)) {
    return { comparable: false, reason: 'case_results_or_modes_differ' };
  }
  if (actual.some((row, i) => !row.actualRoute?.provider || !row.actualRoute?.model || !row.actualRoute?.revision ||
      !isDeepStrictEqual(row.actualRoute, expected[i].actualRoute))) {
    return { comparable: false, reason: 'model_identity_unknown_or_different' };
  }
  if ([...actual, ...expected].some(row => !hasReviewedTotals(row.quality))) {
    return { comparable: false, reason: 'human_review_incomplete' };
  }
  const current = qualityTotals(actual), previous = qualityTotals(expected);
  const delta = key => current[key] === null || previous[key] === null ? null : current[key] - previous[key];
  return { comparable: true, metrics: { coverageDelta: delta('coverage'), citationRateDelta: delta('citationRate'),
    unsupportedClaimsDelta: delta('unsupportedClaims') } };
}

function readContract(result, diagnostics) {
  if (!result) return null;
  if (result.status !== 'completed') {
    return { status: result.status, contractVersion: result.contractVersion, stage: result.stage, errorCode: result.error.code };
  }
  const { modelCalls, ...evidence } = result.evidence;
  return {
    status: result.status, contractVersion: result.contractVersion, kind: diagnostics.kind, note: lf(result.note),
    suggestedName: result.suggestedName, sourceStatus: result.sourceStatus, coverageComplete: result.coverageComplete,
    failedChunks: result.failedChunks, citationVerification: result.citationVerification, citations: result.citations,
    qualityPassed: result.qualityPassed, issues: result.issues, evidence,
    modelCalls: modelCalls.map(({ callId, phase }) => ({ callId, phase }))
  };
}

function observations(result) {
  const calls = result?.evidence?.modelCalls ?? [];
  const first = calls[0]?.observation.route ?? null;
  const actualRoute = first && calls.every(call => isDeepStrictEqual(call.observation.route, first)) ? first : null;
  const total = field => {
    const counts = calls.map(call => call.observation.usage?.[field]);
    if (!counts.length || counts.some(value => !Number.isSafeInteger(value) || value < 0)) return null;
    const sum = counts.reduce((a, b) => a + b, 0);
    return Number.isSafeInteger(sum) ? sum : null;
  };
  const inputTokens = total('inputTokens'), outputTokens = total('outputTokens');
  return { actualRoute, usage: inputTokens === null && outputTokens === null ? null : { inputTokens, outputTokens } };
}

function grade(caseId, result) {
  if (result?.status !== 'completed') return null;
  const citationChecks = result.evidence.citationEvidence.map(({ range, ...excerpt }) => ({ ...range, ...excerpt, verified: true }));
  return scoreCase({ id: caseId, source: LINES }, { note: result.note, qualityEvidence: { citationChecks } });
}

function packCase(caseId, mode, execution) {
  const { observation, requests, delivery, entryDelivery, providerCalls } = execution;
  const result = observation?.result ?? null;
  const diagnostics = observation?.diagnostics;
  return {
    caseId, mode, result, delivery, providerCalls, entryDelivery: entryDelivery ?? null, ...observations(result),
    quality: grade(caseId, result), contract: {
      read: readContract(result, diagnostics),
      events: observation?.events.map(({ seq, phase, state, chunkId }) => ({ seq, phase, state, chunkId: chunkId ?? null })) ?? [],
      requests, budget: diagnostics?.contextBudget ?? null, delivery
    }
  };
}

function checkOutcome(row, provider) {
  const { caseId, result, delivery, quality, contract: { read, events, requests } } = row;
  if (caseId === 'save_conflict') {
    assert.deepEqual(delivery, { status: 'not_saved', reason: 'conflict', originalPreserved: true });
    if (!result) {
      assert.equal(requests.length, 0);
      return;
    }
  } else {
    const failure = caseId === 'no_structured_output' ? ['classify', 'unsupported_capability']
      : caseId === 'all_chunks_failed' ? ['map', 'unavailable']
        : caseId === 'invalid_classification' ? ['classify', 'invalid_output']
          : caseId === 'truncate_reduce' && provider === 'direct' ? ['reduce', 'budget_exceeded'] : null;
    if (failure) {
      assert.equal(result?.status, 'failed');
      assert.deepEqual([result.stage, result.error.code], failure);
      assert.deepEqual(events.map(event => event.seq), events.map((_, i) => i + 1));
      assert.ok(events.some(event => event.phase === failure[0] && event.state === 'failed'));
      assert.equal(delivery, null);
      assert.equal(Object.hasOwn(result, 'note'), false);
      if (caseId === 'no_structured_output') assert.equal(requests.length, 0);
      if (caseId === 'truncate_reduce') assert.equal(requests.at(-1)?.phase, 'reduce');
      if (caseId === 'all_chunks_failed') assert.ok(!requests.some(call => call.phase === 'reduce' || call.phase === 'verify'));
      return;
    }
    assert.deepEqual(delivery, { status: 'saved', matchesNote: true });
  }

  assert.equal(result?.status, 'completed', result?.error?.message);
  assert.equal(result.contractVersion, CONTRACT_VERSION);
  assert.equal(read.kind, 'blog');
  assert.equal(result.sourceStatus, 'complete');
  assert.equal(result.coverageComplete, true);
  assert.equal(result.evidence.sourceSha256, sha256(sourceBytes(caseId)));
  assert.equal(result.evidence.sourceLineCount, LINES.length);
  const ranges = result.evidence.ranges;
  let next = 1;
  for (const { startLine, endLine } of ranges) {
    assert.equal(startLine, next);
    assert.ok(Number.isInteger(endLine) && endLine >= startLine);
    next = endLine + 1;
  }
  assert.equal(next, LINES.length + 1);
  const finalReduce = requests.filter(call => call.phase === 'reduce').at(-1);
  assert.deepEqual(finalReduce?.reduceOrder, ranges.map((range, i) => ({ chunks: String(i + 1), ...range })));
  assert.deepEqual(result.evidence.modelCalls.map(call => call.phase), requests.map(call => call.phase));
  assert.deepEqual(events.map(event => event.seq), events.map((_, i) => i + 1));

  const wrong = caseId === 'wrong_locator', partial = caseId === 'failed_chunk';
  const line = wrong ? 2 : 1, status = wrong ? 'mismatch' : 'verified';
  assert.equal(result.qualityPassed, !wrong && !partial, result.issues.join('\n'));
  assert.equal(result.citationVerification, status);
  assert.deepEqual(result.citations, [{ quote: LINES[0], location: { startLine: line, endLine: line }, status }]);
  assert.deepEqual(result.failedChunks, partial ? ['2'] : []);
  assert.deepEqual(quality.citations, { total: 1, verified: wrong ? 0 : 1, mismatch: wrong ? 1 : 0, unverified: 0 });
  assert.equal(quality.facts, null);
  assert.equal(quality.claims, null);
}

const CORE = path.join(ROOT, 'lib/core');
function coreModules(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return coreModules(file);
    return /\.(?:js|cjs|mjs)$/.test(entry.name) ? [file] : [];
  });
}

function coreDigest(names) {
  const paths = names ? names.map(name => path.join(CORE, name)) : coreModules(CORE).sort();
  return sha256(JSON.stringify(paths.map(file => [path.relative(CORE, file).split(path.sep).join('/'), sha256(fs.readFileSync(file))])));
}

function git(...args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 5000 });
  return result.status === 0 ? result.stdout.trim() : null;
}

function manifest(candidate, host, provider, cases) {
  const replay = provider === 'replay';
  const options = { ...COMMON_OPTIONS, contextBudget: replay ? 'auto' : false, maxChunks: replay ? 4 : 2 };
  if (!replay) options.caseOverrides = { capacity_unknown: { contextBudget: 'auto' } };
  return {
    ...candidate, contractVersion: CONTRACT_VERSION, promptVersion: coreDigest(['map.js', 'read.js', 'reduce.js', 'note.js']),
    corpusSha256: sha256(JSON.stringify(cases.map(id => [id, sha256(sourceBytes(id))]))),
    host: { id: host, version: host === 'cli' ? process.version : 'tool-services-fixture' },
    provider: { id: replay ? 'fixture-replay' : provider === 'managed' ? 'dsh-managed' : 'deepseek',
      requestedModel: provider === 'direct' ? DEEPSEEK_DEFAULT_MODEL : MODEL_REF },
    options, cases, mode: replay ? 'replay' : 'mock_transport'
  };
}

async function evaluateMatrix() {
  const workingTree = git('status', '--porcelain');
  const candidate = { candidateSha: git('rev-parse', 'HEAD'), workingTreeDirty: workingTree === null ? null : Boolean(workingTree),
    coreSha256: coreDigest() };
  async function launch(host, provider, cases) {
    const settings = manifest(candidate, host, provider, cases);
    return runSuite(settings, async caseId => {
      const row = packCase(caseId, settings.mode, await launchCase(host, provider, caseId));
      try {
        checkOutcome(row, provider);
        return { ...row, state: 'passed' };
      } catch (error) {
        return { ...row, state: 'failed', reason: errorSummary(error) };
      }
    });
  }

  const cli = await launch('cli', 'replay', HOST_CASES);
  const dsh = await launch('dsh', 'replay', HOST_CASES);
  const managed = await launch('dsh', 'managed', PROVIDER_CASES);
  const direct = await launch('dsh', 'direct', PROVIDER_CASES);
  const suites = { cli, dsh, managed, direct };
  const hostAxis = compareContracts(cli, dsh, HOST_PARITY);
  const providerAxis = compareContracts(direct, managed, PROVIDER_PARITY);
  const [noCapacity, managedTruncation] = pickedCases(managed, ['capacity_unknown', 'truncate_reduce']);
  const [knownCapacity, directTruncation] = pickedCases(direct, ['capacity_unknown', 'truncate_reduce']);
  const [cliConflict] = pickedCases(cli, ['save_conflict']), [dshConflict] = pickedCases(dsh, ['save_conflict']);
  const expectedDifferences = {
    capacity: noCapacity?.contract?.budget?.mode === 'characters' &&
      noCapacity.contract.budget.reason === 'model_capacity_unavailable' &&
      knownCapacity?.contract?.budget?.mode === 'estimated-tokens',
    truncation: managedTruncation?.result?.status === 'completed' && directTruncation?.result?.error?.code === 'budget_exceeded',
    conflict: cliConflict?.result === null && cliConflict?.contract?.requests.length === 0 &&
      dshConflict?.entryDelivery === 'returned' && dshConflict?.result?.status === 'completed'
  };
  const sameCore = candidate.coreSha256 === coreDigest();
  const passed = Object.values(suites).every(suite => suite.cases.every(row => row.state === 'passed')) &&
    hostAxis.equal === true && providerAxis.equal === true && Object.values(expectedDifferences).every(Boolean) && sameCore;
  return { passed, hostAxis, providerAxis, expectedDifferences, sameCore, suites };
}

async function main(argv) {
  if (argv.length === 1 && argv[0] === '--help') {
    process.stdout.write('Usage: node benchmarks/evaluation/run.js [--out FILE]\n');
    return;
  }
  const out = argv[0] === '--out' && argv.length === 2 ? argv[1] : null;
  if (argv.length && !out) throw new Error('Usage: node benchmarks/evaluation/run.js [--out FILE]');
  const report = await evaluateMatrix();
  const json = JSON.stringify(report, null, 2) + '\n';
  if (out) fs.writeFileSync(out, json, { flag: 'wx' });
  else process.stdout.write(json);
  if (!report.passed) process.exitCode = 1;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(errorSummary(error) + '\n');
    process.exitCode = 1;
  });
}

module.exports = { runSuite, compare, compareContracts, evaluateMatrix };
