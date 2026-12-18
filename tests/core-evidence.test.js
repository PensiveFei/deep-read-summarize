'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const note = require('../lib/core/note');
const evidence = require('../lib/core/evidence');
const hostProof = require('../lib/source-proof');
const { createLocalSource } = require('../lib/hosts/local-source');
const { normalizeWorkflowOptions } = require('../lib/options');
const { scoreCase } = require('../benchmarks/quality/score');

function markdown(citations, newline = '\n') {
  return ['---', 'title: "Evidence fixture"', '---', '# Evidence fixture', '',
    '## 1. Overview', 'Topic.', '## 2. Structure', 'Argument.', '## 3. Concepts', 'Term.',
    '## 4. Citations', ...citations].join(newline);
}

function record(quote, sourceQuote, startLine, endLine = startLine) {
  return { quote, sourceQuote, startLine, endLine, verified: true };
}

function verifyTogether(lines, document, checks, { repo = false, expected, reason } = {}) {
  const qualityEvidence = { citationChecks: checks };
  const textSource = repo ? 'repository-files' : 'manual';
  const structure = note.checkNoteStructure(document, { minWords: 1, fastMode: true });
  const candidate = evidence.createCitationCandidate(structure, qualityEvidence, { requireCitations: true, textSource });
  const core = evidence.reviewCitationEvidence(lines, candidate);
  assert.equal(core.status, expected);
  const runtime = hostProof.verifyCitations({ lines }, candidate);
  assert.deepEqual(runtime, { status: expected, checked: expected === 'verified' ? 1 : 0, ...(reason ? { reason } : {}) });

  const item = { id: repo ? 'repo-s01' : 'web-s01', type: repo ? 'repo' : 'web', source: lines, quotes: [] };
  // A result cannot change the trusted corpus coordinate system.
  const offline = scoreCase(item, { note: document, qualityEvidence, textSource: 'repository-files' });
  assert.deepEqual(offline.citations, {
    total: 1, verified: Number(expected === 'verified'), mismatch: Number(expected === 'mismatch'),
    unverified: Number(expected === 'unverified')
  });
  return core.quoteResults[0];
}

test('video proof accepts continuous speech across cue prefixes only within the declared range', () => {
  const lines = ['[00:02:10] This model', '[00:02:14] uses 12 tokens.', '[00:02:16] End.'];
  const quote = 'This model uses 12 tokens.';
  function verify({ kind = 'video', start = 1, end = 2, value = quote, source = lines } = {}) {
    const checked = note.checkNoteStructure(markdown(['> “' + value + '”（第 ' + start + '–' + end + ' 行）']), { fastMode: true });
    const candidate = evidence.createCitationCandidate(checked, { citationChecks: [record(value, value, 1, 2)] },
      { requireCitations: true, kind });
    return hostProof.verifyCitations({ lines: source }, candidate).status;
  }
  assert.equal(verify(), 'verified');
  assert.equal(verify({ value: lines.slice(0, 2).join(' ') }), 'verified');
  assert.equal(verify({ kind: 'paper' }), 'mismatch');
  assert.equal(verify({ end: 1 }), 'mismatch');
  assert.equal(verify({ start: 2 }), 'mismatch');
  assert.equal(verify({ value: quote.replace('12', '13') }), 'mismatch');
  assert.equal(verify({ source: [lines[0], 'uses [00:02:14] 12 tokens.'] }), 'mismatch');
  assert.equal(verify({ source: [lines[0], '[00:99:14] uses 12 tokens.'] }), 'mismatch');
});

test('offline scoring accepts cue prefixes only for a video in the trusted corpus', () => {
  const quote = 'Both lines.';
  const source = ['[00:00:03] Both', '[00:00:08] lines.'];
  const result = { kind: 'video', note: markdown(['> “Both lines.”（第 1–2 行）']),
    qualityEvidence: { citationChecks: [record(quote, quote, 1, 2)] } };
  const score = type => scoreCase({ type, source, id: type + '-s01', quotes: [] }, result).citations;
  assert.equal(score('video').verified, 1);
  assert.equal(score('paper').mismatch, 1);
});

test('video chunk excerpts use the same cue rule across batches and cannot escape their assigned block', () => {
  const lines = [...Array(255).fill('Intro.'), '[01:00:00] First', '[01:00:02] second.', '[01:00:05] Next.'];
  const verify = (kind, excerpt) => hostProof.verifyChunkExcerpts({ lines }, [{ id: 1, startLine: 1, endLine: 257 }],
    [{ chunkId: 1, startLine: 1, endLine: 257, covered: true, sourceExcerpt: excerpt }], kind).verified;
  assert.equal(verify('video', 'First second.'), true);
  assert.equal(verify('video', 'First [01:00:02] second.'), true);
  assert.equal(verify('paper', 'First second.'), false);
  assert.equal(verify('video', 'second. Next.'), false);
});

