'use strict';

// With no flags, pack and report readiness. --live authorizes sending only
// the public smoke fixture to the official origin. Pending live cases exit 2.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execSync, spawnSync } = require('node:child_process');
const { name: PACKAGE } = require('../../package.json');
const { ERROR_CODES, PHASES, MODEL_PHASES, isLineRange } = require('../../lib/core/contracts');
const { createCitationCandidate, reviewCitationEvidence } = require('../../lib/core/evidence');
const { checkNoteStructure } = require('../../lib/core/note');
const { decodeSourceBytes, hashSourceBytes } = require('../../lib/source-proof');
const { DEEPSEEK_ORIGIN, DEEPSEEK_DEFAULT_MODEL } = require('../../lib/providers/deepseek');
const { SOURCE, newestNote, verifySavedNote, savedNoteFailureCode, normalizeSavedNote, packCandidate, dshInvocation } = require('../../scripts/e2e-dsh');
const requiredCitations = require('../../tests/fixtures/f03/expected-citations.json');

const ROOT = path.join(__dirname, '../..');
const V1_CONTRACT_VERSION = 1;
const DSH_VERSION = '0.2.2-rc.5';
const PARENT_PROVIDER = 'deepseek-official';
const INPUT = './input.md';
const DSH_TOOL = 'deep_read_summarize';
const TIMEOUT_MS = 8 * 60 * 1000;
const CASES = [
  { id: 'dsh-managed', host: 'dsh', provider: 'dsh-managed' },
  { id: 'dsh-deepseek', host: 'dsh', provider: 'deepseek' },
  { id: 'cli-deepseek', host: 'cli', provider: 'deepseek' }
];
const READING_PHASES = ['classify', 'map', 'reduce', 'verify'];

class SmokeError extends Error {}
function smokeFailure(error) {
  const code = savedNoteFailureCode(error);
  if (code) return 'DSH parent delivery failed (' + code + ').';
  return error instanceof SmokeError ? error.message : 'Runtime or delivery proof was invalid.';
}

function check(ok, message) {
  if (!ok) throw new SmokeError(message);
}

function child(command, args, options) {
  return spawnSync(command, args, { encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024,
    windowsHide: true, ...options });
}

// Installation never receives the key. The runtime does not inherit model,
// proxy, preload, or DSH profile overrides from the calling shell.
function installEnvironment(root) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|pathext|comspec|systemroot|windir|temp|tmp|tmpdir|home|userprofile|homedrive|homepath|appdata|localappdata|lang|lc_all)$/i.test(key)));
  const userconfig = path.join(root, 'npmrc');
  fs.writeFileSync(userconfig, '', { mode: 0o600 });
  return { ...env, CI: 'true', npm_config_userconfig: userconfig, npm_config_ignore_scripts: 'true' };
}

function inside(root, file) {
  const relative = path.relative(root, file);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// Compare the full installed package payload, not just a mutable name or version.
function packageTreeSha256(root) {
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (dir === root && entry.name === 'node_modules' && entry.isDirectory()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else {
        check(entry.isFile(), 'Candidate package contains a non-regular file.');
        files.push([path.relative(root, file).split(path.sep).join('/'), hashSourceBytes(fs.readFileSync(file))]);
      }
    }
  }
  walk(root);
  files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return hashSourceBytes(Buffer.from(JSON.stringify(files)));
}

function makeCandidate(artifacts, scratch, env) {
  const tarball = packCandidate(artifacts, { env, offline: true });
  const archive = path.join(scratch, 'archive');
  fs.mkdirSync(archive);
  check(child('tar', ['-xzf', tarball, '-C', archive], { env }).status === 0, 'Could not extract the candidate tarball.');
  const root = path.join(archive, 'package');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  check(manifest.name === PACKAGE && manifest.bin?.deepread === 'scripts/deepread.js', 'Candidate lacks the published DeepRead entry points.');
  return {
    tarball, sha256: hashSourceBytes(fs.readFileSync(tarball)), packageTreeSha256: packageTreeSha256(root),
    name: manifest.name, version: manifest.version, cliBin: manifest.bin.deepread
  };
}

