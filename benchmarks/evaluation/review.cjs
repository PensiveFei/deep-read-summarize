'use strict';

// Offline reader for the JSON receipts captured by live-quality.cjs. No keys,
// chat sessions or reviewer identities are needed to prepare a blank form.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomInt } = require('node:crypto');
const { loadCorpus, buildReport } = require('../quality/score');
const { decodeSerializedDraft, unwrapRuledDraft } = require('../../lib/core/note');
const sha = s => createHash('sha256').update(s).digest('hex');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));

function body(note) {
  // Only normalize the view. Hash and score the original delivery, even
  // when a failed generation serialized the entire template on one line.
  const header = /^\s*---[ \t]*\n[\s\S]*?\n---[ \t]*\n/;
  const notices = /^(?:(?:> \*\*质量提示[^\n]*\n(?:>[^\n]*\n)*|> 来源(?:状态|限制|范围)[^\n]*\n)\s*)+/;
  // Older deliveries inserted notices just inside the first fenced YAML
  // delimiter. Unwrap before deciding which two delimiters bound metadata.
  const view = unwrapRuledDraft(note.replace(/\r\n?/g, '\n'));
  // Some archived failures treated a body between two Markdown rules as
  // YAML and put the warnings immediately above the date. Keep the body
  // verbatim for review. Reject ambiguous boundaries or leftover metadata.
  const start = /^---[ \t]*\n(?=# 《[^\n]+》深度精读笔记\n+> \S[^\n]*\n+## 1\. \S)/.exec(view);
  if (start) {
    const text = view.slice(start[0].length);
    const rule = /^---[ \t]*$/m.exec(text);
    assert(rule, 'Unmasked note header');
    const end = rule.index + rule[0].length;
    const tail = text.slice(end).trim();
    assert(tail.startsWith('> **质量提示') &&
      /^\*笔记整理于 \d{4}-\d{2}-\d{2}\*$/.test(tail.replace(notices, '')), 'Unmasked note header');
    const visible = text.slice(0, end).trimEnd();
    assert(!/^[ \t]*(?:> \*\*质量提示|> 来源(?:状态|范围|限制)|[a-z][\w-]*:)/im.test(visible), 'Unmasked note header');
    return visible;
  }
  const unmasked = view.replace(header, '').trim().replace(notices, '');
  const content = decodeSerializedDraft(unmasked).replace(header, '')
    .replace(/^\*笔记整理于 [\d-]+\*\s*$/m, '').trim();
  assert(content && !/^(?:> \*\*质量提示|> 来源状态：|status: (?:待核验|已完成)|"?---\\ntitle:)/m.test(content), 'Unmasked note header');
  return content;
}

function loadRun(folder, mode, corpus, digest) {
  const meta = read(path.join(folder, 'run.json'));
  assert.equal(meta.corpusSha256, digest);
  assert.equal(meta.mode, mode);
  assert.match(meta.sha256, /^[a-f0-9]{64}$/);
  const receipts = read(path.join(folder, 'receipts.json'));
  const results = {};
  assert.equal(new Set(receipts.map(r => r.id)).size, receipts.length);
  for (const item of corpus.cases) {
    assert.match(item.id, /^[a-z]+-[rs]\d+$/);
    const file = path.join(folder, item.id + '.json');
    const receipt = receipts.find(r => r.id === item.id);
    if (!receipt?.noteSha256) {
      assert(!fs.existsSync(file), 'Unbound result');
      continue;
    }
    const result = read(file);
    assert.equal(result.ok, true);
    assert.equal(result.kind, item.type);
    assert.equal(receipt.sourceSha256, sha(item.source.join('\n') + '\n'));
    assert.equal(receipt.noteSha256, sha(result.note));
    if (mode !== 'baseline') assert.equal(result.qualityEvidence.sourceSha256, receipt.sourceSha256);
    results[item.id] = result;
  }
  return { meta, results };
}

function batchId(digest, rows) {
  return sha(JSON.stringify([digest, rows.map(r => [r.id, r.slot, r.hash])]));
}

function prepare(runs, corpus, digest) {
  const blind = runs.length === 2;
  if (blind) {
    for (const k of ['host', 'dshVersion', 'model', 'modelRevision', 'settings']) {
      assert.deepEqual(runs[0].meta[k], runs[1].meta[k], 'Mismatched ' + k);
    }
    assert.notEqual(runs[0].meta.sha256, runs[1].meta.sha256);
  }
  const items = corpus.cases.filter(item => runs.every(run => run.results[item.id]));
  assert(items.length, 'No common results');
  const order = items.map((_, i) => i % 2);
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const rows = [];
  items.forEach(({ id, source, title, attribution, facts }, i) => {
    const pair = blind && order[i] ? runs.slice().reverse() : runs;
    pair.forEach((run, n) => {
      const note = run.results[id].note;
      rows.push({ id, slot: blind ? 'AB'[n] : '', title, attribution, facts, source,
        text: body(note), hash: sha(note) });
    });
  });
  return { blind, rows, missing: corpus.cases.length - items.length, digest,
    batch: batchId(digest, rows) };
}

function render(data) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  return fs.readFileSync(path.join(__dirname, 'review.html'), 'utf8').replace('__PAYLOAD__', () => json);
}

function score(data, progress, runs, corpus, digest) {
  assert.equal(progress.batch, data.batch);
  assert.equal(progress.reviews.length, data.rows.length);
  const reviews = runs.map(() => ({}));
  const assigned = new Set();
  data.rows.forEach((row, i) => {
    const d = progress.reviews[i];
    assert.deepEqual([d.caseId, d.slot, d.noteSha256], [row.id, row.slot, row.hash]);
    const lane = runs.findIndex((run, n) => !assigned.has(n + row.id) && sha(run.results[row.id].note) === row.hash);
    assert(lane >= 0, 'Unmatched note');
    assigned.add(lane + row.id);
    if (d.reviewerType === 'pending') return;
    assert.equal(d.reviewerType, 'human');
    assert(d.claimsComplete === true && d.confirmedAt && Number.isFinite(Date.parse(d.confirmedAt)));
    assert(row.facts.every(f => ['covered', 'missing', 'unclear'].includes(d.facts[f.id])));
    assert(Array.isArray(d.claims) && d.claims.length && d.claims.every(c =>
      typeof c.text === 'string' && c.text.trim() && ['supported', 'unsupported', 'unclear'].includes(c.status)));
    reviews[lane][row.id] = d;
  });
  return runs.map((run, n) => buildReport(corpus, digest, run.results, reviews[n], run.meta));
}

function main(argv) {
  const [out, ...dirs] = argv;
  const scoring = out?.endsWith('.json');
  const page = scoring ? dirs.shift() : out;
  assert(page?.endsWith('.html') && [1, 2].includes(dirs.length),
    'Usage: node review.cjs [export.json] page.html DIRECT | BASELINE MANAGED');
  const { corpus, digest } = loadCorpus();
  const modes = dirs.length === 2 ? ['baseline', 'managed'] : ['direct'];
  const runs = dirs.map((dir, n) => loadRun(dir, modes[n], corpus, digest));
  const data = prepare(runs, corpus, digest);
  if (!scoring) {
    fs.writeFileSync(page, render(data), { flag: 'wx' });
    console.log(data.rows.length, 'notes,', data.missing, 'unavailable cases');
    return;
  }
  // The original page binds each randomized slot to its exact note. Never
  // execute imported HTML. Reconstruct the same order from the receipts.
  const match = fs.readFileSync(page, 'utf8').match(/<script type="application\/json" id="data">([^<]+)<\/script>/);
  assert(match, 'Missing batch data');
  const original = JSON.parse(match[1]);
  assert.equal(original.digest, digest);
  assert.equal(original.rows.length, data.rows.length);
  original.rows.forEach((row, i) => {
    const target = data.rows[i];
    if (row.hash !== target.hash && data.blind && i % 2 === 0) {
      const other = data.rows[i + 1];
      data.rows[i] = { ...other, slot: 'A' };
      data.rows[i + 1] = { ...target, slot: 'B' };
    }
  });
  data.batch = batchId(digest, data.rows);
  assert.deepEqual(JSON.parse(JSON.stringify(data)), original, 'Page and receipts differ');
  console.log(JSON.stringify(score(data, read(out), runs, corpus, digest), null, 2));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { body, loadRun, prepare, render, score };
