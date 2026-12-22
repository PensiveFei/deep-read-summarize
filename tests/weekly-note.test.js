'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {
  firstScheduledRun, select, article, generate, approved, catalog, shelf, renderNote, commitNote, syncSite
} = require('../.github/scripts/weekly-note.cjs');
const sources = require('../notes/weekly/sources.json');
const first = select(sources, [], '2026-12-28', true);
const marker = '<!-- weekly:start -->\nold\n<!-- weekly:end -->';
const encoded = text => ({ content: Buffer.from(text).toString('base64') });

test('weekly: no wrapping, duplicate dates, duplicate sources or second paid launch', () => {
  assert.equal(first.slug, 'open-llm-leaderboard-drop');
  assert.equal(select(sources, [], '2026-12-22', false).date, first.date);
  assert.equal(select(sources, [first], first.date, true), null);
  assert.equal(select(sources, [first], '2027-01-04', true).slug, sources[1].slug);
  assert.throws(() => select(sources, [], '2026-12-29', true));
  assert.throws(() => select([sources[0]], [], '2027-01-04', true));
  assert.throws(() => select([sources[0], sources[0]], [], first.date, true));
  assert.throws(() => select([{ ...sources[0], slug: '../private' }], [], first.date, true));
  assert.throws(() => shelf([{ ...first, topic: '<script>' }]));
  const runs = { total_count: 2, workflow_runs: [{ id: 84 }, { id: 74 }] };
  assert.ok(firstScheduledRun(runs, '74'));
  assert.equal(firstScheduledRun(runs, '84'), false);
  assert.throws(() => firstScheduledRun(runs, '98'));
  const wf = fs.readFileSync(path.join(__dirname, '../.github/workflows/weekly-note.yml'), 'utf8');
  assert.match(wf, /cron: '37 22 \* \* 0'/);
  assert.match(wf, /if: github.event_name == 'schedule' && github.run_attempt == '1'\s+env:\s+DEEPSEEK_API_KEY:/);
  assert.doesNotMatch(wf, /pull_request/);
});

test('weekly: preserve source line numbers and reject truncated or oversized inputs', () => {
  const payload = '用第一手材料核对数字和条件。'.repeat(80);
  const source = ['---', 'title: "标题"', 'authors:', '  - user: someone', '---', '', payload].join('\r\n');
  assert.deepEqual(article(source).split('\n'), ['', '# 标题', '', '', '', '', payload]);
  assert.throws(() => article(source.slice(0, 88)));
  assert.throws(() => article(source + payload.repeat(9)));
});

