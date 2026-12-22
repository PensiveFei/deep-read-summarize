'use strict';

// Three separate processes. The public article is data only. The model step
// never receives the repository token and the writer never receives the API key.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { createCliHostAdapter } = require('../../lib/hosts/cli');
const { createDeepSeekProvider, DEEPSEEK_ORIGIN } = require('../../lib/providers/deepseek');
const { read } = require('../../lib/core/read');
const { PATTERNS } = require('../../scripts/security-check');
const { version } = require('../../package.json');

const repo = 'PensiveFei/deep-read-summarize';
const home = 'https://github.com/' + repo;
const site = 'https://pensivefei.github.io/deep-read-summarize/';
const model = 'deepseek-flash';
const first = '2026-12-28';
const day = 86400000;
const dir = 'e2e-artifacts/weekly';
const indexPath = 'notes/weekly/index.json';
const readmePath = 'notes/README.md';
const json = data => JSON.stringify(data, null, 2) + '\n';
const load = path => JSON.parse(fs.readFileSync(path, 'utf8'));
const hash = text => createHash('sha256').update(text).digest('hex');
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const chinaDate = ms => iso(ms + 8 * 3600000);
const live = () => process.env.GITHUB_EVENT_NAME === 'schedule' && process.env.GITHUB_RUN_ATTEMPT === '1';
const sourcePath = item => item.ref + '/zh/' + item.slug + '.md';
const original = item => 'https://github.com/huggingface/blog/blob/' + sourcePath(item);
const notePath = item => 'weekly/' + item.date + '-' + item.slug + '.md';
const maxCalls = 5;
const outputCap = 4096;

function validItem(item) {
  assert.match(item.slug, /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/);
  assert.match(item.ref, /^[0-9a-f]{40}$/);
  for (const field of [item.topic, item.question]) {
    assert.match(field, /^[\p{L}\p{N} ，。、？！《》“”‘’（）·—+.-]{2,100}$/u);
  }
}