function attestInstall(candidate, installRoot) {
  check(hashSourceBytes(fs.readFileSync(candidate.tarball)) === candidate.sha256, 'Candidate tarball changed after packing.');
  const installed = fs.realpathSync.native(path.join(installRoot, 'node_modules', PACKAGE));
  check(inside(fs.realpathSync.native(installRoot), installed) &&
    packageTreeSha256(installed) === candidate.packageTreeSha256, 'Installed package differs from the candidate tarball.');
  return installed;
}

function fixtureProof(bytes) {
  const lines = decodeSourceBytes(bytes).split(/\r\n|\n|\r/);
  if (lines.at(-1) === '') lines.pop();
  check(requiredCitations.length > 0 && requiredCitations.every(citation => isLineRange(citation) &&
    lines.slice(citation.startLine - 1, citation.endLine).join('\n') === citation.quote),
  'The pinned public citation fixture does not match its physical lines.');
  return { lines, sha256: hashSourceBytes(bytes) };
}

// The smoke report is public. Report only fixed categories, never the note,
// model-supplied issues, raw status values or paths from a rejected result.
function checkReadingQuality(result) {
  const failed = [];
  if (result.sourceStatus !== 'complete') failed.push('source');
  if (result.coverageComplete !== true) failed.push('coverage');
  if (!Array.isArray(result.failedChunks)) failed.push('missing_chunk_receipt');
  else if (result.failedChunks.length) failed.push('failed_chunks');
  if (result.qualityPassed !== true) {
    failed.push('quality');
    const structure = typeof result.note === 'string' && checkNoteStructure(result.note, { minWords: 1, fastMode: true });
    if (!structure.formatComplete || !structure.lengthMet) failed.push('structure');
    if (result.citationVerification === 'mismatch') failed.push('citation_mismatch');
    else if (result.citationVerification === 'unverified') failed.push('citation_unverified');
    else if (result.citationVerification !== 'verified') failed.push('citations');
    const issues = Array.isArray(result.issues) ? result.issues.filter(item => typeof item === 'string') : [];
    if (result.citationVerification === 'unverified') {
      const reasons = ['missing_evidence', 'range_limit', 'source_unavailable', 'invalid_evidence', 'citation_limit'];
      const reason = reasons.find(name => name === result.citationReason);
      if (reason) failed.push(reason);
      if (issues.includes('笔记中的引文缺少可核验的原文行号。')) failed.push('missing_locator');
    }
    if (issues.some(issue => /^分块 \d+ 的核验摘录与原文不符/.test(issue))) failed.push('excerpt');
    if (issues.some(issue => issue.startsWith('原文核验失败（verify / '))) failed.push('review');
    if (issues.some(issue => issue.startsWith('frontmatter '))) failed.push('metadata');
  }
  if (failed.length) throw new SmokeError('Core quality or source coverage did not pass (' + failed.join(', ') + ').');
}

