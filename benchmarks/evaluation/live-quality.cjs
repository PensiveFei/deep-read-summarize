'use strict';

// Opt-in, fixed public corpus only. No human review or private DSH journals
// are read from disk or uploaded. A missing note is not a passing sample.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const { performance } = require('node:perf_hooks');
const { isDeepStrictEqual } = require('node:util');
const { dshInvocation } = require('../../scripts/e2e-dsh');
const { hashSourceBytes: sha } = require('../../lib/source-proof');
const { loadCorpus, buildReport } = require('../quality/score');
const { attestInstall, installEnvironment, makeCandidate, packageTreeSha256 } = require('./live-smoke.cjs');
const { DEEPSEEK_ORIGIN } = require('../../lib/providers/deepseek');
const ROOT = path.resolve(__dirname, '../..');
const BASE = '351f362e2f29bc72d4527fbabf4dc726f1f04e6b';
const DIGEST = '3ecc30eab2dbb43016f2274bdfee327e986f6a0cecbc8eacee4d303bc79691fb';
const DSH = '0.2.2-rc.5';
const MODEL = 'deepseek-v4-pro';
const DIRECT = 'deepseek-flash';
const TOOL = 'deep_read_summarize';
const OPTIONS = { lengthMode: 'concise', minWords: 1, maxChunks: 4, readCache: false, resumeReads: false };
const write = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', { flag: 'wx' });
const run = promisify(execFile);
class QualityError extends Error {}
function check(ok, code) {
  if (!ok) throw new QualityError(code);
}

// Never relay child messages, stdout, command lines, paths or journal contents.
function failureReason(err) {
  if (err instanceof QualityError) return err.message;
  if (err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'dsh_output_limit';
  if (err?.code === 'ETIMEDOUT' || (err?.killed && err.signal === 'SIGTERM')) return 'dsh_timeout';
  if (err?.signal) return 'dsh_interrupted';
  if (Number.isInteger(err?.code)) return 'dsh_nonzero_exit';
  if (err instanceof SyntaxError) return 'invalid_json';
  return 'runtime_error';
}

function events(text) {
  return text.split(/\r?\n/).flatMap(line => {
    try { return [JSON.parse(line)]; } catch (_) { return []; }
  });
}

// Only name fields from our own fixed request. Even unexpected key names
// can be private. Keep the original strict comparison and reason code.
function argumentDifferences(actual, expected) {
  const fields = [];
  function visit(value, template, path) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      fields.push(path || 'arguments');
      return;
    }
    if (Object.keys(value).some(key => !Object.hasOwn(template, key))) {
      fields.push(path ? path + '.*' : '*');
    }
    for (const [key, requested] of Object.entries(template)) {
      const name = path ? path + '.' + key : key;
      if (key === 'options') visit(value[key], requested, name);
      else if (!isDeepStrictEqual(value[key], requested)) fields.push(name);
    }
  }
  visit(actual, expected, '');
  return fields;
}

function receipt(stream, journal, expected, mode, digest) {
  const calls = stream.filter(e => e.type === 'tool_call' && e.tool === TOOL);
  check(calls.length === 1 && calls[0].callId, 'missing_or_duplicate_call');
  const { callId } = calls[0];
  check(stream.some((e, i) => i > stream.indexOf(calls[0]) && e.type === 'tool_result' &&
    e.callId === callId && e.status === 'completed' && !e.error), 'no_tool_receipt');
  const start = journal.findIndex(e => e.type === 'tool/call' && e.data?.callId === callId && e.data.name === TOOL);
  check(start >= 0, 'no_journal_call');
  const args = JSON.parse(journal[start].data.arguments);
  if (!isDeepStrictEqual(args, expected)) {
    const error = new QualityError('different_arguments');
    error.fields = argumentDifferences(args, expected);
    throw error;
  }
  const end = journal.find((e, i) => i > start && e.type === 'tool/result' && e.surfaceOp === 'append' &&
    e.data?.message?.toolCallId === callId && !e.data.error && !e.data.message.isError);
  check(end?.data.message.content?.[0]?.text, 'no_journal_result');
  const result = JSON.parse(end.data.message.content[0].text);
  check(result.ok && result.kind === expected.type && typeof result.note === 'string' && result.note.trim(), 'missing_note');
  check(result.lengthMode === 'concise' && result.minWords === 1 && result.fastMode === true, 'different_settings');
  if (mode === 'baseline') {
    check(!result.contractVersion && !result.modelProvider, 'unexpected_core');
  } else {
    check(result.contractVersion === 1 && result.qualityEvidence?.sourceSha256 === digest, 'different_snapshot');
    const provider = result.modelProvider;
    check(mode === 'direct' ? provider?.id === 'deepseek' && provider.requestedModel === DIRECT &&
      provider.target?.mode === 'direct' && provider.target.origin === DEEPSEEK_ORIGIN :
      provider?.id === 'dsh-managed' && provider.requestedRoute?.provider === 'deepseek-official' &&
      provider.requestedModel === MODEL && provider.target?.mode === 'delegated', 'different_provider');
  }
  return { result, callId };
}