function validateIndex(index) {
  const seen = new Set();
  let last = '9999-12-31';
  for (const item of index) {
    validItem(item);
    assert.match(item.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(iso(Date.parse(item.date)), item.date);
    assert.ok(item.date < last && !seen.has(item.slug), 'Duplicate or unordered weekly note');
    seen.add(item.slug);
    last = item.date;
  }
}

// Each slot belongs to one Monday, even when a previous article failed review.
// Append to the queue. Never silently wrap around and pay for an earlier item.
function select(sources, index, date, scheduled) {
  validateIndex(index);
  sources.forEach(validItem);
  assert.equal(new Set(sources.map(x => x.slug)).size, sources.length, 'Duplicate source');
  const delta = (Date.parse(date) - Date.parse(first)) / (7 * day);
  if (scheduled) assert.ok(Number.isInteger(delta) && delta >= 0, 'Not a scheduled Monday in Shanghai');
  const position = Math.max(0, Math.ceil(delta));
  const item = sources[position];
  assert.ok(item, 'Weekly queue exhausted. Append new sources before the next run.');
  const target = iso(Date.parse(first) + position * 7 * day);
  if (scheduled && index.some(x => x.date === target || x.slug === item.slug)) return null;
  return { ...item, date: target };
}

function article(raw) {
  assert.ok(Buffer.byteLength(raw) <= 24576 && !raw.includes('\0'), 'Unexpected source');
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const end = lines.indexOf('---', 1);
  assert.ok(lines[0] === '---' && end > 1 && end < 80 && lines.length <= 800);
  const titleLine = lines.findIndex(line => line.startsWith('title:'));
  assert.ok(titleLine > 0 && titleLine < end && lines.slice(end + 1).join('').length >= 800);
  const title = lines[titleLine].slice(6).trim().replace(/^"(.*)"$/, '$1');
  assert.ok(title.length > 1 && title.length <= 120 && !/[<>\[\]]/.test(title));
  // Preserve physical line numbers, including the original title field.
  lines.fill('', 0, end + 1);
  lines[titleLine] = '# ' + title;
  return lines.join('\n');
}

function firstScheduledRun(runs, current) {
  // Fail closed if the API cannot confirm that this is the first run today.
  assert.ok(runs.total_count > 0 && runs.total_count === runs.workflow_runs.length);
  assert.ok(runs.workflow_runs.some(x => String(x.id) === current));
  return runs.workflow_runs.every(x => x.id >= Number(current));
}

async function prepare() {
  const scheduled = live();
  const date = chinaDate(Date.now());
  const since = new Date(Date.parse(date) - 8 * 3600000).toISOString();
  const runs = await api('actions/workflows/weekly-note.yml/runs?event=schedule&created=' + encodeURIComponent('>=' + since));
  assert.ok(Array.isArray(runs.workflow_runs), 'Cannot check previous scheduled runs');
  if (scheduled && !firstScheduledRun(runs, process.env.GITHUB_RUN_ID)) return console.log('Earlier scheduled run found. No repeat.');
  const item = select(load('notes/weekly/sources.json'), load(indexPath), date, scheduled);
  if (!item) return console.log('This issue or source is already published.');
  const res = await fetch('https://raw.githubusercontent.com/huggingface/blog/' + sourcePath(item),
    { redirect: 'error', signal: AbortSignal.timeout(25000) });
  assert.ok(res.ok, 'Source HTTP ' + res.status);
  const input = article(new TextDecoder('utf-8', { fatal: true }).decode(await res.arrayBuffer()));
  fs.mkdirSync('e2e-artifacts', { recursive: true });
  fs.mkdirSync(dir);
  fs.writeFileSync(dir + '/article.md', input);
  fs.writeFileSync(dir + '/item.json', json(item));
  console.log(item.date, item.slug, hash(input), scheduled ? 'ready' : 'preflight only');
}

async function generate(sourcePath, getApiKey, transport = fetch) {
  const started = Date.now();
  const control = { runId: randomUUID(), signal: new AbortController().signal,
    deadlineAtMs: started + 25 * 60000, now: Date.now, emit() {} };
  const adapter = createCliHostAdapter({ cwd: process.cwd(), format: 'json', stdout: process.stdout,
    permittedTarget: { mode: 'direct', origin: DEEPSEEK_ORIGIN } });
  let calls = 0;
  try {
    const { request, ports } = await adapter.open({ sourcePath, typeHint: 'blog', modelRef: model,
      options: { lengthMode: 'concise', minWords: 600, requireCitations: true, frontmatter: 'minimal',
        maxChunks: 1, readRetries: 0, maxRetries: 1, readConcurrency: 1 } }, control);
    const provider = createDeepSeekProvider({ model, maxOutputTokens: outputCap,
      authorizeModel: ports.authorizeModel, source: request.source, getApiKey,
      transport(url, init) {
        const body = JSON.parse(init.body);
        assert.equal(url, 'https://api.deepseek.com/chat/completions');
        assert.equal(body.model, model);
        assert.ok(body.max_tokens <= outputCap && Buffer.byteLength(init.body) <= 65536 && calls < maxCalls);
        calls++;
        return transport(url, init);
      }
    });
    const result = await read(request, ports, provider, control);
    return { result, calls, elapsedMs: Date.now() - started };
  } finally {
    adapter.dispose();
  }
}

function approved({ result: r, calls }, input) {
  if (r.status !== 'completed' || r.qualityPassed !== true || r.issues.length ||
      r.sourceStatus !== 'complete' || r.coverageComplete !== true || r.failedChunks.length ||
      r.citationVerification !== 'verified' || r.evidence.sourceSha256 !== hash(input) ||
      r.citations.length < 2 || r.citations.some(c => c.status !== 'verified' || !c.location) ||
      calls < 3 || calls > maxCalls || r.evidence.modelCalls.length !== calls ||
      !r.evidence.modelCalls.every(c => c.observation.route?.model === model)) return false;
  // Only publish plain, source-backed Markdown. No embeds, active links added by
  // the model, account mentions, bidirectional overrides, or local paths.
  const note = r.note;
  if (!/^---\n[\s\S]*?\n---\n/.test(note) || PATTERNS.some(([pattern]) => pattern.test(note)) ||
      /!\s*\[|<[/!?a-z]|[\u202a-\u202e\u2066-\u2069]|(?:^|\s)@[\w-]|(?:javascript|data|file):|^\s*\[[^\]]+\]:/im.test(note)) return false;
  for (const match of note.matchAll(/\]\s*\(([^)]*)\)/g)) {
    if (!/^https:\/\/(?:huggingface\.co|github\.com|arxiv\.org)\//.test(match[1]) || !input.includes(match[1])) return false;
  }
  return true;
}