function verifyReading(result, source, provider) {
  check(result.status === 'completed' && result.contractVersion === V1_CONTRACT_VERSION, 'Core v1 did not complete.');
  checkReadingQuality(result);
  check(result.evidence?.sourceSha256 === source.sha256 && result.evidence.sourceLineCount === source.lines.length,
    'The Core source snapshot does not match the public input.');
  check(result.citationVerification === 'verified' && Array.isArray(result.citations) &&
    Array.isArray(result.evidence.citationEvidence), 'Core did not verify the citations.');
  const structure = checkNoteStructure(result.note, { minWords: 1, fastMode: true });
  check(structure.formatComplete && structure.lengthMet, 'The returned Markdown has an invalid structure.');
  const citationChecks = result.evidence.citationEvidence.map(({ quote, sourceQuote, range }) =>
    ({ quote, sourceQuote, ...range, verified: true }));
  const proof = reviewCitationEvidence(source.lines, createCitationCandidate(structure, { citationChecks }, { requireCitations: true }));
  check(proof.status === 'verified', 'A citation does not match its physical source lines.');
  const citations = proof.quoteResults.flatMap(item => item.citations);
  const key = ({ quote, location, status }) => JSON.stringify([quote, location?.startLine, location?.endLine, status]);
  check(JSON.stringify(citations.map(key).sort()) === JSON.stringify(result.citations.map(key).sort()),
    'Core citation occurrences disagree with the returned note.');
  check(requiredCitations.every(expected => citations.some(citation => citation.quote === expected.quote &&
    citation.location?.startLine === expected.startLine && citation.location.endLine === expected.endLine)),
  'The note is missing the expected public-fixture citation occurrence.');

  const calls = result.evidence.modelCalls;
  check(Array.isArray(calls) && calls.every(call => typeof call.callId === 'string' && call.callId &&
    MODEL_PHASES.includes(call.phase) && call.observation) && new Set(calls.map(call => call.callId)).size === calls.length &&
    READING_PHASES.every(phase => calls.some(call => call.phase === phase)), 'Core precision-reading model calls are missing.');
  if (provider === 'deepseek') {
    const routes = calls.filter(call => call.observation.route);
    check(routes.every(call => call.observation.route.provider === 'deepseek') &&
      READING_PHASES.every(phase => routes.some(call => call.phase === phase && call.observation.route.model)),
    'The direct DeepSeek route was not observed for all precision-reading phases.');
  }
  return { contractVersion: result.contractVersion, qualityPassed: true, sourceSha256: source.sha256,
    physicalLines: source.lines.length, citations, modelCalls: calls.map(({ callId, phase, observation }) => ({
      callId, phase, route: observation.route ?? null, usage: observation.usage ?? null
    })) };
}

// Join CLI events and untruncated journal pairs. Both must record the same
// completed call in order; preview text and agent messages are not tool receipts.
function sessionTool({ events, journal }, name, after, matches) {
  for (let index = after.journal + 1; index < journal.length; index++) {
    const row = journal[index];
    if (row.type !== 'tool/call' || row.data?.name !== name) continue;
    const { callId, arguments: raw } = row.data;
    const start = events.findIndex((event, i) => i > after.stream && event.type === 'tool_call' &&
      event.callId === callId && event.tool === name);
    if (start < 0) continue;
    const stream = events.findIndex((event, i) => i > start && event.type === 'tool_result' &&
      event.callId === callId && event.status === 'completed' && !event.error);
    if (stream < 0) continue;
    const end = journal.findIndex((event, i) => i > index && event.type === 'tool/result' &&
      event.surfaceOp === 'append' && event.data?.message?.toolCallId === callId &&
      !event.data.message.isError && !event.data.error);
    if (end < 0) continue;
    let args;
    try { args = JSON.parse(raw); }
    catch { throw new SmokeError('DSH parent delivery failed (unreadable_tool_arguments).'); }
    if (matches(args, journal[end].data.meta, callId)) return { callId, args, stream, journal: end };
  }
  throw new SmokeError('Missing confirmed parent-session ' + name + ' call.');
}

function samePath(work, candidate, expected) {
  return typeof candidate === 'string' && path.relative(expected, path.resolve(work, candidate)) === '';
}

// Classify a missing file without exporting session data, arguments or errors.
// A completed tool event by itself never proves the note was returned or saved.
function missingFileReason(stdout) {
  let events;
  try { events = stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)); }
  catch (_) { return 'Missing Markdown file and unreadable DSH events.'; }
  for (const tool of [DSH_TOOL, 'write']) {
    const ids = new Set();
    let completed = false;
    for (const event of events) {
      if (event?.type === 'tool_call' && event.tool === tool && event.callId) ids.add(event.callId);
      if (event?.type === 'tool_result' && ids.has(event.callId) && event.status === 'completed' && !event.error) completed = true;
    }
    if (!ids.size) return 'Missing Markdown file. No parent ' + tool + ' call.';
    if (!completed) return 'Missing Markdown file. Incomplete parent ' + tool + ' call.';
  }
  return 'Parent write completed without a Markdown file in the isolated directory.';
}