test('Core, runtime and offline scoring agree on an exact citation and a wrong text line', () => {
  const quote = '绝不以猜测代替证据';
  const lines = ['引言', '作者写道：' + quote + '。', '结语'];
  const checks = [record(quote, lines[1], 2)];
  const report = verifyTogether(lines, markdown(['“' + quote + '”（原文第 2 行）']), checks, { expected: 'verified' });
  assert.deepEqual(report.citations, [{ quote, location: { startLine: 2, endLine: 2 }, status: 'verified' }]);
  verifyTogether(lines, markdown(['“' + quote + '”（原文第 3 行）']), checks,
    { expected: 'mismatch', reason: 'note_line_mismatch' });
});

test('section names after a physical line number do not hide an incorrect location', () => {
  const quote = 'The result was unchanged.';
  const lines = ['Introduction', quote, 'Discussion'];
  const checks = [record(quote, quote, 2)];
  for (const entry of ['> “' + quote + '”（第 2–2 行；Results, experiment 1）', '> ' + quote + ' (line 2; Abstract)']) {
    const report = verifyTogether(lines, markdown([entry]), checks, { expected: 'verified' });
    assert.deepEqual(report.citations, [{ quote, location: { startLine: 2, endLine: 2 }, status: 'verified' }]);
  }
  verifyTogether(lines, markdown(['> “' + quote + '”（第 3 行；Results）']), checks,
    { expected: 'mismatch', reason: 'note_line_mismatch' });
});

test('paper and video citations reject changes even when the reviewer endorses the new wording', () => {
  for (const kind of ['paper', 'video']) {
    const quote = 'Score: 56.5 percent.';
    const lines = kind === 'paper' ? ['Intro', 'Score: 56.5', 'percent.'] :
      ['Intro', '[00:01:10] Score: 56.5', '[00:01:12] percent.'];
    function verify(text = quote, range = '2–3', checks = [record(text, text, 2, 3)], source = lines) {
      const doc = markdown(['> “' + text + '”（第 ' + range + ' 行；Results）']);
      const shape = note.checkNoteStructure(doc, { minWords: 1, fastMode: true });
      const candidate = evidence.createCitationCandidate(shape, { citationChecks: checks }, { requireCitations: true, kind });
      return hostProof.verifyCitations({ lines: source }, candidate).status;
    }
    assert.equal(verify(), 'verified');
    assert.equal(verify('Score: 58.1 percent.'), 'mismatch');
    assert.equal(verify('Not ' + quote), 'mismatch');
    assert.equal(verify(quote, '2'), 'mismatch');
    assert.equal(verify(quote, '2–3', []), 'unverified');
    assert.equal(verify(quote, '2–3', [record(quote, quote, 2)]), 'mismatch');
    assert.equal(verify(quote, '2–3', [record(quote, 'Invented ' + quote, 2, 3)]), 'mismatch');
    assert.equal(verify(quote, '2–3', [{ ...record(quote, quote, 2, 3), verified: false }]), 'unverified');
    assert.equal(verify(quote, '2–3', undefined, [lines[0], lines[1], 'points.']), 'mismatch');
  }
});

test('each occurrence of a repeated quote needs matching evidence at its own line', () => {
  const quote = '同一句话';
  const lines = ['甲：“同一句话”。', '过渡', '乙：“同一句话”。'];
  const text = markdown(['“同一句话”（第 1 行）', '“同一句话”（第 3 行）']);
  const first = record(quote, lines[0], 1, 3);
  const unsupported = verifyTogether(lines, text, [first], { expected: 'mismatch', reason: 'note_line_mismatch' });
  assert.deepEqual(unsupported.citations, [
    { quote, location: { startLine: 1, endLine: 1 }, status: 'verified' },
    { quote, location: { startLine: 3, endLine: 3 }, status: 'mismatch' }
  ]);
  verifyTogether(lines, text, [first, record(quote, lines[2], 3)], { expected: 'verified' });
});