async function runRead() {
  assert.ok(live() && process.env.DEEPSEEK_API_KEY, 'Live reads require a first scheduled attempt');
  if (!fs.existsSync(dir + '/item.json')) return;
  const input = fs.readFileSync(dir + '/article.md', 'utf8');
  const report = await generate(dir + '/article.md', () => process.env.DEEPSEEK_API_KEY);
  const passed = approved(report, input);
  fs.writeFileSync(dir + '/report.json', json({ ...report, item: load(dir + '/item.json'), passed }));
  console.log('Calls:', report.calls, 'status:', report.result.status, 'approved:', passed);
  assert.ok(passed, 'Held for review. See the report artifact. Do not repeat the paid read.');
}

function replaceBlock(text, body) {
  const start = '<!-- weekly:start -->', end = '<!-- weekly:end -->';
  assert.equal(text.split(start).length, 2);
  assert.equal(text.split(end).length, 2);
  assert.ok(text.indexOf(end) > text.indexOf(start));
  return text.slice(0, text.indexOf(start) + start.length) + '\n' + body + '\n' + text.slice(text.indexOf(end));
}

function catalog(readme, index) {
  validateIndex(index);
  const rows = index.map(x => '| ' + x.date + ' | [' + x.topic + '](' + notePath(x) + ') | ' + x.question +
    ' | [原文](' + original(x) + ') |');
  return replaceBlock(readme, ['| 日期 | 精读笔记 | 阅读问题 | 出处 |', '| --- | --- | --- | --- |', ...rows].join('\n'));
}

function shelf(index) {
  validateIndex(index);
  // The only HTML inputs are validated queue fields and ISO dates. Neither
  // generated Markdown nor source HTML may enter this block.
  return index.slice(0, 3).map(x =>
    '            <a class="weekly-entry" href="' + home + '/blob/main/notes/' + notePath(x) + '">' +
    '<time datetime="' + x.date + '">' + x.date + '</time>' +
    '<span><strong>' + x.topic + '</strong>' + x.question + '</span><b>阅读笔记 ↗</b></a>'
  ).join('\n');
}

function renderNote(item, report, runId, sha) {
  validItem(item);
  assert.match(runId, /^\d+$/);
  assert.match(sha, /^[0-9a-f]{40}$/);
  const { result: r, elapsedMs, calls } = report;
  const source = original(item);
  const links = [...new Set(r.citations.map(({ location: loc }) =>
    '[L' + loc.startLine + '](' + source + '#L' + loc.startLine + '-L' + loc.endLine + ')'))].join(' · ');
  const info = [
    '> **每周精读 · ' + item.date + '**　' + item.question,
    '>',
    '> [原文与署名](' + source + ') · [DeepRead Core ' + version + '](' + home + '/tree/' + sha + ') · ' +
      model + ' · ' + (elapsedMs / 1000).toFixed(1) + ' 秒 · [运行记录](' + home + '/actions/runs/' + runId + ')',
    '>',
    '> 正文覆盖完整，自动质检通过。' + r.citations.length + ' 条引文通过行号核验。' + links,
    '>',
    '> 本文由 AI 生成，未经过人工审校。耗时含本次精读、质检及可能的修订，共 ' + calls + ' 次模型请求，不含下载。'
  ].join('\n');
  const note = r.note.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\t+/gm, '    ').trim();
  const split = note.indexOf('\n---\n');
  assert.ok(split > 0);
  const meta = note.slice(0, split).replace(/^date: .*$/m, 'date: ' + item.date)
    .replace(/^sourceUrl: .*$/m, 'sourceUrl: "' + source + '"');
  return meta + '\nsourceSha256: "' + r.evidence.sourceSha256 + '"\n---\n\n' + info + '\n\n' +
    note.slice(split + 5).trim() + '\n\n[返回笔记馆](../README.md)\n';
}