function verifyDshRun({ stdout, sessions, work, source, provider, model, parentModel }) {
  const output = path.join(work, 'output');
  check(fs.existsSync(output) && fs.lstatSync(output).isDirectory(), 'DSH did not use the isolated output directory.');
  const file = newestNote(output);
  if (!file) throw new SmokeError(missingFileReason(stdout));
  check(file && fs.lstatSync(file).isFile() && inside(fs.realpathSync(output), fs.realpathSync(file)),
    'DSH did not create a regular Markdown note inside the isolated output directory.');
  const bytes = fs.readFileSync(file);
  const note = decodeSourceBytes(bytes);
  let details;
  try { details = verifySavedNote(stdout, sessions, note, { details: true }); }
  catch (error) {
    if (savedNoteFailureCode(error)) throw error;
    throw new SmokeError('DSH parent delivery failed (unreadable_session).');
  }
  const { value, callId, sessionId } = details;
  check(samePath(work, details.events[0].cwd, work) && samePath(work, value.filePath, file) &&
    value.delivery?.status === 'returned', 'DSH session, tool receipt or output path does not match the isolated run.');
  const requested = value.modelProvider;
  const routeMatches = provider === 'deepseek'
    ? requested?.target?.mode === 'direct' && requested.target.origin === DEEPSEEK_ORIGIN
    : requested?.target?.mode === 'delegated' && requested.requestedRoute?.provider === PARENT_PROVIDER &&
      requested.requestedRoute.model === parentModel;
  check(requested?.id === provider && requested.requestedModel === model && routeMatches, 'DSH selected the wrong precision-reading Provider route.');

  const data = value.qualityEvidence ?? {};
  const reading = verifyReading({
    status: value.ok === true ? 'completed' : 'failed', contractVersion: value.contractVersion, qualityPassed: value.qualityPassed,
    sourceStatus: value.sourceStatus, coverageComplete: value.coverageComplete, failedChunks: data.failedChunkIds,
    issues: value.qualityIssues,
    citations: data.citations, citationVerification: value.citationVerification?.status,
    citationReason: value.citationVerification?.reason, note: value.note,
    evidence: { sourceSha256: data.sourceSha256, sourceLineCount: data.totalLines, modelCalls: data.modelCalls,
      citationEvidence: data.citationChecks?.map(({ quote, sourceQuote, startLine, endLine, verified }) =>
        ({ quote, sourceQuote, range: verified === true ? { startLine, endLine } : null })) }
  }, source, provider);
  const input = path.join(work, INPUT);
  const deepread = sessionTool(details, DSH_TOOL, { journal: -1, stream: 0 }, (args, _meta, id) =>
    id === callId && samePath(work, args?.input, input) && args.type === 'auto' &&
    args.options?.lengthMode === 'concise' && args.options.minWords === 1 &&
    !args.options.readCache && !args.options.resumeReads);
  const write = sessionTool(details, 'write', deepread, (args, meta) => samePath(work, args?.file_path, file) &&
    typeof args.content === 'string' && normalizeSavedNote(args.content) === normalizeSavedNote(note) &&
    meta?.operation === 'create' && samePath(work, meta?.path, file));
  const read = sessionTool(details, 'read', write, (args, meta) => samePath(work, args?.file_path, file) &&
    samePath(work, meta?.path, file) && meta.offset === 1 && Array.isArray(meta.lines) &&
    meta.lines.length === meta.totalLines && meta.lines.every((line, i) => line.number === i + 1 && typeof line.text === 'string') &&
    normalizeSavedNote(meta.lines.map(line => line.text).join('\n')) === normalizeSavedNote(note));
  return { note, proof: {
    ...reading, modelProvider: requested, invocation: { entry: DSH_TOOL, sessionId, callId, source: INPUT,
      type: deepread.args.type, lengthMode: deepread.args.options.lengthMode, exitCode: 0 },
    delivery: { toolStatus: value.delivery.status, status: 'saved', path: path.relative(work, file),
      sha256: hashSourceBytes(bytes), writeCallId: write.callId, readCallId: read.callId }
  } };
}

