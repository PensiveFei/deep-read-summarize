'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { refresh, readPage, run } = require('../.github/scripts/website-metrics.cjs');

const now = Date.parse('2026-12-19T04:00:00Z');
const day = 86400000;
const start = '2026-08-21';
const repo = 'PensiveFei/deep-read-summarize';
const github = { full_name: repo, stargazers_count: 95, forks_count: 9 };

function page(length = 119, stars = 94) {
  const data = { start, daily: Array(length).fill(2), stars, forks: 9, updated: '2026-12-18' };
  return 'head<script type="application/json" id="impact-data">' + JSON.stringify(data) + '</script>tail';
}

function series(length = 119) {
  const downloads = Array.from({ length: 365 }, (_, i) => ({
    day: new Date(Date.parse(start) + (length - 365 + i) * day).toISOString().slice(0, 10),
    downloads: 2,
  }));
  return { package: 'deep-read-summarize', start: downloads[0].day, end: downloads[364].day, downloads };
}

test('website: update stars, forks and the published UTC series together and ignore clock-only changes', () => {
  const npm = series(120);
  npm.downloads[364].downloads = 0; // zero is valid for a day npm explicitly published
  const next = refresh(page(), { ...github, forks_count: 10 }, npm, now);
  const { data } = readPage(next);
  assert.equal(data.stars, 95);
  assert.equal(data.forks, 10);
  assert.equal(data.updated, '2026-12-19');
  assert.equal(data.daily.length, 120);
  assert.equal(data.daily[119], 0);
  assert.equal(data.daily.reduce((a, b) => a + b), 238);
  assert.ok(next.startsWith('head<script') && next.endsWith('</script>tail'));
  assert.equal(refresh(next, { ...github, forks_count: 10 }, npm, now + day), next);
  assert.equal(refresh(page(119, 95), github, series(), now), page(119, 95));
});

test('website: preserve lifetime history outside the rolling window, reconcile corrections once', () => {
  const npm = series(600);
  npm.downloads[0].downloads = 3;
  const next = refresh(page(599), github, npm, now + 600 * day);
  const { data } = readPage(next);
  assert.equal(data.daily.length, 600);
  assert.equal(data.daily[234], 2);
  assert.equal(data.daily[235], 3);
  assert.equal(data.daily.reduce((a, b) => a + b), 1201);
  assert.equal(refresh(next, github, npm, now + 601 * day), next);
});

test('website: reject gaps, stale responses, wrong sources, malformed dates and missing counts', () => {
  for (const modify of [
    n => n.downloads.pop(),
    n => { n.downloads[350].day = n.downloads[349].day; },
    n => { n.downloads[364].downloads = -1; },
    n => { n.downloads[364].downloads = null; },
    n => { n.package = 'different'; },
    n => { n.end = '2026-12-19'; },
    n => { n.downloads.forEach(row => { row.downloads = 0; }); },
  ]) {
    const npm = series();
    modify(npm);
    assert.throws(() => refresh(page(), github, npm, now));
  }
  assert.throws(() => refresh(page(), github, series(118), now));
  assert.throws(() => refresh(page(), github, series(121), now));
  assert.throws(() => refresh(page(), github, series(600), now + 600 * day));
  assert.throws(() => refresh(page(), { ...github, stargazers_count: null }, series(), now));
  assert.throws(() => refresh(page() + page(), github, series(), now));
  assert.throws(() => refresh('other page', github, series(), now));
});

function fixture({ source = page(), live = source, fail = '', automatic = false, stuck = false } = {}) {
  const writes = [];
  async function request(url, options) {
    const auth = options.headers?.Authorization;
    if (url.startsWith('https://api.github.com/')) assert.equal(auth, 'Bearer test-only');
    else assert.equal(auth, undefined);
    const method = options.method || 'GET';
    const ok = !fail || !(method + ' ' + url).includes(fail);
    if (method !== 'GET') writes.push({ method, url, body: options.body && JSON.parse(options.body) });
    if (ok && method === 'PUT') {
      source = Buffer.from(JSON.parse(options.body).content, 'base64').toString();
      if (automatic) live = source;
    }
    if (ok && method === 'POST' && !stuck) live = source;
    const value = url.includes('api.npmjs.org') ? series()
      : method === 'PUT' ? { commit: { html_url: 'test-commit' } }
      : url.includes('/contents/') ? { content: Buffer.from(source).toString('base64'), sha: 'previous' }
      : github;
    return { ok, status: ok ? 200 : 503, json: async () => value, text: async () => live };
  }
  return { writes, execute: () => run('test-only', { request, now, log() {}, async wait() {} }) };
}

test('website: update only gh-pages/index.html with an optimistic SHA check, then request Pages', async () => {
  const f = fixture();
  await f.execute();
  assert.deepEqual(f.writes.map(w => w.method), ['PUT', 'POST']);
  assert.ok(f.writes[0].url.endsWith('/contents/index.html'));
  const body = f.writes[0].body;
  assert.equal(body.branch, 'gh-pages');
  assert.equal(body.sha, 'previous');
  assert.equal(readPage(Buffer.from(body.content, 'base64').toString()).data.stars, 95);
  assert.ok(f.writes[1].url.endsWith('/pages/builds'));
});

test('website: skip unchanged deployments and repair a missed build without another commit', async () => {
  const source = page(119, 95);
  const skip = fixture({ source });
  await skip.execute();
  assert.deepEqual(skip.writes, []);
  const repair = fixture({ source, live: page() });
  await repair.execute();
  assert.deepEqual(repair.writes.map(w => w.method), ['POST']);
});

test('website: avoid duplicate builds and fail if the expected data never goes live', async () => {
  const auto = fixture({ automatic: true });
  await auto.execute();
  assert.deepEqual(auto.writes.map(w => w.method), ['PUT']);
  const stale = fixture({ stuck: true });
  await assert.rejects(stale.execute, /did not publish/);
  assert.deepEqual(stale.writes.map(w => w.method), ['PUT', 'POST']);
});

test('website: an API failure preserves the snapshot and a failed write cannot deploy', async () => {
  const offline = fixture({ fail: 'api.npmjs.org' });
  await assert.rejects(offline.execute, /503/);
  assert.deepEqual(offline.writes, []);
  const conflict = fixture({ fail: 'PUT ' });
  await assert.rejects(conflict.execute, /503/);
  assert.deepEqual(conflict.writes.map(w => w.method), ['PUT']);
});