async function api(path, method = 'GET', body) {
  const res = await fetch('https://api.github.com/repos/' + repo + '/' + path, {
    redirect: 'error', signal: AbortSignal.timeout(25000), method,
    headers: { Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  assert.ok(res.ok, path + ' HTTP ' + res.status);
  return res.status === 204 ? null : res.json();
}

const decode = file => Buffer.from(file.content, 'base64').toString('utf8');
async function commitNote(item, report, env, request = api) {
  const { GITHUB_RUN_ID: runId, GITHUB_SHA: sha } = env;
  const path = 'notes/' + notePath(item);
  const note = renderNote(item, report, runId, sha);
  const base = await request('git/commits/' + sha);
  const files = await Promise.all([readmePath, indexPath].map(p => request('contents/' + p + '?ref=' + sha)));
  const index = JSON.parse(decode(files[1]));
  index.unshift(item);
  const body = catalog(decode(files[0]), index);
  const entries = [[path, note], [readmePath, body], [indexPath, json(index)]];
  const tree = await request('git/trees', 'POST', { base_tree: base.tree.sha,
    tree: entries.map(([path, content]) => ({ path, content, type: 'blob', mode: '100644' })) });
  const commit = await request('git/commits', 'POST', { tree: tree.sha, parents: [sha],
    message: 'notes: ' + item.date + ' ' + item.topic });
  // A concurrent main update fails cleanly. Never force or write partial indexes.
  await request('git/refs/heads/main', 'PATCH', { sha: commit.sha, force: false });
  const saved = await request('contents/' + path + '?ref=main');
  assert.equal(hash(decode(saved)), hash(note));
  if (request === api) console.log('Published', home + '/blob/main/' + path);
}

async function syncSite(request = api, probe = fetch, pause = require('node:timers/promises').setTimeout) {
  const index = JSON.parse(decode(await request('contents/' + indexPath + '?ref=main')));
  if (!index.length) return;
  const html = shelf(index);
  const page = await request('contents/index.html?ref=gh-pages');
  const old = decode(page);
  const updated = replaceBlock(old, html);
  if (old !== updated) {
    await request('contents/index.html', 'PUT', { branch: 'gh-pages', sha: page.sha,
      message: 'site: sync weekly notes through ' + index[0].date,
      content: Buffer.from(updated).toString('base64') });
  }
  // GITHUB_TOKEN writes may not enqueue a Pages build. Confirm the live list,
  // including on a manual retry after successful publication to main.
  for (let attempt = 0; attempt < 12; attempt++) {
    if (attempt === 4) await request('pages/builds', 'POST');
    try {
      const res = await probe(site + '?library=' + Date.now(), { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (res.ok && (await res.text()).includes(html)) {
        if (request === api) console.log('Verified', site + '#library');
        return;
      }
    } catch { /* Retry the public read only. */ }
    await pause(15000);
  }
  throw Error('Waiting for Pages. Run the free sync, not another read.');
}

async function main(command) {
  const env = process.env;
  assert.ok(env.GITHUB_REPOSITORY === repo && env.GITHUB_REF === 'refs/heads/main');
  if (command === 'prepare') return prepare();
  if (command === 'read') return runRead();
  assert.ok(command === 'publish' && env.GH_TOKEN);
  if (live() && fs.existsSync(dir + '/report.json')) {
    const report = load(dir + '/report.json');
    assert.ok(approved(report, fs.readFileSync(dir + '/article.md', 'utf8')));
    await commitNote(report.item, report, env);
  }
  await syncSite();
}

if (require.main === module) main(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { firstScheduledRun, select, article, generate, approved, catalog, shelf, renderNote, commitNote, syncSite };