function dshPatch({ home, input, provider, model, parentModel }) {
  return [
    { id: 'agent-default-model', config: { provider: PARENT_PROVIDER, model: parentModel } },
    { id: 'llm-deepseek', config: { baseURL: DEEPSEEK_ORIGIN + '/anthropic' } },
    { id: 'session-persistence-jsonl', config: { root: path.join(home, 'sessions'), compression: 'none' } },
    { id: PACKAGE, config: { coreLocalText: provider === 'dsh-managed' ? true : {
      provider: 'deepseek', model, allowedOrigin: DEEPSEEK_ORIGIN, allowedSources: [input]
    }, options: { outputDir: './output', readCache: false, resumeReads: false } } }
  ];
}

const DSH_TASK = [
  '只使用 deep_read_summarize、write、read。先调用一次 deep_read_summarize 精读 ./input.md。',
  '参数固定为 input="./input.md"、type="auto"、options={"lengthMode":"concise","minWords":1}。',
  '若缺少 note 或 filePath 就停止。只要返回非空 note 和 filePath，就必须用 write 将 note 原样写到 filePath，只写一次。即使有质量提示也要保存待核验笔记。',
  'write 的 content 必须与解析后的 note 字符串完全一致，不得改写、补充或调整标点、空格和换行。',
  '用 read 工具从第 1 行读取整个已保存文件。保留所有内容和质量提示，最后报告路径。'
].join('');

function runDsh(candidate, { work, input, source, env, key, provider, model, parentModel, dsh }) {
  const home = path.join(work, 'home');
  const installEnv = { ...env, DSH_HOME: home, DSH_TELEMETRY_MODE: 'DISABLED' };
  const install = child(dsh.command, [...dsh.prefix, 'plugin', '--profile', 'headless', 'add', candidate.tarball],
    { cwd: work, env: installEnv });
  check(install.status === 0, 'DSH failed to install the candidate into its isolated profile.');
  const profile = path.join(home, 'profiles', 'headless');
  attestInstall(candidate, profile);
  fs.mkdirSync(path.join(work, 'output'));
  const patch = path.join(work, 'v1.patch.yml');
  fs.writeFileSync(patch, JSON.stringify(dshPatch({ home, input, provider, model, parentModel })));
  const run = child(dsh.command, [...dsh.prefix, '--profile', 'headless', '--patch', patch, '--json',
    '--permission-mode', 'workspace-write', '--approval-policy', 'never', '-'],
  { cwd: work, env: { ...installEnv, DEEPSEEK_API_KEY: key }, input: DSH_TASK });
  check(run.status === 0, 'The DSH headless parent session failed or timed out.');
  attestInstall(candidate, profile);
  return verifyDshRun({ stdout: run.stdout, sessions: path.join(home, 'sessions'), work, source, provider, model, parentModel });
}

// Keep provider refusals distinct from local permissions and redirects. Match
// complete, fixed contract messages only. Never copy stderr or billing details.
const policyReasons = new Map([
  ['The DeepSeek account has insufficient balance.', 'provider request denied'],
  ['The host has not authorized this source for DeepSeek.', 'source not authorized'],
  ['The host did not authorize model access to the source.', 'source not authorized'],
  ['A redirect from the fixed DeepSeek endpoint was refused.', 'redirect refused'],
  ['The model declined the request.', 'model declined']
]);