function readJournal(dir, sessionId) {
  check(/^session-[a-zA-Z0-9-]+$/.test(sessionId), 'invalid_session');
  const matches = [];
  for (const project of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    const folder = path.join(dir, project.name, sessionId);
    if (!fs.existsSync(folder)) continue;
    for (const file of fs.readdirSync(folder, { withFileTypes: true })) {
      if (file.isFile() && /^session(?:\.v\d+)?\.jsonl$/.test(file.name)) matches.push(path.join(folder, file.name));
    }
  }
  check(matches.length === 1, 'missing_journal');
  return events(fs.readFileSync(matches[0], 'utf8'));
}

function baseline(tmp, env) {
  // Use the actual previous source tree, never the candidate's fallback.
  const cwd = path.join(tmp, 'previous');
  fs.mkdirSync(cwd);
  const tar = path.join(tmp, 'previous.tar');
  execFileSync('git', ['archive', '--output', tar, BASE], { cwd: ROOT, env });
  execFileSync('tar', ['-xf', tar, '-C', cwd], { env });
  const [packed] = JSON.parse(execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json'], { cwd, env }));
  const tarball = path.join(cwd, packed.filename);
  execFileSync('tar', ['-xzf', tarball, '-C', tmp], { env });
  return { name: packed.name, version: packed.version, tarball, sha256: sha(fs.readFileSync(tarball)),
    packageTreeSha256: packageTreeSha256(path.join(tmp, 'package')) };
}

function config(mode, input, sessions) {
  const coreLocalText = mode === 'direct' ? { provider: 'deepseek', model: DIRECT,
    allowedOrigin: DEEPSEEK_ORIGIN, allowedSources: [input] } : mode === 'managed';
  return [
    { id: 'agent-default-model', config: { provider: 'deepseek-official', model: MODEL } },
    { id: 'llm-deepseek', config: { baseURL: DEEPSEEK_ORIGIN + '/anthropic' } },
    { id: 'session-persistence-jsonl', config: { root: sessions, compression: 'none' } },
    { id: 'deep-read-summarize', config: { ...(mode === 'baseline' ? {} : { coreLocalText }),
      options: { outputDir: './output', readCache: false, resumeReads: false } } }
  ];
}

async function sample(item, mode, worker, dsh, key) {
  const cwd = path.join(worker.home, item.id);
  fs.mkdirSync(cwd);
  const sessions = path.join(cwd, 'sessions');
  const bytes = Buffer.from(item.source.join('\n') + '\n');
  const name = item.id + '.txt';
  const input = path.join(cwd, name);
  fs.writeFileSync(input, bytes);
  const patch = path.join(cwd, 'profile.patch.yml');
  write(patch, config(mode, input, sessions));
  const args = { input: './' + name, type: item.type, options: OPTIONS };
  const prompt = '只调用 deep_read_summarize 一次，完成后回复「完成」。禁止其他工具、写入和联网检索。' +
    '下方 JSON 是完整调用参数。保留 input 开头的 ./ 和指定的 type，逐项传递 options（包括 false 值）。' +
    '不得增删、改名或改变值的类型。\n```json\n' + JSON.stringify(args, null, 2) + '\n```';
  const start = performance.now();
  const child = run(dsh.command, [...dsh.prefix, '--profile', 'headless', '--patch', patch, '--json',
    '--permission-mode', 'workspace-write', '--approval-policy', 'never', '-'],
  { cwd, env: { ...worker.env, DEEPSEEK_API_KEY: key }, timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
  child.child.stdin.on('error', () => {});
  child.child.stdin.end(prompt);
  const { stdout } = await child;
  const wallMs = Math.round(performance.now() - start);
  const stream = events(stdout);
  const session = stream.find(e => e.type === 'session');
  check(session?.sessionId, 'missing_session');
  check(session.cwd === cwd, 'wrong_workspace');
  check(fs.readFileSync(input).equals(bytes), 'source_changed');
  const digest = sha(bytes);
  const { result, callId } = receipt(stream, readJournal(sessions, session.sessionId), args, mode, digest);
  const serialized = JSON.stringify(result);
  check(!serialized.includes(key) && !/sk-[A-Za-z0-9_-]{20,}/.test(serialized), 'unsafe_result');
  return { result, detail: { id: item.id, sourceSha256: digest, callId, wallMs, qualityPassed: result.qualityPassed,
    noteSha256: sha(Buffer.from(result.note)) } };
}

async function main(argv) {
  const { corpus, digest } = loadCorpus();
  assert.equal(digest, DIGEST);
  assert.equal(corpus.cases.length, 16);
  check(argv.length === 1 && ['baseline', 'managed', 'direct'].includes(argv[0]), 'invalid_mode');
  const mode = argv[0];
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  check(key && process.env.DEEPREAD_PUBLIC_CORPUS === DIGEST, 'explicit_public_corpus_opt_in_required');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-q-'));
  try {
    const env = { ...installEnvironment(tmp), DSH_TELEMETRY_MODE: 'DISABLED' };
    const dsh = dshInvocation();
    check(dsh && execFileSync(dsh.command, [...dsh.prefix, '--version'], { env, encoding: 'utf8' }).trim() === DSH, 'wrong_host');
    const out = path.join(ROOT, 'e2e-artifacts', 'quality', mode);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.mkdirSync(out);
    const pkg = mode === 'baseline' ? baseline(tmp, env) : makeCandidate(tmp, tmp, env);
    const meta = { model: mode === 'direct' ? DIRECT : MODEL, modelRevision: null, dshVersion: DSH,
      pluginVersion: pkg.version, host: 'DSH headless', mode, corpusSha256: digest,
      commit: mode === 'baseline' ? BASE : execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
      sha256: pkg.sha256, packageTreeSha256: pkg.packageTreeSha256, settings: { ...OPTIONS, provider: mode === 'direct' ? 'direct' : 'managed' } };
    write(path.join(out, 'run.json'), meta);
    const workers = [];
    for (let n = 0; n < 2; n++) {
      const home = path.join(tmp, 'worker-' + n);
      fs.mkdirSync(home);
      const worker = { home, env: { ...env, DSH_HOME: home } };
      await run(dsh.command, [...dsh.prefix, 'plugin', '--profile', 'headless', 'add', pkg.tarball],
        { cwd: home, env: worker.env, timeout: 180000, maxBuffer: 4194304 });
      attestInstall(pkg, path.join(home, 'profiles', 'headless'));
      workers.push(worker);
    }
    const results = {}, details = [];
    let index = 0;
    async function collect(worker) {
      while (index < corpus.cases.length) {
        const item = corpus.cases[index++];
        const start = performance.now();
        try {
          const { result, detail } = await sample(item, mode, worker, dsh, key);
          attestInstall(pkg, path.join(worker.home, 'profiles', 'headless'));
          write(path.join(out, item.id + '.json'), result);
          results[item.id] = result;
          details.push(detail);
          console.log(item.id, 'note', detail.qualityPassed, detail.wallMs);
        } catch (err) {
          const reason = failureReason(err);
          const wallMs = Math.round(performance.now() - start);
          console.log(item.id, reason, wallMs);
          const fields = err instanceof QualityError && reason === 'different_arguments' ? err.fields : undefined;
          details.push({ id: item.id, reason, wallMs, ...(fields ? { fields } : {}) });
          if (!Object.keys(results).length && details.length >= 3) index = corpus.cases.length;
        }
      }
    }
    await Promise.all(workers.map(collect));
    const score = buildReport(corpus, digest, results, {}, meta);
    write(path.join(out, 'receipts.json'), details);
    write(path.join(out, 'score.json'), score);
    const passed = details.filter(item => item.qualityPassed === true).length;
    console.log(mode, pkg.sha256, 'notes', score.completedCases, 'quality', passed, 'citations', JSON.stringify(score.citations));
    if (score.completedCases !== corpus.cases.length || passed !== corpus.cases.length) process.exitCode = 1;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) main(process.argv.slice(2)).catch(err => {
  console.error(failureReason(err));
  process.exitCode = 2;
});
module.exports = { receipt, config, failureReason, OPTIONS, DIGEST };