test('line prefixes and ranges bind literal Markdown quotations to physical lines', () => {
  const quote = '原文使用“例证”这个词。';
  const lines = ['引言', quote, '结语'];
  for (const label of ['L2', '行 2', 'line 2', 'L2–L2', '行2-行2']) {
    const result = verifyTogether(lines, markdown(['> ' + quote + '（' + label + '）。'], '\r\n'),
      [record(quote, quote, 2)], { expected: 'verified' });
    assert.deepEqual(result.citations, [{ quote, location: { startLine: 2, endLine: 2 }, status: 'verified' }]);
  }
  const exact = markdown(['> “确切引文”（行3）']);
  const rendered = markdown(['> ' + quote + '（行3）']);
  verifyTogether(lines, rendered, [record(quote, quote, 2)], { expected: 'mismatch', reason: 'note_line_mismatch' });
  assert.equal(note.checkNoteStructure(exact, { minWords: 1, fastMode: true }).lineLocators[0].startLine, 3);

  const paraphrase = '这段讨论了“例证”的写法。';
  verifyTogether(lines, markdown(['> ' + paraphrase + '（L2）']), [record(paraphrase, quote, 2)],
    { expected: 'mismatch', reason: 'note_line_mismatch' });
});

test('missing evidence remains unverified and a declared but wrong excerpt is a mismatch', () => {
  const quote = '实地记录';
  const lines = ['实地记录', '补充说明'];
  const document = markdown(['“实地记录”（第 1 行）']);
  verifyTogether(lines, document, undefined, { expected: 'unverified', reason: 'invalid_evidence' });
  verifyTogether(lines, document, [], { expected: 'unverified', reason: 'missing_evidence' });
  verifyTogether(lines, document, [{ ...record(quote, quote, 1), verified: false }],
    { expected: 'unverified', reason: 'missing_evidence' });
  verifyTogether(lines, document, [record(quote, '不存在的上下文 ' + quote, 1)],
    { expected: 'mismatch', reason: 'note_line_mismatch' });

  const missing = evidence.createCitationCandidate(note.checkNoteStructure(markdown([]), { minWords: 0 }),
    { citationChecks: [] }, { requireCitations: true });
  assert.equal(evidence.reviewCitationEvidence(lines, missing).status, 'mismatch');
  assert.equal(evidence.reviewCitationEvidence(lines, { ...missing, requireCitations: false }).status, 'not_applicable');
});

test('repo originals and aggregate evidence coordinates are kept separate in both callers', () => {
  const quote = 'return answer;';
  const lines = ['Commit: ' + 'c'.repeat(40), 'File: "lib/read.js" (L10-L12)', 'function run() {', '  return answer;', '}'];
  const document = markdown(['“return answer;”（第 11 行）']);
  const checks = [record(quote, 'return answer;', 4)];
  const repo = verifyTogether(lines, document, checks, { repo: true, expected: 'verified' });
  // The verified range is from the aggregate evidence; the source-code
  // locator has no position in this physical text.
  assert.deepEqual(repo.citations, [{ quote, location: null, status: 'verified' }]);
  verifyTogether(lines, document, checks, { expected: 'mismatch', reason: 'note_line_mismatch' });
  verifyTogether(lines, document, [record(quote, quote, 3)],
    { repo: true, expected: 'mismatch', reason: 'quote_not_in_range' });
});

test('v1 verifies CRLF citations over complete physical pages and refuses gaps and foreign snapshots', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-citation-pages-'));
  const file = path.join(dir, 'input.md');
  const scope = createLocalSource({ root: dir, readLimits: { maxLines: 1, maxBytes: 64, maxLineChars: 40 } });
  t.after(() => {
    scope.dispose();
    fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  });
  const lines = ['引言', '证据跨越', '物理行', '结论'];
  fs.writeFileSync(file, lines.join('\r\n') + '\r\n');
  const signal = new AbortController().signal;
  const snapshot = await scope.source.acquire({ kind: 'local_text', ref: 'input.md' }, signal);
  const quote = '证据跨越 物理行';
  const document = markdown(['“' + quote + '”（第 2–3 行）'], '\r\n');
  const range = { startLine: 2, endLine: 3 };
  const request = { note: document, requireCitations: true, snapshot, evidence: [{ quote, sourceQuote: quote, range }] };
  const calls = [];
  const source = { ...scope.source, async readLines(ref, requested, abort) {
    calls.push(requested);
    return scope.source.readLines(ref, requested, abort);
  } };
  assert.deepEqual(await evidence.verifyCitations(request, source, signal), {
    status: 'verified', citations: [{ quote, location: range, status: 'verified' }]
  });
  assert.deepEqual(calls, [range, { startLine: 3, endLine: 3 }]);
  verifyTogether(lines, document, [record(quote, quote, 2, 3)], { expected: 'verified' });

  for (const corrupt of [
    page => ({ ...page, snapshotId: 'another' }),
    page => ({ ...page, sha256: 'another' }),
    page => ({ ...page, lines: [], complete: false }),
    page => ({ ...page, lines: page.lines.map(line => ({ ...line, number: line.number + 1 })) }),
    page => ({ ...page, complete: true })
  ]) {
    const bad = { ...scope.source, async readLines(...args) { return corrupt(await scope.source.readLines(...args)); } };
    assert.deepEqual(await evidence.verifyCitations(request, bad, signal), {
      status: 'unverified', citations: [{ quote, location: range, status: 'unverified' }]
    });
  }
});