function cliFailure(run) {
  if (run.error?.code === 'ETIMEDOUT') return 'The installed CLI timed out.';
  if (run.error?.code === 'ENOBUFS') return 'The installed CLI exceeded the output limit.';
  if (run.error) return 'Could not launch the installed CLI.';
  if (run.signal || run.status === 130) return 'The installed CLI was interrupted.';
  if (run.status === 2) return 'The installed CLI rejected its arguments.';
  const last = (run.stderr || '').trimEnd().split(/\r?\n/).at(-1);
  const failure = /^\[deepread\] (?:(\w+) )?(\w+)\./.exec(last);
  if (failure && (!failure[1] || PHASES.includes(failure[1])) && ERROR_CODES.includes(failure[2])) {
    const reason = failure[2] === 'policy_denied' && policyReasons.get(last.slice(failure[0].length).trimStart());
    return 'The installed CLI failed' + (failure[1] ? ' during ' + failure[1] : '') +
      ' (' + failure[2] + (reason ? ', ' + reason : '') + ').';
  }
  if (last === '[deepread] Access to the output was denied.') return 'The CLI could not access the output file.';
  if (last === '[deepread] Could not write the output.') return 'The CLI could not write the output file.';
  if (last.startsWith('[deepread] Output path already exists.')) return 'The CLI encountered an existing output file.';
  return 'The installed CLI exited unsuccessfully.';
}

function verifyCliRun({ run, file, source, model, args }) {
  if (run.status !== 0 || run.signal || run.error) throw new SmokeError(cliFailure(run));
  check(run.stdout === '', 'The CLI wrote to stdout in file mode.');
  check(run.stderr?.split(/\r?\n/).includes('[deepread] Saved ' + JSON.stringify(file) + '.'),
    'The installed CLI did not confirm saving the requested JSON result.');
  check(fs.existsSync(file) && fs.lstatSync(file).isFile(), 'The CLI save receipt has no matching result file.');
  const bytes = fs.readFileSync(file);
  const savedJson = decodeSourceBytes(bytes);
  let result;
  try { result = JSON.parse(savedJson); } catch { throw new SmokeError('The saved CLI result is not valid JSON.'); }
  const reading = verifyReading(result, source, 'deepseek');
  return { note: result.note, savedJson, proof: { ...reading,
    modelProvider: { id: 'deepseek', target: { mode: 'direct', origin: DEEPSEEK_ORIGIN }, requestedModel: model },
    invocation: { entry: 'deepread', args, exitCode: run.status },
    delivery: { status: 'saved', path: path.basename(file), format: 'json', sha256: hashSourceBytes(bytes) }
  } };
}

function runCli(candidate, { work, source, env, key, model }) {
  const localSpec = path.relative(work, candidate.tarball).split(path.sep).join('/');
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({
    name: 'deepread-live-smoke', private: true, dependencies: { [PACKAGE]: 'file:' + localSpec }
  }));
  try {
    execSync('npm install --ignore-scripts --omit=peer --no-audit --no-fund --no-package-lock',
      { cwd: work, env, timeout: TIMEOUT_MS, stdio: 'pipe' });
  } catch (_) {
    throw new SmokeError('npm failed to install the candidate CLI.');
  }
  const installed = attestInstall(candidate, work);
  const args = ['--type', 'auto', '--provider', 'deepseek', '--model', model, '--length', 'concise',
    '--min-words', '1', '--format', 'json', '--output', 'result.json', INPUT];
  const run = child(process.execPath, [path.join(installed, candidate.cliBin), ...args],
    { cwd: work, env: { ...env, DEEPSEEK_API_KEY: key } });
  attestInstall(candidate, work);
  return verifyCliRun({ run, file: path.join(work, 'result.json'), source, model, args });
}

function readiness({ live, key, needsDsh, dsh }) {
  return [
    ...(!live ? ['authorization_required'] : []),
    ...(!key ? ['missing_deepseek_api_key'] : []),
    ...(live && key && needsDsh && !dsh ? ['pinned_dsh_unavailable'] : [])
  ];
}

