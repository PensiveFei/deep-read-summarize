'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { loadCorpus } = require('../benchmarks/quality/score');
const { body, loadRun, prepare, render, score } = require('../benchmarks/evaluation/review.cjs');

const { corpus, digest } = loadCorpus();
const sha = text => createHash('sha256').update(text).digest('hex');
const first = corpus.cases[0];

function mock(mode) {
  const meta = { mode, model: 'fixture', host: 'fixture', dshVersion: 'fixture', settings: {}, sha256: sha(mode), corpusSha256: digest };
  const results = {};
  for (const c of corpus.cases) {
    const sourceSha256 = sha(c.source.join('\n') + '\n');
    const note = '---\nstatus: 待核验\n---\n> 来源状态：部分\n\n> **质量提示**\n>\n> generated\n\n# ' +
      c.title + '\n' + (mode === 'baseline' ? 'X' : 'Y') + '</script>\n*笔记整理于 2026-01-01*';
    results[c.id] = { ok: true, kind: c.type, note, qualityEvidence: { sourceSha256 } };
  }
  return { meta, results };
}

test('offline review masks metadata, preserves content, escapes HTML and balances pairs', () => {
  const runs = [mock('baseline'), mock('managed')];
  const data = prepare(runs, corpus, digest);
  const page = render(data);
  assert.equal(data.rows.length, 32);
  assert.equal(data.rows.filter(r => r.slot === 'A' && r.text.includes('X</script>')).length, 8);
  assert.equal(page.includes('X</script>'), false);
  assert.equal(page.includes('待核验'), false);
  assert.equal(page.includes('笔记整理于'), false);
  assert.equal(page.includes(runs[0].meta.sha256), false);
  assert.equal(body('> **质量提示**\n> issues\n\n> 来源状态：完整\n\n# Example'), '# Example');
  runs[1].meta.model = 'unmatched';
  assert.throws(() => prepare(runs, corpus, digest), /Mismatched model/);
  assert.equal(prepare([mock('direct')], corpus, digest).rows.length, 16);
});

test('review hides serialized headers after notices while retaining the hash of the raw delivery', () => {
  const run = mock('direct');
  const note = '---\ntitle: "Test"\ncreated: 2026-01-01\nstatus: 已完成\n---\n# Test\n原文\n*笔记整理于 2026-01-01*';
  const raw = '> **质量提示**\n> issues\n\n> 来源状态：完整\n\n' + JSON.stringify(note).slice(1);
  run.results[first.id].note = raw;
  const row = prepare([run], corpus, digest).rows[0];
  assert.equal(row.text, '# Test\n原文');
  assert.equal(row.hash, sha(raw));
  assert.throws(() => body(raw.slice(0, -1)), /Unmasked/);
});

test('a leading rule cannot expose a fenced note header, warnings or creation date in a blind comparison', () => {
  const fence = '\x60'.repeat(3);
  const raw = ['---', '', fence + 'markdown', '---', '', '> **质量提示**', '> issues', '',
    '> 来源状态：完整', '', 'title: "Test"', 'status: 已完成', 'created: 2026-01-01', '---', '# Test',
    '原文', '*笔记整理于 2026-01-01*', fence].join('\n');
  assert.equal(body(raw), '# Test\n原文');
  assert.throws(() => body(raw.slice(0, -3)), /Unmasked/);
});

test('a body mistaken for YAML stays reviewable without exposing footer notices or changing its hash', () => {
  const run = mock('direct');
  const visible = '# 《Sample》深度精读笔记\n> Summary\n\n## 1. 概述\nA\n## 2. 结构\nB\n## 3. 术语\nC\n## 4. 引用\nD\n---';
  const raw = '--- \n' + visible + '\n\n> **质量提示：本笔记未通过检查，请对照原文复核。**\n>\n> - private\n\n' +
    '> 来源状态：完整\n\n*笔记整理于 2026-01-01*';
  run.results[first.id].note = raw;
  const row = prepare([run], corpus, digest).rows[0];
  assert.equal(row.text, visible);
  assert.equal(row.hash, sha(raw));
  assert.equal(body(raw.replace(/\n/g, '\r\n')), visible);
  for (const bad of [raw.replace('## 2.', 'title: "unmasked"\n## 2.'), raw.replace('## 2.', '---\n## 2.'),
    raw.replace('> - private', 'private'), raw + '\nextra']) {
    assert.throws(() => body(bad), /Unmasked/);
  }
});

test('review scoring ignores drafts, binds hashes and resolves the original randomized order', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const write = (name, value) => fs.writeFileSync(name, JSON.stringify(value));
  const dirs = ['baseline', 'managed'].map(mode => {
    const dir = path.join(tmp, mode);
    fs.mkdirSync(dir);
    const { meta, results } = mock(mode);
    write(path.join(dir, 'run.json'), meta);
    const receipts = corpus.cases.map(c => {
      const result = results[c.id];
      write(path.join(dir, c.id + '.json'), result);
      return { id: c.id, sourceSha256: result.qualityEvidence.sourceSha256, noteSha256: sha(result.note) };
    });
    write(path.join(dir, 'receipts.json'), receipts);
    return dir;
  });
  const page = path.join(tmp, 'form.html');
  const output = path.join(tmp, 'progress.json');
  const script = require.resolve('../benchmarks/evaluation/review.cjs');
  const run = (...args) => execFileSync(process.execPath, [script, ...args, page, ...dirs], { encoding: 'utf8' });
  run();
  const data = JSON.parse(fs.readFileSync(page, 'utf8').match(/id="data">([^<]+)<\/script>/)[1]);
  const progress = { batch: data.batch, reviews: data.rows.map(r =>
    ({ caseId: r.id, slot: r.slot, noteSha256: r.hash, reviewerType: 'pending' })) };
  const draft = progress.reviews[0];
  draft.facts = Object.fromEntries(first.facts.map(f => [f.id, 'covered']));
  draft.claims = [{ text: 'fixture', status: 'unclear' }];
  write(output, progress);
  assert.deepEqual(JSON.parse(run(output)).map(r => r.facts.reviewedCases), [0, 0]);
  Object.assign(draft, { reviewerType: 'human', confirmedAt: new Date().toISOString(), claimsComplete: true });
  write(output, progress);
  const lane = data.rows[0].text.includes('X</script>') ? 0 : 1;
  const scored = JSON.parse(run(output));
  assert.equal(scored[lane].claims.reviewedCases, 1);
  assert.equal(scored[1 - lane].claims.reviewedCases, 0);
  draft.noteSha256 = 'crossed';
  assert.throws(() => score(data, progress, [mock('baseline'), mock('managed')], corpus, digest));
  write(path.join(dirs[0], first.id + '.json'), { ...mock('baseline').results[first.id], note: 'changed' });
  assert.throws(() => loadRun(dirs[0], 'baseline', corpus, digest));
});
