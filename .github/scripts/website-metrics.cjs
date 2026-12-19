'use strict';

// Only edit the data block on gh-pages. The old blob SHA guards concurrent edits.
const repo = 'PensiveFei/deep-read-summarize';
const site = 'https://pensivefei.github.io/deep-read-summarize/';
const pkg = 'deep-read-summarize';
const marker = '<script type="application/json" id="impact-data">';
const day = 86400000;
const first = '2026-08-21';
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const count = n => Number.isSafeInteger(n) && n >= 0;

function readPage(html) {
  const pieces = html.split(marker);
  if (pieces.length !== 2 || !pieces[1].includes('</script>')) throw Error('Expected one impact-data block');
  const raw = pieces[1].split('</script>')[0];
  const data = JSON.parse(raw);
  if (data.start !== first || !Array.isArray(data.daily) || !data.daily.length || !data.daily.every(count)
      || !count(data.stars) || !count(data.forks) || iso(Date.parse(data.updated)) !== data.updated) {
    throw Error('Invalid existing snapshot');
  }
  return { raw, data };
}

function refresh(html, github, npm, now) {
  const { raw, data } = readPage(html);
  const { stargazers_count: stars, forks_count: forks } = github;
  if (github.full_name !== repo || !count(stars) || !count(forks)) throw Error('Invalid GitHub counts');

  // last-year ends on npm's last published day. A calendar query for yesterday
  // can return a placeholder zero before npm has actually processed the logs.
  const rows = npm.downloads;
  const start = Date.parse(npm.start);
  const offset = (start - Date.parse(first)) / day;
  if (npm.package !== pkg || !Array.isArray(rows) || rows.length !== 365 || !Number.isInteger(offset)
      || offset > data.daily.length || offset + rows.length < data.daily.length
      || npm.end !== iso(start + (rows.length - 1) * day) || npm.end >= iso(now)
      || !rows.every((row, i) => row.day === iso(start + i * day) && count(row.downloads))) {
    throw Error('Incomplete, stale or non-contiguous npm series');
  }
  // Preserve the published prefix outside npm's rolling window. Replace the
  // overlap so corrections are counted once, including across leap years.
  const daily = data.daily.slice(0, Math.max(0, offset))
    .concat(rows.slice(Math.max(0, -offset)).map(row => row.downloads));
  const total = daily.reduce((sum, n) => sum + n, 0);
  if (!count(total) || !total) throw Error('Invalid cumulative download count');
  if (data.stars === stars && data.forks === forks && daily.length === data.daily.length
      && daily.every((n, i) => n === data.daily[i])) return html;
  const next = { start: first, daily, stars, forks, updated: iso(now) };
  return html.replace(marker + raw, marker + JSON.stringify(next));
}

async function run(token, request = fetch, now = Date.now()) {
  if (!token) throw Error('Missing workflow token');
  async function get(url, options = {}) {
    const res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(25000), ...options });
    if (!res.ok) throw Error(url + ' returned ' + res.status);
    return res;
  }
  async function api(path, method = 'GET', body) {
    const res = await get('https://api.github.com/repos/' + repo + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  const [page, github, npm] = await Promise.all([
    api('/contents/index.html?ref=gh-pages'),
    api(''),
    get('https://api.npmjs.org/downloads/range/last-year/' + pkg).then(r => r.json()),
  ]);
  const html = Buffer.from(page.content, 'base64').toString('utf8');
  const next = refresh(html, github, npm, now);
  const { data, raw } = readPage(next);
  console.log('GitHub stars %d, forks %d. npm through %s: %d downloads.',
    data.stars, data.forks, npm.end, data.daily.reduce((a, b) => a + b, 0));
  const live = async () => readPage(await (await get(site + '?stats=' + page.sha, { cache: 'no-store' })).text()).raw;
  if (html !== next) {
    const saved = await api('/contents/index.html', 'PUT', {
      branch: 'gh-pages', sha: page.sha, message: 'site: refresh GitHub and npm metrics',
      content: Buffer.from(next).toString('base64'),
    });
    console.log('Saved ' + saved.commit.html_url);
  } else if (await live() === raw) {
    console.log('Published data unchanged. No commit or deployment needed.');
    return;
  } else {
    console.log('Retrying a previously unpublished snapshot.');
  }

  // Commits made by GITHUB_TOKEN do not start a branch-based Pages build.
  await api('/pages/builds', 'POST');
  console.log('Requested a Pages build.');
}

if (require.main === module) {
  run(process.env.GH_TOKEN).catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
module.exports = { refresh, readPage, run };