function main(argv) {
  const live = argv.includes('--live');
  check(argv.length === Number(live), 'Usage: node benchmarks/evaluation/live-smoke.cjs [--live]');
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  const parentModel = process.env.E2E_MODEL || 'deepseek-v4-pro';
  const directModel = process.env.E2E_DIRECT_MODEL || DEEPSEEK_DEFAULT_MODEL;
  check([parentModel, directModel].every(model => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(model)), 'Invalid DeepSeek model ID.');
  // On Windows DSH and the CLI resolve the source in its long spelling.
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'drs-v1-'));
  const artifacts = path.join(ROOT, 'e2e-artifacts', 'live-smoke', new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8));
  const safeText = text => key ? text.split(key).join('[redacted]') : text;
  const record = (file, text) => fs.writeFileSync(path.join(artifacts, file), safeText(text));
  try {
    const env = installEnvironment(scratch);
    const bytes = fs.readFileSync(SOURCE);
    const source = fixtureProof(bytes);
    fs.mkdirSync(artifacts, { recursive: true });
    const candidate = makeCandidate(artifacts, scratch, env);
    const dsh = live && key ? dshInvocation() : null;
    const installedDsh = dsh && child(dsh.command, [...dsh.prefix, '--version'], { env }).stdout?.trim();
    const commit = child('git', ['rev-parse', 'HEAD'], { cwd: ROOT, env }).stdout?.trim();
    const report = {
      schemaVersion: 1, mode: live ? 'live' : 'preflight', node: process.version, platform: process.platform,
      checkoutHead: /^[a-f0-9]{40}$/.test(commit) ? commit : null,
      candidate: { filename: path.basename(candidate.tarball), name: candidate.name, version: candidate.version,
        sha256: candidate.sha256, packageTreeSha256: candidate.packageTreeSha256 },
      source: { fixture: path.relative(ROOT, SOURCE), sha256: source.sha256, physicalLines: source.lines.length, requiredCitations },
      cases: CASES.map(item => {
        const needsDsh = item.host === 'dsh';
        const model = item.provider === 'dsh-managed' ? parentModel : directModel;
        const request = { ...item, model, origin: DEEPSEEK_ORIGIN, ...(needsDsh ? {
          parentProvider: PARENT_PROVIDER, parentModel, requiredDshVersion: DSH_VERSION
        } : {}) };
        const reasons = readiness({ live, key, needsDsh, dsh: installedDsh === DSH_VERSION });
        if (reasons.length) return { ...request, status: 'pending', reasons };
        try {
          const work = path.join(scratch, item.id);
          fs.mkdirSync(work);
          const input = path.join(work, INPUT);
          fs.writeFileSync(input, bytes, { flag: 'wx' });
          const { note, savedJson, proof } = (needsDsh ? runDsh : runCli)(candidate, {
            work: path.dirname(input), input, source, env, key, provider: item.provider, model, parentModel, dsh
          });
          check(hashSourceBytes(fs.readFileSync(input)) === source.sha256, 'The public source changed during the smoke run.');
          check(!note.includes(key) && !savedJson?.includes(key), 'The output could not be retained because it contained the runtime credential.');
          const artifact = item.id + '.md';
          record(artifact, note);
          const output = savedJson === undefined ? artifact : item.id + '.json';
          if (savedJson !== undefined) record(output, savedJson);
          return { ...request, status: 'passed', ...proof, noteArtifact: artifact,
            delivery: { ...proof.delivery, artifact: output }, ...(needsDsh ? { dshVersion: installedDsh } : {}) };
        } catch (error) {
          // Raw child output and session journals can contain private data.
          return { ...request, status: 'failed', reason: smokeFailure(error) };
        }
      })
    };
    record('report.json', JSON.stringify(report, null, 2) + '\n');
    for (const item of report.cases) console.log(item.id + ' ' + item.status + ' ' + (item.reason ?? item.reasons?.join(', ') ?? ''));
    console.log(path.relative(ROOT, path.join(artifacts, 'report.json')));
    if (report.cases.some(item => item.status === 'failed')) return 1;
    return live && report.cases.some(item => item.status === 'pending') ? 2 : 0;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof SmokeError ? error.message : 'Could not prepare the v1 smoke candidate.');
    process.exitCode = 1;
  }
}

module.exports = { attestInstall, fixtureProof, installEnvironment, makeCandidate, packageTreeSha256,
  readiness, runCli, runDsh, smokeFailure, verifyCliRun, verifyDshRun, verifyReading };