test('v1 leaves absent citation evidence unverified without requesting source pages', async () => {
  const signal = new AbortController().signal;
  const quote = '原文记录';
  const range = { startLine: 1, endLine: 1 };
  const request = {
    note: markdown(['“' + quote + '”（第 1 行）']), requireCitations: true,
    snapshot: { id: 'fixture', sha256: 'fixture', lineCount: 1, status: 'complete' }, evidence: []
  };
  let reads = 0;
  const source = { async readLines() { reads++; return null; } };
  assert.deepEqual(await evidence.verifyCitations(request, source, signal),
    { status: 'unverified', citations: [{ quote, location: range, status: 'unverified' }] });
  assert.equal(reads, 0);
});

test('Core renders deterministic standard and concise templates and preserves frontmatter profiles', () => {
  const metadata = { title: '示例\r\n笔记', author: '甲"乙', year: '2026', url: 'https://example.test/a?x=1' };
  for (const fmProfile of ['obsidian', 'generic', 'minimal']) {
    for (const lengthMode of ['standard', 'concise']) {
      const options = normalizeWorkflowOptions({ lengthMode, frontmatter: fmProfile });
      const template = note.buildNoteTemplate({
        metadata, input: 'fixture', kind: 'paper', kindLabel: '学术论文', date: '2026-12-12',
        fmProfile, fastMode: options.fastMode, requireCitations: true, citationLocation: '原文行号'
      });
      const rendered = template.lines.join('\n');
      assert.match(rendered, /^> 一句话核心概括。$/m);
      assert.equal(template.title, '示例 笔记');
      assert.equal(template.suggestedName, '示例 笔记.md');
      assert.deepEqual([...rendered.matchAll(/^## (\d+)\./gm)].map(match => Number(match[1])),
        lengthMode === 'standard' ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4]);
      assert.equal(note.checkNoteStructure(rendered, { minWords: 0, fastMode: options.fastMode,
        expectedFrontmatter: template.frontmatter }).formatComplete, true);
      assert.ok(template.frontmatter.includes((fmProfile === 'obsidian' ? 'url: ' : 'sourceUrl: ') + JSON.stringify(metadata.url)));
      assert.equal(template.frontmatter.some(line => line.startsWith('status:')), fmProfile !== 'minimal');
      if (fmProfile !== 'minimal') assert.ok(template.frontmatter.includes('author: ' + JSON.stringify(metadata.author)));
    }
  }
});

test('rendered source and quality notices preserve the draft and disclose missing chunks', () => {
  const crlf = '---\r\ntitle: "Fixture"\r\nstatus: 已完成\r\n---\r\n\r\n# Fixture\r\n\r\n引用原文。\r\n';
  const good = note.decorateNote(crlf, { passed: true, sourceStatus: 'complete', fmProfile: 'obsidian' });
  assert.match(good, /^status: 已完成/m);
  assert.ok(good.includes('> 来源状态：完整'));
  assert.ok(good.endsWith('# Fixture\r\n\r\n引用原文。\r\n'));
  const partial = note.decorateNote(crlf, {
    passed: false, sourceStatus: 'partial', textSource: 'repository-files', failedChunkIds: [2],
    issues: ['第 2 块缺少原文'], fmProfile: 'obsidian'
  });
  assert.match(partial, /^status: 待核验/m);
  assert.ok(partial.includes('仓库其他文件未核验'));
  assert.ok(partial.includes('未成功精读的分块：2'));
  assert.ok(partial.includes('第 2 块缺少原文'));
  assert.ok(partial.endsWith('# Fixture\r\n\r\n引用原文。\r\n'));
  const unknown = note.decorateNote(crlf, { passed: true, sourceStatus: 'unknown', fmProfile: 'obsidian' });
  assert.ok(unknown.includes('> 来源状态：未确认'));
});