test('weekly: real Core, host and provider with offline transport, publication and fail-closed checks', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const title = '不同分组的比较';
  const fact = '比较两组时，需要同时核对每组的样本量与测量条件。';
  const input = '# ' + title + '\n' + fact + '\n' + fact.repeat(50);
  const file = path.join(folder, 'article.md');
  fs.writeFileSync(file, input);
  const draft = ['# ' + title, '> ' + fact, '## 1. 概述', fact.repeat(14), '## 2. 结构拆解', fact.repeat(16),
    '## 3. 关键概念与术语表', '| 概念 | 含义 |', '| --- | --- |', '| 样本量 | 每组的样本数 |',
    '## 4. 关键引用', '> “' + title + '”（原文第 1 行）', '> “' + fact + '”（原文第 2 行）'].join('\n');
  const review = {
    sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true,
    languageConsistent: true, issues: [],
    chunkChecks: [{ chunkId: '1', startLine: 1, endLine: 3, sourceExcerpt: '# ' + title, covered: true }],
    citationChecks: [title, fact].map((quote, i) => ({ chunkId: '1', quote, sourceQuote: quote, verified: true,
      location: 'L' + (i + 1), startLine: i + 1, endLine: i + 1 }))
  };
  function transport(replies) {
    return async (url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(url, 'https://api.deepseek.com/chat/completions');
      assert.equal(body.model, 'deepseek-flash');
      assert.equal(init.redirect, 'error');
      assert.ok(body.max_tokens <= 4096);
      return { ok: true, status: 200, bodyUsed: true, json: async () => ({
        model: body.model, choices: [{ finish_reason: 'stop', message: { content: replies.shift() } }]
      }) };
    };
  }
  const fake = () => 'offline-only';
  const report = await generate(file, fake, transport([fact, draft, JSON.stringify(review)]));
  assert.equal(report.calls, 3, JSON.stringify(report.result.issues));
  assert.ok(approved(report, input), JSON.stringify(report.result.issues));
  assert.equal(approved(report, input + '!'), false);
  for (const patch of [{ qualityPassed: false }, { sourceStatus: 'partial' }, { coverageComplete: false },
    { citationVerification: 'unverified' }, { failedChunks: ['1'] }, { citations: [] },
    { note: report.result.note + '\n![tracking](https://example.org)' }]) {
    assert.equal(approved({ ...report, result: { ...report.result, ...patch } }, input), false);
  }
  const failed = JSON.stringify({ ...review, coverage: false });
  const held = await generate(file, fake, transport([fact, draft, failed, draft, failed]));
  assert.equal(held.calls, 5);
  assert.equal(approved(held, input), false);

  const sha = 'a'.repeat(40), runId = '900';
  const note = renderNote(first, report, runId, sha);
  assert.match(note, /sourceUrl: "https:\/\/github.com\/huggingface\/blog\/blob\//);
  assert.match(note, /自动质检通过/);
  assert.match(note, /#L2-L2/);
  const writes = [];
  await commitNote(first, report, { GITHUB_RUN_ID: runId, GITHUB_SHA: sha }, async (route, method, body) => {
    if (method) {
      writes.push([route, body]);
      return { sha: 'b'.repeat(40) };
    }
    if (route.startsWith('git/commits/')) return { tree: { sha: 'base' } };
    if (route.startsWith('contents/notes/README.md')) return encoded(marker);
    if (route.includes('index.json')) return encoded('[]');
    return encoded(note);
  });
  assert.equal(writes[0][1].base_tree, 'base');
  assert.deepEqual(writes[0][1].tree.map(row => row.path), ['notes/weekly/2026-12-28-open-llm-leaderboard-drop.md',
    'notes/README.md', 'notes/weekly/index.json']);
  assert.deepEqual(writes[1][1].parents, [sha]);
  assert.equal(writes[2][0], 'git/refs/heads/main');
  assert.equal(writes[2][1].force, false);
});

test('weekly: only replace marked areas, retain metrics and historical links, repair Pages without generation', async () => {
  const index = [first];
  const readme = 'start\n' + marker + '\nold samples';
  assert.match(catalog(readme, index), /weekly\/2026-12-28-open-llm-leaderboard-drop\.md/);
  assert.ok(catalog(readme, index).endsWith('old samples'));
  assert.throws(() => catalog(readme + marker, index));
  assert.throws(() => catalog('no markers', index));
  const prefix = '<div>impact-data</div>\n', suffix = '\n<a href="v0.9.1">original</a>';
  let page = prefix + marker + suffix;
  let saves = 0, builds = 0;
  async function request(route, method, body) {
    if (route.startsWith('contents/notes/')) return encoded(JSON.stringify(index));
    if (route === 'pages/builds') { builds++; return {}; }
    if (method === 'PUT') {
      saves++;
      assert.equal(body.sha, 'latest');
      assert.equal(body.branch, 'gh-pages');
      page = Buffer.from(body.content, 'base64').toString('utf8');
    }
    return { ...encoded(page), sha: 'latest' };
  }
  const probe = async () => ({ ok: true, text: async () => builds ? page : 'outdated' });
  for (let i = 0; i < 2; i++) await syncSite(request, probe, async () => {});
  assert.equal(saves, 1);
  assert.equal(builds, 1);
  assert.ok(page.startsWith(prefix) && page.endsWith(suffix));
  assert.ok(page.includes(shelf(index)));
});
