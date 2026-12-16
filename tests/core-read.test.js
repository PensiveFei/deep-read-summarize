'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { read } = require('../lib/core/read');
const { decodeSerializedDraft, unwrapRuledDraft, renderDraft } = require('../lib/core/note');
const replay = require('./fixtures/f03/replay.cjs');

const SOURCE_SHA256 = 'e262ea1f470478134fc6268395ed10802837f490465f452e4c4eed96000a8234';
const observation = { route: { provider: 'fixture-replay', model: replay.MODEL_REF, revision: '1' }, usage: null };
const textReply = text => ({ status: 'completed', output: { kind: 'text', text }, ...observation });
const failed = code => ({ status: 'failed', error: { code, message: 'Fixed replay failure.' }, ...observation });
const draftBody = [
  '# 写清提交信息 / Commit messages', '',
  '## 1. 概述', '写清改动原因以及验证范围。', '',
  '## 2. 结构', '标题、正文和验证结果构成维护记录。', '',
  '## 3. 概念', '一次提交尽量覆盖一个问题，便于二分和回滚。', '',
  '## 4. 引用'
];
const standardSections = [
  '', '## 5. 批判性分析', '例子未覆盖所有团队场景。',
  '## 6. 应用', '先说明为什么要改，再记录如何验证。',
  '## 7. 延伸阅读', 'Compare commit messages with the repository history.'
];

function draftFrom(call, { citationLine = 1, suffix = '' } = {}) {
  const input = call.messages[1].content;
  const fm = input.match(/模板：\n(---[\s\S]*?\n---)/);
  assert.ok(fm, 'Reduce or repair receives the shared template');
  const requiredSeven = /## 7\. 延伸阅读（/.test(input);
  const citation = citationLine === null ? '无直接引文。' : '“' + replay.QUOTE + '”（原文第 ' + citationLine + ' 行）';
  return [fm[1], ...draftBody, citation, ...(requiredSeven ? standardSections : []), suffix].join('\n');
}

function sourceBlocks(call) {
  const input = call.messages[1].content;
  const start = input.lastIndexOf('\n原文：\n');
  assert.ok(start >= 0);
  const content = input.slice(start + '\n原文：\n'.length);
  const pattern = /^块 (\d+)（原文行 (\d+)–(\d+)）\n((?:^\d+: .*\n)+)/gm;
  const blocks = [];
  for (const match of content.matchAll(pattern)) {
    const [, chunkId, start, end, rows] = match;
    const startLine = Number(start), endLine = Number(end);
    const expected = replay.LINES.slice(startLine - 1, endLine).map((line, index) => (startLine + index) + ': ' + line);
    assert.deepEqual(rows.slice(0, -1).split('\n'), expected);
    blocks.push({ chunkId, startLine, endLine });
  }
  assert.ok(blocks.length, 'QC receives actual numbered source rows');
  return blocks;
}

function reviewFrom(call) {
  const blocks = sourceBlocks(call);
  assert.match(call.messages[1].content, /## 1\. 概述/);
  const first = blocks.find(block => block.startLine === 1);
  const includesQuote = call.messages[1].content.includes('“' + replay.QUOTE + '”');
  return {
    sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
    issues: [], chunkChecks: blocks.map(block => ({
      ...block, sourceExcerpt: replay.LINES.slice(block.startLine - 1, block.endLine).find(line => line.trim()), covered: true
    })),
    citationChecks: first && includesQuote ? [{ chunkId: first.chunkId, startLine: 1, endLine: 1, quote: replay.QUOTE,
      sourceQuote: replay.QUOTE, location: '原文第 1 行', verified: true }] : []
  };
}

async function setup({ options = {}, typeHint = 'blog', caseId, output = 'schema', model, generate, countTokens, signal } = {}) {
  const { host } = replay.makeReplayHost();
  const fixture = replay.makeReplayProvider({ caseId, structuredOutput: output });
  const { control, events } = replay.makeControl(signal);
  const { request, ports } = await host.open({ modelRef: replay.MODEL_REF }, control);
  const calls = [], sourceCalls = [];
  for (const name of ['acquire', 'readLines', 'confirm']) {
    const original = ports.source[name];
    ports.source[name] = (...args) => {
      sourceCalls.push({ name, args });
      return original(...args);
    };
  }
  function reply(call, signal) {
    if (call.phase === 'reduce' || call.phase === 'repair') return textReply(draftFrom(call));
    if (call.phase === 'verify') {
      const value = reviewFrom(call);
      return output === 'json_text' ? textReply(JSON.stringify(value)) : { status: 'completed', output: { kind: 'json', value }, ...observation };
    }
    return fixture.provider.generate(call, signal);
  }
  const provider = {
    ...fixture.provider, countTokens,
    async describeModel(...args) {
      return { ...await fixture.provider.describeModel(...args), ...model };
    },
    generate(call, signal) {
      calls.push({ call, signal });
      return generate ? generate(call, signal, () => reply(call, signal)) : reply(call, signal);
    }
  };
  const input = { ...request, typeHint, options: { minWords: 1, lengthMode: 'concise', maxChunks: 2, ...options } };
  return { request: input, ports, provider, control, events, calls, sourceCalls,
    read: () => read(input, ports, provider, control) };
}

function phases(f) { return f.calls.map(({ call }) => call.phase); }
function attempts(f, phase) { return f.calls.filter(({ call }) => call.phase === phase).map(({ call }) => call); }

test('Core v1 read replays the public UTF-8 fixture through all stages without a host runtime', async () => {
  const f = await setup({ typeHint: 'auto', output: 'json_text', model: { contextWindow: 8192 } });
  f.ports.readLimits.maxLines = 3;
  const result = await f.read();
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.issues, []);
  assert.equal(result.contractVersion, 1);
  assert.equal(result.sourceStatus, 'complete');
  assert.equal(result.coverageComplete, true);
  assert.equal(result.qualityPassed, true, result.issues?.join('\n'));
  assert.equal(result.citationVerification, 'verified');
  assert.deepEqual(result.failedChunks, []);
  const range = { startLine: 1, endLine: 1 };
  assert.deepEqual(result.citations, [{ quote: replay.QUOTE, location: range, status: 'verified' }]);
  assert.deepEqual(result.evidence.citationEvidence, [{ quote: replay.QUOTE, sourceQuote: replay.QUOTE, range }]);
  assert.deepEqual(result.evidence.ranges.flatMap(({ startLine, endLine }) =>
    Array.from({ length: endLine - startLine + 1 }, (_, i) => startLine + i)), replay.LINES.map((_, i) => i + 1));
  assert.equal(result.evidence.sourceSha256, SOURCE_SHA256);
  assert.equal(result.evidence.sourceLineCount, replay.LINES.length);
  assert.deepEqual(result.evidence.modelCalls, f.calls.map(({ call }) => ({ callId: call.callId, phase: call.phase, observation })));
  assert.deepEqual(phases(f), ['classify', ...result.evidence.ranges.map(() => 'map'), 'reduce', 'verify']);
  assert.deepEqual(f.events.map(event => event.seq), f.events.map((_, i) => i + 1));
  assert.deepEqual(f.sourceCalls.map(item => item.name),
    ['acquire', 'readLines', 'readLines', 'readLines', 'readLines', 'readLines', 'readLines', 'confirm']);
  assert.ok(f.sourceCalls.every(({ args }) => args.at(-1) === f.calls[0].signal));
  for (const { call } of f.calls) {
    assert.equal(call.deadlineAtMs, f.control.deadlineAtMs);
    assert.ok(call.maxOutputTokens <= 512);
    assert.ok(call.messages.every(message => !message.content.includes(f.request.source.ref)));
  }
  assert.match(result.note, /created: 2026-12-10/);
  assert.match(result.note, /Commit messages/);
  assert.doesNotMatch(result.note, /## 5\./);
  assert.match(result.suggestedName, /\.md$/);
});

test('the Task 05 model profile and byte estimates replay the same result twice', async () => {
  const first = await setup();
  const second = await setup();
  const expected = await first.read();
  assert.equal(expected.status, 'completed');
  assert.equal(expected.qualityPassed, true, expected.issues?.join('\n'));
  assert.deepEqual(await second.read(), expected);
  assert.deepEqual(second.events, first.events);
});

test('standard template preserves seven sections, bilingual content and the end of the complete draft', async () => {
  const end = '完整结尾 / final paragraph ' + 'reviewed evidence. '.repeat(150);
  const f = await setup({ options: { lengthMode: 'standard', frontmatter: 'minimal' }, model: { contextWindow: 32768, maxOutputTokens: 4096 },
    generate: (call, _, next) => call.phase === 'reduce' ? textReply(draftFrom(call, { suffix: end })) : next() });
  const result = await f.read();
  assert.equal(result.status, 'completed');
  assert.equal(result.qualityPassed, true, result.issues?.join('\n'));
  assert.match(result.note, /## 7\. 延伸阅读\nCompare commit messages/);
  assert.match(result.note, /^---\ntitle: .+\ndate: /);
  assert.ok(result.note.endsWith(end));
  assert.ok(attempts(f, 'verify')[0].messages[1].content.includes(end));
});

test('budgeted verification splits source ranges and reviews the whole draft in each group', async () => {
  const f = await setup({
    model: { contextWindow: 8192 },
    options: { contextBudget: { contextWindow: 4096 }, maxChunks: 2 },
    countTokens: async call => ({
      count: call.phase === 'verify' && (call.messages[1].content.match(/^块 \d+（原文行/gm) || []).length > 1 ? 3000 : 100,
      kind: 'tokenizer'
    })
  });
  const result = await f.read();
  assert.equal(result.status, 'completed');
  assert.equal(result.qualityPassed, true, result.issues?.join('\n'));
  const checks = attempts(f, 'verify');
  assert.deepEqual(checks.map(call => call.callId), ['verify-1', 'verify-2']);
  for (const call of checks) assert.match(call.messages[1].content, /## 4\. 引用/);
  for (const call of checks) {
    assert.match(call.messages[0].content, /仅核对本组原文/);
    assert.doesNotMatch(call.messages[0].content, /逐字引用共/);
  }
  assert.deepEqual(checks.flatMap(sourceBlocks).map(({ chunkId }) => chunkId), ['1', '2']);
});

test('serialized templates are decoded once before ordinary source and citation checks', async () => {
  for (const [start, citationLine] of [[0, 1], [1, 1], [1, 2]]) {
    const f = await setup({
      generate(call, _, next) {
        if (call.phase !== 'reduce') return next();
        const draft = draftFrom(call, { citationLine, suffix: 'C:\\notes\\new.txt' });
        return textReply(JSON.stringify(draft).slice(start));
      }
    });
    const result = await f.read();
    assert.ok(result.note.includes('C:\\notes\\new.txt'));
    assert.equal(result.qualityPassed, citationLine === 1, result.issues.join('\n'));
    assert.equal(result.citationVerification, citationLine === 1 ? 'verified' : 'mismatch');
  }
});

test('ordinary, mixed, malformed and nested text is never partially unescaped', () => {
  const plain = '---\ntitle: "Test"\n---\n# Test\nliteral \\n in text';
  const json = JSON.stringify(plain);
  assert.equal(decodeSerializedDraft(json), plain);
  for (const raw of [plain, json.slice(1, -1), json + '\nextra', JSON.stringify(json),
    JSON.stringify('---\ntitle: "Test"\n---\nno heading'), json.replace('Test', '\\x'),
    json.replace('Test', '\\u0054est'), JSON.stringify('# Test\nHello')]) {
    assert.equal(decodeSerializedDraft(raw), raw);
  }
});

test('explicit spread contradictions fail even with verified citations and a positive review', async () => {
  for (const [sentence, bad] of [
    ['实测三者仅相差 1 摄氏度（18–20 ℃）。', true],
    ['最大差值为 3.1 mm (-2.1 至 2.0 mm)', true],
    ['极差是 0.2 秒（0.1–0.3 秒）', false],
    ['最大温差为 2 °C（-1–1 ℃）', false],
    ['相邻两者相差 1 ℃（18–20 ℃）', false],
    ['极差为 20 毫米（1–3 厘米）', false],
    ['读数为 12、13、14，另有三组数据。', false],
    ['~~~\n最大温差为 1 ℃（0–9 ℃）\n~~~', false],
    ['文中举例“最大温差为 1 ℃（0–9 ℃）”。', false]
  ]) {
    const f = await setup({ generate(call, _, next) {
      if (call.phase === 'reduce') return textReply(draftFrom(call).replace(draftBody[3], sentence));
      return next();
    } });
    const result = await f.read();
    assert.equal(result.citationVerification, 'verified', sentence);
    assert.equal(result.qualityPassed, !bad, sentence);
    assert.equal(result.issues.some(issue => issue.includes('最大值减最小值')), bad, sentence);
    assert.ok(result.note.includes(sentence));
  }
});

test('a plausible review cannot pass a wrong physical locator or a fabricated chunk excerpt', async () => {
  const f = await setup({ model: { contextWindow: 8192 },
    generate(call, _, next) {
      if (call.phase === 'reduce') return textReply(draftFrom(call, { citationLine: 2 }));
      if (call.phase === 'verify') {
        const value = reviewFrom(call);
        value.chunkChecks[0].sourceExcerpt = '这段摘录并不存在';
        return { status: 'completed', output: { kind: 'json', value }, ...observation };
      }
      return next();
    }
  });
  const result = await f.read();
  assert.equal(result.sourceStatus, 'complete');
  assert.equal(result.coverageComplete, true);
  assert.equal(result.qualityPassed, false);
  assert.equal(result.citationVerification, 'mismatch');
  assert.deepEqual(result.citations[0].location, { startLine: 2, endLine: 2 });
  assert.match(result.issues.join('\n'), /摘录与原文不符/);
  assert.match(result.note, /质量提示/);
});

test('source excerpts cannot bridge physical lines or leak rejected model text into the note', async () => {
  const a = replay.LINES[0], b = replay.LINES[2].slice(0, 10);
  for (const [excerpt, reason] of [
    [a + ' ' + b, '连续原文'], [a + '\n' + b, '摘录含换行'], ['1: ' + a, '行号'],
    ['“' + a + '”', '外层引号'], ['REJECTED-SENTINEL…', '省略号'], [b, null]
  ]) {
    const f = await setup({ options: { maxChunks: 1, contextBudget: false }, generate(call, _, next) {
      if (call.phase !== 'verify') return next();
      const value = reviewFrom(call);
      assert.ok(value.chunkChecks[0].endLine >= 3);
      value.chunkChecks[0].sourceExcerpt = excerpt;
      return { status: 'completed', output: { kind: 'json', value }, ...observation };
    } });
    const result = await f.read();
    assert.equal(result.citationVerification, 'verified');
    assert.equal(result.qualityPassed, reason === null, result.issues.join('\n'));
    if (reason) assert.ok(result.issues.some(issue => issue.includes(reason)));
    assert.doesNotMatch(result.note, /REJECTED-SENTINEL/);
  }
});

test('QC errors and missing evidence keep the draft and fail the appropriate quality gates', async t => {
  for (const mode of ['failed', 'malformed', 'missing', 'budget']) {
    await t.test(mode, async () => {
      const f = await setup({ model: { contextWindow: 8192 }, options: { maxRetries: 2 },
        countTokens: mode === 'budget' ? async call => ({ count: call.phase === 'verify' ? 100000 : 20, kind: 'estimate' }) : undefined,
        generate(call, _, next) {
          if (call.phase !== 'verify') return next();
          if (mode === 'failed') return failed('unavailable');
          if (mode === 'malformed') return textReply('{"sourceChecked": true}');
          return { status: 'completed', output: { kind: 'json', value: { ...reviewFrom(call), citationChecks: [] } }, ...observation };
        }
      });
      const result = await f.read();
      assert.equal(result.status, 'completed');
      assert.equal(result.sourceStatus, 'complete');
      assert.equal(result.coverageComplete, true);
      assert.equal(result.citationVerification, 'unverified');
      assert.equal(result.qualityPassed, false);
      assert.match(result.note, /一次提交尽量覆盖一个问题/);
      assert.match(result.issues.join('\n'), new RegExp({
        failed: 'verify / unavailable', malformed: 'verify / invalid_output', missing: '缺少对应的原文核验记录',
        budget: 'verify / budget_exceeded'
      }[mode]));
      if (mode !== 'missing') assert.equal(attempts(f, 'repair').length, 0);
      if (mode === 'budget') assert.equal(attempts(f, 'verify').length, 0);
    });
  }
});

test('verification binds each response to the supplied source ranges', async t => {
  for (const mode of ['numeric id', 'invented id', 'duplicate coverage']) {
    await t.test(mode, async () => {
      const f = await setup({ model: { contextWindow: 8192 }, async generate(call, _, next) {
        if (call.phase !== 'verify') return next();
        const blocks = sourceBlocks(call);
        assert.match(call.messages[0].content, /每个原文块只填一条 chunkChecks/);
        assert.match(call.messages[0].content, /issues 只列阻止通过的错误/);
        assert.deepEqual(call.output.schema.properties.chunkChecks.items.properties.chunkId.enum, blocks.map(row => row.chunkId));
        const reply = await next();
        const value = reply.output.value;
        if (mode === 'numeric id') {
          for (const name of ['chunkChecks', 'citationChecks']) {
            value[name] = Object.freeze(value[name].map(row => Object.freeze({ ...row, chunkId: Number(row.chunkId) })));
          }
        }
        if (mode === 'invented id') value.chunkChecks[0].chunkId = 'section-1';
        if (mode === 'duplicate coverage') value.chunkChecks.push({ ...value.chunkChecks[0] });
        return reply;
      } });
      const result = await f.read();
      assert.equal(result.status, 'completed');
      assert.equal(result.qualityPassed, mode === 'numeric id', result.issues.join('\n'));
      if (mode === 'invented id') assert.match(result.issues.join('\n'), /verify \/ invalid_output/);
      if (mode === 'duplicate coverage') assert.match(result.issues.join('\n'), /分块核验证据无效、重复或未覆盖/);
    });
  }
});

test('a formatted review quote must agree with the note, physical row and original excerpt', async t => {
  for (const mode of ['same', 'wrong label', 'wrong range', 'wrong draft', 'paraphrase', 'bad source', 'rejected']) {
    await t.test(mode, async () => {
      const f = await setup({ model: { contextWindow: 8192 }, async generate(call, _, next) {
        if (call.phase === 'reduce' && mode === 'wrong draft') return textReply(draftFrom(call, { citationLine: 2 }));
        const reply = await next();
        if (call.phase !== 'verify') return reply;
        const row = reply.output.value.citationChecks[0];
        if (!row) return reply;
        row.quote = '“' + row.quote + (mode === 'paraphrase' ? '！' : '') +
          '”（原文第 ' + (mode === 'wrong label' ? 2 : 1) + ' 行）';
        if (mode === 'wrong range') row.startLine = row.endLine = 2;
        if (mode === 'bad source') row.sourceQuote = '虚构前缀' + row.sourceQuote;
        if (mode === 'rejected') row.verified = false;
        Object.freeze(row);
        return reply;
      } });
      const result = await f.read();
      assert.equal(result.status, 'completed');
      assert.equal(result.qualityPassed, mode === 'same', result.issues.join('\n'));
      assert.equal(result.citationVerification === 'verified', mode === 'same');
      if (mode === 'same') assert.equal(result.evidence.citationEvidence[0].quote, replay.QUOTE);
    });
  }
});

test('a reviewer may append a correct locator without copying the quotation marks', async t => {
  for (const mode of ['exact', 'wrong line', 'wrong source', 'rejected', 'extra text', 'unclear prefix', 'line break']) {
    await t.test(mode, async () => {
      const f = await setup({ model: { contextWindow: 8192 }, async generate(call, _, next) {
        const reply = await next();
        if (call.phase !== 'verify') return reply;
        const row = reply.output.value.citationChecks[0];
        row.quote += (mode === 'line break' ? '\n' : '') + '（原文第 ' + (mode === 'wrong line' ? 2 : 1) + ' 行）';
        if (mode === 'rejected') row.verified = false;
        if (mode === 'wrong source') row.sourceQuote = '不同的原文';
        if (mode === 'extra text') row.quote += '另有结论';
        if (mode === 'unclear prefix') row.quote = '1: ' + row.quote;
        Object.freeze(row);
        return reply;
      } });
      const result = await f.read();
      assert.equal(result.status, 'completed');
      assert.equal(result.qualityPassed, mode === 'exact', result.issues.join('\n'));
      if (mode === 'exact') {
        assert.equal(result.citationVerification, 'verified');
        assert.equal(result.evidence.citationEvidence[0].quote, replay.QUOTE);
        assert.ok(result.note.includes('“' + replay.QUOTE + '”（原文第 1 行）'));
      }
    });
  }
});

test('a complete numbered source row becomes a located quote before the independent review', async () => {
  for (const reject of [false, true]) {
    const f = await setup({ model: { contextWindow: 8192 }, async generate(call, _, next) {
      if (call.phase === 'reduce') {
        return textReply(draftFrom(call).replace('“' + replay.QUOTE + '”（原文第 1 行）', '> 1: ' + replay.QUOTE));
      }
      const reply = await next();
      if (call.phase === 'verify' && reject) reply.output.value.citationChecks[0].verified = false;
      return reply;
    } });
    const result = await f.read();
    assert.equal(result.qualityPassed, !reject);
    assert.match(attempts(f, 'verify')[0].messages[1].content, /> “.+”（原文第 1 行）/);
    assert.ok(result.note.includes('> “' + replay.QUOTE + '”（原文第 1 行）'));
  }
});

test('preserve source numbering, ambiguous credits, examples, and incorrect line numbers', () => {
  const heading = '# T\r\n## 4. Citations\r\n';
  const full = 'Quoted text.';
  const quoted = '> 1: ' + full;
  const render = (s, lines = [full]) => renderDraft(s, ['---', 'title: T', '---'], lines);
  const valid = heading + quoted + '\r\n## 5. Analysis\r\n' + quoted;
  assert.ok(render(valid).endsWith(heading + '> “Quoted text.”（原文第 1 行）\r\n## 5. Analysis\r\n' + quoted));
  for (const text of ['> 2: ' + full, '> 1: Quoted', '> 1: Quoted text!', '> 01: ' + full,
    '> 1: 2', '> 1: ' + full + ' (L2)', '~~~\n' + quoted + '\n~~~', '<!--\n' + quoted + '\n-->']) {
    assert.ok(render(heading + text).endsWith(heading + text));
  }
  assert.ok(render(heading + quoted, [full, '1: ' + full]).endsWith(quoted));
  assert.ok(render(heading + quoted, [full, '   1: ' + full]).endsWith(quoted));
  assert.ok(render(heading + quoted, ['1: ' + full]).endsWith(quoted));
  assert.ok(render(heading + '> 1: 2', ['2']).endsWith('> 1: 2'));
  assert.ok(render('# T\n## 2. Structure\n' + quoted).endsWith(quoted));
});

test('a stray rule above a matching Markdown body cannot turn its sections into YAML', async () => {
  const fm = ['---', 'title: "Local"', 'date: 2026-12-10', '---'];
  const body = '# Local\n> Summary\n\n## 1. Overview\nA\n## 2. Structure\nB\n## 3. Terms\nC\n## 4. Quotes\nD\n---\n*笔记整理于 2026-12-10*';
  const raw = '--- \n' + body;
  assert.equal(renderDraft(raw, fm), fm.join('\n') + '\n\n' + body);
  assert.equal(renderDraft(raw.replace(/\n/g, '\r\n'), fm).replace(/\r\n/g, '\n'), fm.join('\n') + '\n\n' + body);
  for (const other of [raw.replace('# Local', '# Other'), raw.replace('> Summary', 'title: "Other"'),
    raw.replace('2026-12-10', '2026-12-11'), raw.replace('## 2.', '---\n## 2.'),
    raw.replace('## 1.', 'author: "Unknown"\n## 1.'), raw + '\nextra', raw.split('\n---\n')[0]]) {
    assert.equal(renderDraft(other, fm), other);
  }
  for (const citationLine of [1, 2]) {
    const f = await setup({ model: { contextWindow: 8192 }, generate(call, _, next) {
      if (call.phase !== 'reduce') return next();
      const draft = draftFrom(call, { citationLine });
      const title = JSON.parse(draft.match(/^title: (.+)$/m)[1]);
      return textReply('--- \n# ' + title + '\n> Summary\n\n' + draft.slice(draft.indexOf('## 1.')) +
        '\n---\n*笔记整理于 2026-12-10*');
    } });
    const result = await f.read();
    assert.equal(result.status, 'completed');
    assert.equal(result.qualityPassed, citationLine === 1, result.issues.join('\n'));
    assert.equal(result.citationVerification, citationLine === 1 ? 'verified' : 'mismatch');
    assert.match(result.note, /^---\ntitle: /);
    assert.match(result.note, /\n## 1\. 概述/);
  }
});

test('a rule before a complete Markdown fence never bypasses draft validation', async () => {
  const fence = '\x60'.repeat(3);
  for (const citationLine of [1, 2]) {
    const f = await setup({ model: { contextWindow: 8192 }, generate(call, _, next) {
      if (call.phase !== 'reduce') return next();
      const draft = draftFrom(call, { citationLine }).trimEnd();
      const wrapped = '---\n\n' + fence + 'markdown\n' + draft + '\n' + fence;
      assert.equal(unwrapRuledDraft(wrapped), draft);
      assert.equal(unwrapRuledDraft(wrapped.replace(/\n/g, '\r\n')).replace(/\r\n/g, '\n'), draft);
      for (const raw of [wrapped.slice(0, -3), wrapped + '\nextra', wrapped + '\n' + wrapped,
        wrapped.replace('markdown', 'js'), wrapped.replace('---\n\n', '---\nkey: value\n'),
        wrapped.replace('markdown\n---', 'markdown\n# Body')]) assert.equal(unwrapRuledDraft(raw), raw);
      return textReply(wrapped);
    } });
    const result = await f.read();
    assert.equal(result.qualityPassed, citationLine === 1, result.issues.join('\n'));
    assert.equal(result.citationVerification, citationLine === 1 ? 'verified' : 'mismatch');
  }
});

test('Core supplies the trusted header for a Markdown body and checks any returned YAML', async t => {
  for (const mode of ['bare body', 'fenced body', 'invalid frontmatter']) {
    await t.test(mode, async () => {
      const f = await setup({ model: { contextWindow: 8192 }, options: { frontmatter: 'minimal' }, generate(call, _, next) {
        if (call.phase !== 'reduce') return next();
        const draft = draftFrom(call);
        if (mode === 'invalid frontmatter') return textReply(draft.replace(/^title: .+$/m, 'title: "Incorrect"'));
        const body = draft.replace(/^---\n[\s\S]*?\n---\n/, '');
        const fence = '\x60'.repeat(3);
        return textReply(mode === 'fenced body' ? fence + 'markdown\n' + body + '\n' + fence : body);
      } });
      const result = await f.read();
      assert.equal(result.status, 'completed');
      assert.equal(result.qualityPassed, mode !== 'invalid frontmatter', result.issues.join('\n'));
      if (mode === 'invalid frontmatter') assert.match(result.issues.join('\n'), /frontmatter 字段缺失或不符合本次模板：title/);
      else assert.match(result.note, /^---\ntitle: .+\ndate: 2026-12-10\nsourceUrl: ""\ntags: .+\n---\n/);
    });
  }
});

test('a summary instruction stays out of the draft template and an echoed placeholder still fails review', async () => {
  for (const requireCitations of [false, true]) {
    const f = await setup({ model: { contextWindow: 8192 }, options: { requireCitations },
      generate(call, _, next) {
        if (call.phase !== 'reduce') return next();
        const draft = draftFrom(call, { citationLine: requireCitations ? 1 : null });
        return textReply(draft.replace('## 1. 概述', '> 一句话核心概括。\n\n## 1. 概述'));
      } });
    const result = await f.read();
    const [system, user] = attempts(f, 'reduce')[0].messages;
    assert.doesNotMatch(user.content, /^> 一句话核心概括。$/m);
    assert.match(system.content, /一级标题后.*一句.*概括/);
    assert.equal(result.status, 'completed');
    assert.equal(result.qualityPassed, false);
    assert.match(result.issues.join('\n'), /一句话核心概括/);
    assert.equal(attempts(f, 'repair').length, 0);
  }
});

test('local inputs keep the supplied source fields even when an excerpt mentions a website', async () => {
  for (const frontmatter of ['obsidian', 'generic', 'minimal']) {
    const key = frontmatter === 'obsidian' ? 'url' : 'sourceUrl';
    const f = await setup({ model: { contextWindow: 8192 }, options: { frontmatter },
      generate(call, _, next) {
        if (call.phase !== 'reduce') return next();
        return textReply(draftFrom(call).replace(key + ': ""', key + ': "https://example.org/"'));
      } });
    const result = await f.read();
    assert.equal(result.qualityPassed, false);
    assert.ok(result.issues.some(issue => issue.includes('frontmatter') && issue.includes(key)));
    assert.equal(attempts(f, 'repair').length, 0);
  }
});

test('body-only drafts receive the local header and may discuss a placeholder inside a section', async () => {
  const f = await setup({ model: { contextWindow: 8192 }, generate(call, _, next) {
    if (call.phase !== 'reduce') return next();
    const body = draftFrom(call).replace(/^---\n[\s\S]*?\n---\n/, '');
    return textReply(body.replace('## 2. 结构', '> 一句话核心概括。\n\n## 2. 结构'));
  } });
  const result = await f.read();
  assert.match(attempts(f, 'reduce')[0].messages[0].content, /YAML 由系统添加/);
  assert.equal(result.qualityPassed, true, result.issues.join('\n'));
  assert.match(result.note, /^url: ""$/m);
});

test('when citations are optional, a draft with no quotations reports not_applicable', async () => {
  const f = await setup({ options: { requireCitations: false }, model: { contextWindow: 8192 },
    generate: (call, _, next) => call.phase === 'reduce' ? textReply(draftFrom(call, { citationLine: null })) : next() });
  const result = await f.read();
  assert.equal(result.citationVerification, 'not_applicable');
  assert.equal(result.qualityPassed, true, result.issues?.join('\n'));
  assert.deepEqual(result.citations, []);
});

test('selected excerpts reach independent review with their exact source bytes and physical lines', async () => {
  const quote = 'The agency’s baseline was 1951–1980.';
  const lines = ['', quote];
  const sha256 = require('node:crypto').createHash('sha256').update(lines.join('\n')).digest('hex');
  const literal = '> “' + quote + '”（原文第 2 行）';
  for (const verified of [true, false]) {
    const f = await setup({ options: { maxChunks: 1, contextBudget: false }, generate(call) {
      if (call.phase === 'map') return textReply("The agency's baseline was 1951-1980.");
      if (call.phase === 'reduce') {
        assert.ok(call.messages[1].content.includes('> {{摘录A}} → ' + literal));
        return textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', '> {{摘录A}}'));
      }
      assert.equal(call.phase, 'verify');
      assert.ok(call.messages[1].content.includes(literal));
      assert.ok(!call.messages[1].content.includes('{{摘录'));
      return { status: 'completed', output: { kind: 'json', value: {
        sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
        issues: [], chunkChecks: [{ chunkId: '1', startLine: 1, endLine: 2, sourceExcerpt: quote, covered: true }],
        citationChecks: [{ chunkId: '1', startLine: 2, endLine: 2, quote, sourceQuote: quote, location: '原文第 2 行', verified }]
      } }, ...observation };
    } });
    f.ports.source = {
      async acquire() { return { id: 'quote', sha256, lineCount: 2, status: 'complete' }; },
      async readLines() { return { snapshotId: 'quote', sha256, complete: true,
        lines: lines.map((text, index) => ({ number: index + 1, text })) }; },
      async confirm() { return { snapshotIntact: true, inputStable: true }; }
    };
    const result = await f.read();
    assert.equal(result.status, 'completed', result.error?.message);
    assert.deepEqual(phases(f), ['map', 'reduce', 'verify']);
    assert.ok(result.note.includes(literal));
    assert.equal(result.qualityPassed, verified, result.issues.join('\n'));
    assert.equal(result.citationVerification === 'verified', verified);
  }
});

test('a short complete source grounds the final draft, with a budget fallback and independent claim review', async () => {
  for (const mode of ['complete', 'partial', 'tight', 'minimal', 'literal', 'optional']) {
    const f = await setup({
      options: { maxChunks: 1, requireCitations: mode !== 'optional' }, model: { contextWindow: 8192 },
      countTokens: async call => {
        const [system, user] = call.messages;
        if (mode === 'literal' && user.content.includes('{{摘录')) return { count: 100000, kind: 'tokenizer' };
        const extra = mode === 'tight' && user.content.includes('带物理行号的原文数据');
        const detail = mode === 'minimal' && system.content.includes('均值与单次');
        return { count: extra || detail ? 100000 : 100, kind: 'tokenizer' };
      },
      generate(call, _, next) {
        if (call.phase === 'map') return textReply('A secondary interpretation.\n可以原样复制的短引文：\n> invented.');
        if (call.phase === 'verify') {
          const value = reviewFrom(call);
          value.issues = ['正文把没有记录的事项写成了不存在。'];
          return { status: 'completed', output: { kind: 'json', value }, ...observation };
        }
        return next();
      }
    });
    if (mode === 'partial') {
      const get = f.ports.source.acquire;
      const read = f.ports.source.readLines;
      f.ports.source.acquire = async (...args) => ({ ...await get(...args), status: 'partial' });
      f.ports.source.readLines = (snapshot, ...args) => read({ ...snapshot, status: 'complete' }, ...args);
    }
    const result = await f.read();
    assert.equal(result.status, 'completed', mode + ': ' + result.error?.message);
    const [system, user] = attempts(f, 'reduce')[0].messages;
    assert.deepEqual(phases(f), ['map', 'reduce', 'verify']);
    assert.doesNotMatch(user.content, /^> 一句话核心概括。$/m);
    const primary = ['complete', 'literal', 'optional'].includes(mode);
    assert.equal(user.content.includes('A secondary interpretation.'), !primary);
    assert.equal(user.content.includes('> invented.'), !primary);
    assert.equal(user.content.includes('带物理行号的原文数据'), primary);
    if (primary) {
      assert.ok(user.content.includes(replay.LINES.map((line, i) => (i + 1) + ': ' + line).join('\n')));
      assert.deepEqual(user.content.match(/^===== 块 .+$/gm),
        ['===== 块 1（原文行 1–' + replay.LINES.length + '） =====']);
      assert.match(system.content, /仅以.*原文.*限定/);
      assert.match(system.content, /表格.*对象.*单位.*每组与合计/);
      assert.equal(user.content.includes('{{摘录A}} → '), mode === 'complete');
      assert.equal(user.content.includes('可以原样复制的短引文：'), mode === 'literal');
    }
    if (mode === 'complete') {
      assert.match(system.content, /未提及.*观察.*分组.*极差.*后续摘录/);
    }
    assert.equal(system.content.includes('均值与单次'), mode !== 'minimal');
    assert.match(attempts(f, 'verify')[0].messages[0].content, /逐条复算.*每组与合计.*否定范围.*因果/);
    assert.equal(result.qualityPassed, false);
    assert.match(result.issues.join('\n'), /没有记录的事项/);
    assert.equal(result.citationVerification, 'verified');
  }
});

test('a valid citation cannot override a scope error in a table or trigger an unsolicited repair', async () => {
  const issue = '表格把每组的数量写成了合计。';
  const f = await setup({ options: { maxChunks: 1 }, model: { contextWindow: 8192 }, generate(call, _, next) {
    if (call.phase === 'reduce') return textReply(draftFrom(call).replace('## 4. 引用',
      '所有小组各有四条记录。\n\n| 指标 | 数量 |\n|---|---|\n| 各组合计 | 四条 |\n\n## 4. 引用'));
    if (call.phase !== 'verify') return next();
    assert.ok(call.messages[1].content.includes('| 各组合计 | 四条 |'));
    const value = { ...reviewFrom(call), issues: [issue] };
    return { status: 'completed', output: { kind: 'json', value }, ...observation };
  } });
  const result = await f.read();
  assert.deepEqual(phases(f), ['map', 'reduce', 'verify']);
  assert.equal(result.citationVerification, 'verified');
  assert.equal(result.qualityPassed, false);
  assert.ok(result.issues.includes(issue));
});

test('detailed citation guidance cannot displace source text or force another verification call', async () => {
  const f = await setup({
    model: { contextWindow: 8192 },
    countTokens: async call => ({
      count: call.phase === 'verify' && call.messages[0].content.includes('逐字引用共') ? 100000 : 100,
      kind: 'tokenizer'
    })
  });
  const result = await f.read();
  const reviews = attempts(f, 'verify');
  assert.equal(result.qualityPassed, true, result.issues.join('\n'));
  assert.equal(reviews.length, 1);
  assert.match(reviews[0].messages[0].content, /quote 照抄逐字引用列表/);
  assert.equal(sourceBlocks(reviews[0]).at(-1).endLine, replay.LINES.length);
});

test('full review requests each citation separately and still rejects an omitted or negative check', async () => {
  const text = replay.LINES[2].split('。')[0] + '。';
  for (const omit of [false, true]) {
    const f = await setup({ options: { contextBudget: false }, generate(call, _, next) {
      if (call.phase === 'reduce') return textReply(draftFrom(call, { suffix: '> “' + text + '”（原文第 3 行）' }));
      if (call.phase === 'verify') {
        const value = reviewFrom(call);
        const chunk = sourceBlocks(call).find(row => row.startLine <= 3 && row.endLine >= 3);
        if (!omit) value.citationChecks.push({ chunkId: chunk.chunkId, startLine: 3, endLine: 3,
          quote: text, sourceQuote: text, location: '原文第 3 行', verified: false });
        return { status: 'completed', output: { kind: 'json', value }, ...observation };
      }
      return next();
    } });
    const result = await f.read();
    const reviews = attempts(f, 'verify');
    assert.equal(reviews.length, 1);
    assert.match(reviews[0].messages[0].content, /逐字引用共 2 项.*逐项.*citationChecks/);
    assert.equal(result.qualityPassed, false);
    assert.equal(result.citationVerification, 'unverified');
    assert.equal(result.evidence.citationEvidence.length, 1);
  }
});

test('selection uses the physical line of the excerpt, not its position in the list', async () => {
  const text = replay.LINES[2].split('。')[0] + '。';
  const f = await setup({ options: { contextBudget: false }, generate(call, _, next) {
    if (call.phase === 'reduce') {
      assert.ok(call.messages[1].content.includes('> {{摘录B}} → > “' + text + '”（原文第 3 行）'));
      return textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', '> {{摘录A}}\n> {{摘录B}}'));
    }
    if (call.phase === 'verify') {
      const value = reviewFrom(call);
      const chunk = sourceBlocks(call).find(row => row.startLine <= 3 && row.endLine >= 3);
      value.citationChecks.push({ chunkId: chunk.chunkId, startLine: 3, endLine: 3, quote: text,
        sourceQuote: text, location: '原文第 3 行', verified: true });
      return { status: 'completed', output: { kind: 'json', value }, ...observation };
    }
    return next();
  } });
  const result = await f.read();
  assert.equal(result.qualityPassed, true, result.error?.message || result.issues?.join('\n'));
  assert.deepEqual(result.citations.map(c => [c.location.startLine, c.quote]), [[1, replay.QUOTE], [3, text]]);
  assert.ok(!result.note.includes('{{摘录'));
});

test('an offered excerpt can only be selected once, on its own line in section four', () => {
  const row = 'Exact text from the source.';
  const tag = '> {{摘录A}}', literal = '> “' + row + '”（原文第 1 行）';
  const offered = new Map([[tag, literal]]);
  const render = (body, selection = offered) => renderDraft('# T\n' + body, ['---', 'title: T', '---'], [row], selection);
  const h = '## 4. 引用\n';
  assert.ok(render(h + tag).endsWith(h + literal));
  assert.ok(render(h + tag + '\r\n' + tag).endsWith(h + literal + '\r\n' + tag));
  const code = '~~~\n' + h + tag + '\n~~~\n<!--\n' + tag + '\n-->\n';
  assert.ok(render(code + h + tag).endsWith(code + h + literal));
  assert.ok(render(h + '<!--example-->' + tag).endsWith('<!--example-->' + tag));
  for (const body of ['## 1. 概述\n' + tag, h + '> {{摘录B}}', h + tag + '（原文第 2 行）',
    h + '~~~\n' + tag + '\n~~~', h + '<!--\n' + tag + '\n-->', h + '## 5. 其他\n' + tag,
    h + '> “Changed text.”（原文第 1 行）']) {
    assert.ok(render(body).endsWith(body));
  }
  assert.ok(render(h + tag, new Map()).endsWith(tag));
});

test('bare and quoted selection lines share the offered identity and still undergo independent review', async () => {
  for (const tag of ['{{摘录A}}', '> “{{摘录A}}”']) {
    for (const reject of [false, true]) {
      let audited = false;
      const f = await setup({ options: { contextBudget: false }, generate(call, _, next) {
        if (call.phase === 'reduce') return textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', tag));
        if (call.phase === 'verify') {
          audited = true;
          assert.ok(!call.messages[1].content.includes('{{摘录'));
          const value = reviewFrom(call);
          if (reject) value.citationChecks = [];
          return { status: 'completed', output: { kind: 'json', value }, ...observation };
        }
        return next();
      } });
      const result = await f.read();
      assert.equal(audited, true);
      assert.equal(result.qualityPassed, !reject, result.issues.join('\n'));
      assert.ok(result.note.includes('> “' + replay.QUOTE + '”（原文第 1 行）'));
    }
  }
});

test('selection variants cannot be reused or hide a modifier or a different location', () => {
  const row = 'Exact original.', literal = '> “' + row + '”（原文第 1 行）';
  const offered = new Map([['> {{摘录A}}', literal]]);
  const h = '# T\n## 4. 引用\n';
  const render = body => renderDraft(h + body, ['---', 'title: T', '---'], [row], offered);
  const duplicate = '\r\n> “{{摘录A}}”\r\n> {{摘录A}}';
  assert.ok(render('{{摘录A}}' + duplicate).endsWith(literal + duplicate));
  for (const body of ['{{摘录Z}}', '{{摘录A}}（原文第 2 行）', '> “{{摘录A}}”（原文第 1 行）',
    '> “{{摘录A}}', '说法 {{摘录A}}', '{{摘录A}}{{摘录A}}', '    {{摘录A}}',
    '~~~\n{{摘录A}}\n~~~', '<pre>\n{{摘录A}}\n</pre>', '---\n{{摘录A}}', '## 5. 后记\n{{摘录A}}']) {
    assert.ok(render(body).endsWith(body), body);
  }
});

test('a complete menu echo binds both sides and consumes the selection once', () => {
  const literal = '> “Original”（原文第 1 行）', tag = '> {{摘录A}}';
  const h = '# T\n## 4. 关键引用\n';
  const render = s => renderDraft(h + s, [], ['Original'], new Map([[tag, literal]]));
  for (const start of [tag, '{{摘录A}}']) {
    const exact = start + ' → ' + literal;
    assert.ok(render(exact).endsWith(h + literal));
    assert.ok(render(exact + '\n' + tag).endsWith(literal + '\n' + tag));
    for (const bad of [exact.replace('Original', 'Changed'), exact.replace('1 行', '2 行'),
      exact.replace('摘录A', '摘录B'), exact + '。', exact + '（原文第 2 行）']) {
      assert.ok(render(bad).endsWith(h + bad));
    }
  }
});

test('a duplicate footer rule must enclose only unique selections before the trusted dated footer', () => {
  const literal = '> “Original”（原文第 1 行）', tag = '> {{摘录A}}';
  const h = '## 4. 关键引用', footer = '---\n*笔记整理于 2026-12-16*';
  const render = body => renderDraft('# T\n' + body, ['---', 'date: 2026-12-16', '---'], ['Original'], new Map([[tag, literal]]));
  const draft = [h, '---', '{{摘录A}}', footer].join('\n');
  const expected = [h, '', literal, footer].join('\n');
  for (const newline of ['\n', '\r\n']) {
    assert.ok(render(draft.replace(/\n/g, newline)).endsWith(expected.replace(/\n/g, newline)));
  }
  for (const bad of [draft.replace('12-16', '12-15'), draft + '\n后记', draft.replace(footer, '---'),
    draft.replace(footer, tag + '\n' + footer), draft.replace(footer, literal + '\n' + footer),
    draft.replace(footer, '额外结论\n' + footer), draft.replace(h, '## 5. 其他')]) {
    assert.ok(render(bad).endsWith(bad), bad);
  }
});

test('only a misplaced trusted footer before a complete selection block in empty section four can move', () => {
  const rows = ['First source line.', 'Second source line.'];
  const a = '> “First source line.”（原文第 1 行）', b = '> “Second source line.”（原文第 2 行）';
  const offered = new Map([['> {{摘录A}}', a], ['> {{摘录B}}', b]]);
  const h = '## 4. 关键引用（仅关键结论，必须标注原文行号）';
  const footer = '---\n*笔记整理于 2026-12-16*';
  const tail = a + '\n> {{摘录B}}';
  const render = body => renderDraft('# T\n' + body, ['---', 'title: T', 'created: 2026-12-16', '---'], rows, offered);
  const doc = [h, footer, '', tail].join('\n');
  const expected = [h, '', a, b, footer].join('\n');
  assert.ok(render(doc).endsWith(expected));
  assert.ok(render(doc + '\n\n').endsWith(expected + '\n\n'));
  assert.ok(render(doc.replace(/\n/g, '\r\n')).endsWith(expected.replace(/\n/g, '\r\n')));
  for (const body of [doc.replace('12-16', '12-15'), doc.replace(h, '## 1. 概述'), doc.replace(h, h + '\n正文'),
    doc.replace(a, a.replace('第 1 行', '第 2 行')), doc + '\n后记', doc + '\n{{摘录B}}',
    doc + '\n{{摘录A}}', doc + '\n{{摘录D}}', doc + '\n<!--注释-->', '~~~\n' + doc]) {
    assert.ok(render(body).endsWith(body), body);
  }
});

test('a bare selection in hidden HTML never becomes a source quotation', async () => {
  for (const open of ['<template>', '<div hidden>', '<div id="example" hidden>', '<div style="display:none">']) {
    const block = [open, '{{摘录A}}', open === '<template>' ? '</template>' : '</div>'].join('\n');
    const f = await setup({ options: { contextBudget: false }, generate(call, _, next) {
      return call.phase === 'reduce'
        ? textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', block)) : next();
    } });
    const result = await f.read();
    assert.ok(result.note.includes(block), open);
    assert.equal(result.qualityPassed, false, open);
    // The existing scanner can flag quoted HTML attribute values as
    // unverified. None may supply evidence or expand the selected source.
    assert.ok(result.citations.every(c => c.status !== 'verified' && c.quote !== replay.QUOTE), open);
  }
});

test('a multiline hidden container cannot supply the only citation, even as literal text', async () => {
  for (const open of ['<div\n  hidden>', '<div id="x"\r\n  style=\r\n"display:none">', '<div\n    HIDDEN="hidden">',
    '<div hidden>\n<div>content</div>', '<div style="visibility: hidden">\n<div>\n</div>']) {
    for (const content of ['{{摘录A}}', '> {{摘录A}}', '> “' + replay.QUOTE + '”（原文第 1 行）']) {
      const block = [open, content, '</div>'].join('\n');
      const f = await setup({ options: { contextBudget: false }, generate(call, _, next) {
        return call.phase === 'reduce'
          ? textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', block)) : next();
      } });
      const result = await f.read();
      assert.equal(result.qualityPassed, false, block);
      assert.ok(result.note.includes(content), block);
      assert.ok(result.citations.every(c => c.status !== 'verified'), block);
    }
  }
});

test('hidden markup leaves separate visible evidence intact', () => {
  const tag = '> {{摘录A}}', literal = '> “Original”（原文第 1 行）';
  const body = '# T\n## 4. 引用\n<div\n id="x" hidden>\n' + tag + '\n</div>\n<div\n class="info">\n';
  const out = renderDraft(body + tag + '\n</div>', [], ['Original'], new Map([[tag, literal]]));
  assert.ok(out.endsWith(body + literal + '\n</div>'));
  const after = '\n<div\n  hidden>\n{{摘录B}}\n</div>';
  const before = '# T\n## 4. 引用\n';
  const offered = new Map([[tag, literal], ['> {{摘录B}}', '> “Second”（原文第 2 行）']]);
  assert.ok(renderDraft(before + tag + after, [], ['Original', 'Second'], offered).endsWith(before + literal + after));
});

test('a visible styled block cannot hide an unsupported quote or an invalid selection', async () => {
  for (const content of ['> “不存在的引文”（原文第 2 行）', '{{摘录Z}}']) {
    const f = await setup({ options: { contextBudget: false }, generate(call, _, next) {
      return call.phase === 'reduce'
        ? textReply(draftFrom(call, { suffix: '<div style="color:red">\n' + content + '\n</div>' })) : next();
    } });
    const result = await f.read();
    assert.equal(result.qualityPassed, false, content);
  }
});

test('a code example in an HTML block or quote is neither a selection nor evidence', async () => {
  const tag = '> {{摘录A}}';
  for (const [open, close] of [['>~~~', '>~~~'], ['>\x60\x60\x60text', '>\x60\x60\x60'], ['<pre>', '</pre>'],
    ['<textarea>', '</textarea>'], ['<code>', '</code>']]) {
    const block = [open, tag, close].join('\n');
    const f = await setup({ options: { contextBudget: false }, generate(call, _, next) {
      return call.phase === 'reduce'
        ? textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', block)) : next();
    } });
    const result = await f.read();
    assert.ok(result.note.includes(block), open);
    assert.equal(result.qualityPassed, false, open);
    assert.deepEqual(result.citations, [], open);
  }
});

test('escaped HTML and inline backticks cannot hide a visible invalid selection', async () => {
  const ticks = '\x60'.repeat(3);
  for (const [before, after] of [['\\<!--', '-->'], [ticks + 'inline' + ticks, ticks + '\n' + ticks + 'inside' + ticks + '\n' + ticks]]) {
    const f = await setup({ options: { contextBudget: false }, generate(call, _, next) {
      return call.phase === 'reduce' ? textReply(draftFrom(call, {
        suffix: ['\n', before, '', '> {{摘录Z}}', '> “Unrelated.”（原文第 2 行）', '', after].join('\n')
      })) : next();
    } });
    const result = await f.read();
    assert.equal(result.qualityPassed, false, before);
    assert.ok(result.issues.some(s => s.includes('摘录标记')), before);
  }
});

test('excerpt selections use the same heading syntax as the structure checker', () => {
  const tag = '> {{摘录A}}', literal = '> “Original”（原文第 1 行）';
  for (const h of ['## 4、引用', '## 4．引用', '## 4 引用', '## 4. 引用']) {
    const draft = '# T\n' + h + '\n> ~~~\n> {{摘录A}}\n\n' + tag;
    const out = renderDraft(draft, [], ['Original'], new Map([[tag, literal]]));
    assert.ok(out.endsWith('> ~~~\n> {{摘录A}}\n\n' + literal), h);
  }
});

test('a visible unoffered selection in prose must fail even alongside valid evidence', async () => {
  const f = await setup({ options: { requireCitations: false }, generate(call, _, next) {
    return call.phase === 'reduce' ? textReply(draftFrom(call).replace('## 1. 概述', '## 1. 概述\n> {{摘录Z}}')) : next();
  } });
  const result = await f.read();
  assert.equal(result.qualityPassed, false);
  assert.ok(result.issues.some(s => s.includes('摘录标记')));
});

test('a tight budget or optional citations never authorizes an unoffered selection', async () => {
  for (const requireCitations of [true, false]) {
    const f = await setup({ options: { requireCitations }, model: { contextWindow: 8192 },
      countTokens: async call => ({
        count: call.phase === 'reduce' && call.messages[1].content.includes('{{摘录') ? 100000 : 200, kind: 'tokenizer'
      }),
      generate(call, _, next) {
        if (call.phase !== 'reduce') return next();
        assert.ok(!call.messages[1].content.includes('{{摘录'));
        assert.doesNotMatch(call.messages[0].content, /只写箭头左侧|摘录A/);
        assert.match(call.messages[0].content, /逐字引文不跨行/);
        if (requireCitations) assert.match(call.messages[1].content, /首条逐字引文：/);
        return textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', '> {{摘录A}}'));
      }
    });
    const result = await f.read();
    assert.equal(result.status, 'completed', result.error?.message);
    assert.ok(result.note.includes('> {{摘录A}}'));
    assert.equal(result.qualityPassed, false);
    assert.equal(attempts(f, 'reduce').length, 1);
  }
});

test('a selection marker in source text cannot select a different row', async () => {
  const lines = ['Original heading', '> {{摘录A}}'];
  const sha256 = require('node:crypto').createHash('sha256').update(lines.join('\n')).digest('hex');
  const f = await setup({ options: { maxChunks: 1, contextBudget: false }, generate(call) {
    if (call.phase === 'map') return textReply('Original heading');
    if (call.phase === 'reduce') {
      assert.ok(!call.messages[1].content.includes('{{摘录A}} →'));
      return textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', lines[1]));
    }
    return failed('invalid_output');
  } });
  f.ports.source = {
    async acquire() { return { id: 'literal', sha256, lineCount: 2, status: 'complete' }; },
    async readLines() { return { snapshotId: 'literal', sha256, complete: true,
      lines: lines.map((text, index) => ({ number: index + 1, text })) }; },
    async confirm() { return { snapshotIntact: true, inputStable: true }; }
  };
  const result = await f.read();
  assert.equal(result.status, 'completed', result.error?.message);
  assert.ok(result.note.includes(lines[1]));
  assert.ok(!result.note.includes('> “Original heading”'));
  assert.equal(result.qualityPassed, false);
});

test('unresolved selection tokens cannot hide behind another verified quote', async () => {
  const f = await setup({ options: { contextBudget: false }, generate(call, _, next) {
    return call.phase === 'reduce' ? textReply(draftFrom(call, { suffix: '> {{摘录Z}}' })) : next();
  } });
  const result = await f.read();
  assert.equal(result.qualityPassed, false);
  assert.ok(result.issues.some(s => s.includes('摘录标记')));
});

test('Reduce can copy a literal excerpt with its original physical line', async () => {
  const quote = replay.LINES[2].slice(0, replay.LINES[2].indexOf('。') + 1);
  const citation = '> “' + quote + '”（原文第 3 行）';
  const f = await setup({ model: { contextWindow: 8192 }, generate(call, _, next) {
    if (call.phase === 'reduce') {
      assert.match(call.messages[1].content, /可以原样复制的短引文/);
      assert.doesNotMatch(call.messages[1].content, /本节逐字引文统一|“…”|「…」/);
      assert.ok(call.messages[1].content.includes(citation));
      return textReply(draftFrom(call, { suffix: citation }));
    }
    if (call.phase === 'verify') {
      const value = reviewFrom(call);
      const block = sourceBlocks(call).find(row => row.startLine <= 3 && row.endLine >= 3);
      value.citationChecks.push({
        chunkId: block.chunkId, startLine: 3, endLine: 3, quote, sourceQuote: quote, location: '原文第 3 行', verified: true
      });
      return { status: 'completed', output: { kind: 'json', value }, ...observation };
    }
    return next();
  } });
  const result = await f.read();
  assert.equal(result.qualityPassed, true, result.issues.join('\n'));
  assert.deepEqual(result.citations.find(item => item.quote === quote),
    { quote, location: { startLine: 3, endLine: 3 }, status: 'verified' });
});

test('a brace-free blockquote selection requires one unambiguous whole-source offer in section four', () => {
  const text = 'Only the author’s words.';
  const source = ['', text, ''];
  const literal = '> “' + text + '”（原文第 2 行）';
  const tag = '> {{摘录A}}';
  const offered = new Map([[tag, literal]]);
  const short = '> 摘录A';
  const heading = '# T\n## 4. 关键引用\n';
  const render = (body, lines = source, choices = offered) =>
    renderDraft(heading + body, ['---', 'title: T', '---'], lines, choices);
  assert.ok(render(short).endsWith(literal));
  assert.ok(render(short + '\r\n---\r\nEnd').endsWith(literal + '\r\n---\r\nEnd'));
  assert.ok(render(short + '\n' + tag).endsWith(literal + '\n' + tag));
  assert.ok(render(tag + '\n' + short).endsWith(literal + '\n' + short));
  for (const body of ['摘录A', '> 摘录B', '> “摘录A”', short + '（原文第 5 行）', short + ' — more',
    '~~~\n' + short + '\n~~~', '<template>\n' + short + '\n</template>', '## 5. 解读\n' + short]) {
    assert.ok(render(body).endsWith(body));
  }
  assert.ok(render(short, source, new Map()).endsWith(short));
  assert.ok(render(short, source, new Map([...offered, ['> {{摘录B}}', literal]])).endsWith(short));
  assert.ok(render(short, ['Title', text]).endsWith(short));
  assert.ok(render(short, [text]).endsWith(short));
  const collision = '原文讨论摘录A的用法。';
  assert.ok(render(short, [collision], new Map([[tag, '> “' + collision + '”（原文第 1 行）']])).endsWith(short));
});

test('only an exact whole-source alternative to an offered selection gets its physical line before review', async () => {
  const quote = 'The station’s afternoon reading was stable.';
  const bare = '> “' + quote + '”';
  const row = bare + '（原文第 2 行）';
  const tag = '> {{摘录A}}';
  const lines = ['', quote, ''];
  const offered = new Map([[tag, row]]);
  const heading = '# T\n## 4. 引用\n';
  const render = (body, source = lines, choices = offered) =>
    renderDraft(heading + body, ['---', 'title: T', '---'], source, choices);
  assert.ok(render(bare).endsWith(row));
  assert.ok(render(bare + '\n' + tag).endsWith(row + '\n' + tag));
  assert.ok(render(tag + '\n' + bare).endsWith(row + '\n' + bare));
  for (const draft of [bare.replace('’', "'"), bare + '（原文第 3 行）', bare.slice(0, -2) + '”',
    '~~~\n' + bare + '\n~~~', '<template>\n' + bare + '\n</template>', '## 5. 其他\n' + bare]) {
    assert.ok(render(draft).endsWith(draft));
  }
  assert.ok(render(bare, [quote, quote]).endsWith(bare));
  assert.ok(render(bare, [quote]).endsWith(bare));
  assert.ok(render(bare, lines, new Map()).endsWith(bare));
  for (const [draft, altered] of [[bare, false], [bare, true], ['> 摘录A', false], ['> 摘录A', true]]) {
    const f = await setup({ options: { maxChunks: 1, contextBudget: false }, generate(call) {
      if (call.phase === 'map') return textReply('Reading recorded.');
      if (call.phase === 'reduce') return textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', draft));
      assert.equal(call.phase, 'verify');
      assert.ok(call.messages[1].content.includes(row));
      assert.ok(call.messages[0].content.includes('\\u2019'));
      const copied = altered ? quote.replace('’', "'") : quote;
      return textReply(JSON.stringify({
        sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
        issues: [], chunkChecks: [{ chunkId: '1', startLine: 1, endLine: 3, sourceExcerpt: quote, covered: true }],
        citationChecks: [{ chunkId: '1', startLine: 2, endLine: 2, quote: copied, sourceQuote: copied,
          location: '原文第 2 行', verified: true }]
      }).replaceAll('’', '\\u2019'));
    } });
    const sha256 = require('node:crypto').createHash('sha256').update(lines.join('\n')).digest('hex');
    f.ports.source = {
      async acquire() { return { id: 'excerpt', sha256, lineCount: 3, status: 'complete' }; },
      async readLines() { return { snapshotId: 'excerpt', sha256, complete: true,
        lines: lines.map((text, index) => ({ number: index + 1, text })) }; },
      async confirm() { return { snapshotIntact: true, inputStable: true }; }
    };
    const result = await f.read();
    assert.deepEqual(phases(f), ['map', 'reduce', 'verify']);
    assert.equal(result.qualityPassed, !altered, result.issues.join('\n'));
    assert.equal(result.citationVerification, altered ? 'unverified' : 'verified');
  }
});

test('short single-line inputs keep Map commentary out of the draft without bypassing citation checks', async () => {
  const quote = 'The café closes its doors at noon.';
  const commentary = 'The owners want a long lunch break.';
  const lines = ['', quote, ''];
  const sha256 = require('node:crypto').createHash('sha256').update(lines.join('\n')).digest('hex');
  const f = await setup({ typeHint: 'book', options: { maxChunks: 1, contextBudget: false }, generate(call) {
    if (call.phase === 'map') return textReply(commentary);
    if (call.phase === 'reduce') {
      assert.match(call.messages[0].content, /全文只有一行.*先选 \{\{摘录A\}\}.*只写箭头左侧/);
      assert.doesNotMatch(call.messages[0].content, /每条写作|仅复制给定的一条逐字引文/);
      assert.doesNotMatch(call.messages[1].content, /首条逐字引文：|必须标注原文行号/);
      assert.ok(call.messages[1].content.includes('> “' + quote + '”（原文第 2 行）'));
      assert.ok(!call.messages[1].content.includes(commentary));
      return textReply(draftFrom(call, { citationLine: null, suffix: '> “' + commentary + '”（原文第 2 行）' }));
    }
    return { status: 'completed', output: { kind: 'json', value: {
      sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
      issues: [], chunkChecks: [{ chunkId: '1', startLine: 1, endLine: 3, sourceExcerpt: quote, covered: true }],
      citationChecks: [{ chunkId: '1', startLine: 2, endLine: 2, quote: commentary,
        sourceQuote: commentary, location: '原文第 2 行', verified: true }]
    } }, ...observation };
  } });
  f.ports.source = {
    async acquire() { return { id: 'excerpt', sha256, lineCount: 3, status: 'complete' }; },
    async readLines() { return { snapshotId: 'excerpt', sha256, complete: true,
      lines: lines.map((text, index) => ({ number: index + 1, text })) }; },
    async confirm() { return { snapshotIntact: true, inputStable: true }; }
  };
  const result = await f.read();
  assert.deepEqual(phases(f), ['map', 'reduce', 'verify']);
  assert.equal(result.qualityPassed, false);
  assert.equal(result.citationVerification, 'mismatch');
});

test('a long opening line and its exception keep separate verbatim locators through review', async () => {
  const lines = [
    'The programme allows participants to borrow equipment and return it to any of the designated collection points on weekdays,',
    'except on public holidays.'
  ];
  assert.ok(lines[0].length > 120);
  const sha256 = require('node:crypto').createHash('sha256').update(lines.join('\n')).digest('hex');
  const quotes = lines.map((s, i) => '> “' + s + '”（原文第 ' + (i + 1) + ' 行）');
  const f = await setup({ typeHint: 'web', options: { maxChunks: 1, contextBudget: false }, generate(call) {
    if (call.phase === 'map') return textReply(lines.join(' '));
    if (call.phase === 'reduce') {
      assert.match(call.messages[0].content, /至少选一项.*只写箭头左侧/);
      assert.doesNotMatch(call.messages[0].content, /先选|每条写作/);
      for (const q of quotes) assert.ok(call.messages[1].content.includes(q));
      return textReply(draftFrom(call, { citationLine: null, suffix: quotes.join('\n\n') }));
    }
    assert.match(call.messages[0].content, /sourceExcerpt.*一个非空行.*不拼接/);
    return { status: 'completed', output: { kind: 'json', value: {
      sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
      issues: [], chunkChecks: [{ chunkId: '1', startLine: 1, endLine: 2, sourceExcerpt: lines[0].slice(0, 12), covered: true }],
      citationChecks: lines.map((s, i) => ({ chunkId: '1', startLine: i + 1, endLine: i + 1, quote: s,
        sourceQuote: s, location: '原文第 ' + (i + 1) + ' 行', verified: true }))
    } }, ...observation };
  } });
  f.ports.source = {
    async acquire() { return { id: 'opening', sha256, lineCount: 2, status: 'complete' }; },
    async readLines() { return { snapshotId: 'opening', sha256, complete: true,
      lines: lines.map((text, index) => ({ number: index + 1, text })) }; },
    async confirm() { return { snapshotIntact: true, inputStable: true }; }
  };
  const result = await f.read();
  assert.equal(result.qualityPassed, true, result.issues?.join('\n') || result.error?.message);
  assert.deepEqual(result.citations.map(row => row.location), [
    { startLine: 1, endLine: 1 }, { startLine: 2, endLine: 2 }
  ]);
});

function bindTranscript(f, rows) {
  const sha256 = require('node:crypto').createHash('sha256').update(rows.join('\n')).digest('hex');
  f.ports.source = {
    async acquire() { return { id: 'transcript', sha256, lineCount: rows.length, status: 'complete' }; },
    async readLines() { return { snapshotId: 'transcript', sha256, complete: true,
      lines: rows.map((text, index) => ({ number: index + 1, text })) }; },
    async confirm() { return { snapshotIntact: true, inputStable: true }; }
  };
}

test('transcript selections copy the exact clock and spacing before independent source verification', async () => {
  const quote = '[0:18:32.500]\t  讲者随后介绍了三个新的设计方案。';
  const rows = ['演示记录', '[00:02:00]', '[00:12:30] 好。', quote + '稍后再比较。'];
  for (const changed of [false, true]) {
    const f = await setup({ typeHint: 'video', options: { maxChunks: 1, contextBudget: false }, generate(call) {
      if (call.phase === 'map') return textReply('演示记录');
      const literal = '> “' + quote + '”（原文第 4 行）';
      if (call.phase === 'reduce') {
        assert.ok(call.messages[1].content.includes('> {{摘录B}} → ' + literal));
        return textReply(draftFrom(call, { citationLine: null }).replace('无直接引文。', '> {{摘录B}}'));
      }
      assert.equal(call.phase, 'verify');
      assert.ok(call.messages[1].content.includes(literal));
      const sourceQuote = changed ? quote.replace('32.500', '32.501') : quote;
      return { status: 'completed', output: { kind: 'json', value: {
        sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
        issues: [], chunkChecks: [{ chunkId: '1', startLine: 1, endLine: 4, sourceExcerpt: rows[0], covered: true }],
        citationChecks: [{ chunkId: '1', startLine: 4, endLine: 4, quote, sourceQuote, location: '原文第 4 行', verified: true }]
      } }, ...observation };
    } });
    bindTranscript(f, rows);
    const result = await f.read();
    assert.deepEqual(phases(f), ['map', 'reduce', 'verify']);
    assert.ok(result.note.includes(quote));
    assert.equal(result.qualityPassed, !changed, result.issues.join('\n'));
    assert.equal(result.citationVerification === 'verified', !changed);
  }
});

test('transcript examples retain the clock, and a reviewed literal substring remains valid during repair', async () => {
  const quote = 'There is a ten-minute break between the sessions.';
  const rows = ['[00:00:00] Example workshop', '[00:00:12] ' + quote];
  const example = '> “' + quote + '”（原文第 2 行）';
  const f = await setup({ typeHint: 'video', model: { contextWindow: 16000 },
    options: { maxRetries: 1, maxChunks: 1 }, generate(call) {
      if (call.phase === 'map') return textReply('The break lasts ten minutes.');
      if (call.phase === 'reduce') return textReply(draftFrom(call).split('## 2.')[0]);
      if (call.phase === 'repair') return textReply(draftFrom(call, { citationLine: null, suffix: example }));
      const complete = call.messages[1].content.includes('## 4. 引用');
      return { status: 'completed', output: { kind: 'json', value: {
        sourceChecked: true, coverage: true, citationsReal: complete, terminologyConsistent: true, languageConsistent: true,
        issues: [], chunkChecks: [{ chunkId: '1', startLine: 1, endLine: 2, sourceExcerpt: rows[0], covered: true }],
        citationChecks: complete ? [{ chunkId: '1', startLine: 2, endLine: 2, quote,
          sourceQuote: rows[1], location: '原文第 2 行', verified: true }] : []
      } }, ...observation };
    } });
  bindTranscript(f, rows);
  const result = await f.read();
  assert.equal(result.qualityPassed, true, result.issues?.join('\n') || result.error?.message);
  assert.deepEqual(phases(f), ['map', 'reduce', 'verify', 'repair', 'verify']);
  for (const phase of ['reduce', 'repair']) {
    assert.ok(attempts(f, phase)[0].messages[1].content.includes('> “' + rows[1] + '”（原文第 2 行）'));
  }
  assert.match(attempts(f, 'verify')[0].messages[0].content, /sourceExcerpt.*不拼接/);
  assert.deepEqual(result.citations, [{ quote, location: { startLine: 2, endLine: 2 }, status: 'verified' }]);
});

test('QC rejects a changed snapshot and distinguishes changed input from an unknown source', async t => {
  for (const mode of ['substituted-page', 'same-id-different-rows', 'changed-input', 'partial-source', 'unknown-source']) {
    await t.test(mode, async () => {
      const f = await setup({ model: { contextWindow: 8192 } });
      const source = f.ports.source;
      const acquire = source.acquire, readLines = source.readLines, confirm = source.confirm;
      if (mode === 'partial-source' || mode === 'unknown-source') {
        source.acquire = async (...args) => ({ ...await acquire(...args), status: mode === 'partial-source' ? 'partial' : 'unknown' });
        source.readLines = (snapshot, ...args) => readLines({ ...snapshot, status: 'complete' }, ...args);
      }
      if (mode === 'substituted-page' || mode === 'same-id-different-rows') {
        source.readLines = async (...args) => {
          const page = await readLines(...args);
          if (!attempts(f, 'reduce').length) return page;
          return mode === 'substituted-page' ? { ...page, snapshotId: 'foreign' }
            : { ...page, lines: page.lines.map(row => ({ ...row, text: row.text + ' altered' })) };
        };
      }
      if (mode === 'changed-input') {
        source.confirm = async (...args) => ({ ...await confirm(...args), inputStable: false });
      }
      const result = await f.read();
      const badReread = mode === 'substituted-page' || mode === 'same-id-different-rows';
      assert.equal(result.status, 'completed');
      assert.equal(result.sourceStatus, mode === 'partial-source' ? 'partial' : 'unknown');
      assert.equal(result.coverageComplete, !badReread);
      assert.equal(result.qualityPassed, mode === 'unknown-source');
      assert.equal(result.citationVerification, badReread ? 'unverified' : 'verified');
      if (badReread) {
        assert.equal(attempts(f, 'verify').length, 0);
        assert.deepEqual(result.evidence.citationEvidence, []);
        assert.match(result.issues.join('\n'), /source_changed/);
      }
    });
  }
});

test('a partial Map keeps ordered ranges and visible gaps, and an all-failed Map stops before Reduce', async () => {
  const f = await setup({ caseId: 'failed_chunk', options: { maxRetries: 3, contextBudget: false } });
  const result = await f.read();
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.failedChunks, ['2']);
  assert.equal(result.coverageComplete, true);
  assert.equal(result.qualityPassed, false);
  assert.match(result.note, /未成功精读的分块：2/);
  const [reduce] = attempts(f, 'reduce');
  assert.match(reduce.messages[0].content, /已知缺口：块 2/);
  assert.match(reduce.messages[1].content, /===== 块 1.+\n[\s\S]+===== 块 2.+\n精读失败/);
  assert.equal(attempts(f, 'repair').length, 0);

  const all = await setup({ generate: (call, _, next) => call.phase === 'map' ? failed('unavailable') : next() });
  assert.deepEqual(await all.read(), { status: 'failed', contractVersion: 1, stage: 'map',
    error: { code: 'unavailable', message: 'All Map chunks failed.' } });
  assert.ok(phases(all).every(phase => phase === 'map'));
});

test('a corrected draft is accepted only after another QC using the same snapshot; a failed repair preserves the draft', async t => {
  for (const mode of ['corrected', 'failed', 'failed_recheck']) {
    await t.test(mode, async () => {
      const f = await setup({ model: { contextWindow: 8192 }, options: { maxRetries: 1 },
        generate(call, _, next) {
          if (call.phase === 'reduce') return textReply(draftFrom(call, { citationLine: 2, suffix: '原稿的结束段。' }));
          if (call.phase === 'repair') {
            assert.match(call.messages[1].content, /"startLine":1,"endLine":1/);
            return mode === 'failed' ? failed('unavailable') :
              textReply(draftFrom(call, { citationLine: mode === 'corrected' ? 1 : 2, suffix: '修订稿的结束段。' }));
          }
          return next();
        }
      });
      const result = await f.read();
      assert.equal(result.status, 'completed');
      assert.equal(result.qualityPassed, mode === 'corrected');
      assert.equal(result.citationVerification, mode === 'corrected' ? 'verified' : 'mismatch');
      assert.deepEqual(attempts(f, 'verify').map(call => call.callId), mode === 'failed' ? ['verify'] : ['verify', 'verify-repair-1']);
      assert.ok(result.note.endsWith(mode === 'corrected' ? '修订稿的结束段。' : '原稿的结束段。'));
      if (mode !== 'corrected') assert.match(result.issues.join('\n'), /保留已有正文/);
      const [acquire, ...rest] = f.sourceCalls;
      assert.equal(acquire.name, 'acquire');
      assert.equal(rest.filter(item => item.name === 'confirm').length, 1);
      assert.ok(rest.every(item => item.args[0].sha256 === SOURCE_SHA256));
    });
  }
});

test('Reduce compresses ordered adjacent groups when direct rendering will not fit', async () => {
  const f = await setup({
    countTokens: async call => ({
      count: 100 + (call.messages[1].content.match(/░/g) || []).length * 8,
      kind: 'tokenizer'
    }),
    generate(call, _, next) {
      if (call.phase === 'map') return textReply('░'.repeat(150));
      if (call.phase === 'reduce' && call.callId !== 'reduce') return textReply('compressed ' + call.callId);
      return next();
    }
  });
  const result = await f.read();
  assert.equal(result.qualityPassed, true, result.issues?.join('\n'));
  const reductions = attempts(f, 'reduce');
  assert.deepEqual(reductions.map(call => call.callId), ['reduce-1-1', 'reduce-1-2', 'reduce']);
  assert.match(reductions[2].messages[1].content, /===== 块 1.+\ncompressed reduce-1-1\n\n===== 块 2.+\ncompressed reduce-1-2/);
});

test('Reduce fails on an oversized intermediate, no progress or exhaustion of three rounds', async t => {
  for (const mode of ['oversized', 'no_progress', 'round_limit']) {
    await t.test(mode, async () => {
      const f = await setup({
        countTokens: async call => {
          const markers = (call.messages[1].content.match(/░/g) || []).length;
          const count = call.callId === 'reduce' ? 3000 + markers
            : call.phase === 'reduce' && mode === 'oversized' ? 3000 : 100;
          return { count, kind: 'estimate' };
        },
        generate(call, _, next) {
          if (call.phase === 'map') return textReply('░'.repeat(100));
          if (call.phase === 'reduce' && call.callId !== 'reduce') {
            const round = Number(call.callId.split('-')[1]);
            return textReply('░'.repeat(mode === 'no_progress' ? 200 : 100 - round * 10));
          }
          return next();
        }
      });
      const result = await f.read();
      assert.equal(result.status, 'failed');
      assert.equal(result.stage, 'reduce');
      assert.equal(result.error.code, 'budget_exceeded');
      assert.match(result.error.message, { oversized: /single Map result/, no_progress: /no compression progress/, round_limit: /three intermediate rounds/ }[mode]);
      assert.deepEqual(attempts(f, 'reduce').map(call => call.callId), {
        oversized: [], no_progress: ['reduce-1-1'], round_limit: ['reduce-1-1', 'reduce-2-1', 'reduce-3-1']
      }[mode]);
    });
  }
});

test('denied authorization makes zero Provider calls, and a stopped Reduce has a typed error', async () => {
  const denied = await setup();
  denied.ports.authorizeModel = async () => 'denied';
  denied.provider.describeModel = denied.provider.countTokens = denied.provider.generate = () => assert.fail('Provider was called');
  const blocked = await denied.read();
  assert.equal(blocked.status, 'failed');
  assert.equal(blocked.stage, 'acquire');
  assert.equal(blocked.error.code, 'policy_denied');
  assert.deepEqual(denied.sourceCalls, []);

  const f = await setup({ generate: (call, _, next) => call.phase === 'reduce'
    ? { status: 'stopped', reason: 'length', ...observation } : next() });
  const result = await f.read();
  assert.equal(result.status, 'failed');
  assert.equal(result.stage, 'reduce');
  assert.equal(result.error.code, 'budget_exceeded');
  assert.equal(attempts(f, 'verify').length, 0);
});

test('cancellation interrupts non-cooperative Reduce and QC and discards late responses', { timeout: 5000 }, async t => {
  for (const phase of ['reduce', 'verify']) {
    await t.test(phase, async () => {
      const controller = new AbortController();
      let started, release;
      const ready = new Promise(resolve => { started = resolve; });
      const late = new Promise(resolve => { release = resolve; });
      const f = await setup({ signal: controller.signal, model: { contextWindow: 8192 },
        generate(call, signal, next) {
          if (call.phase !== phase) return next();
          started(signal);
          return late;
        }
      });
      const pending = f.read();
      const childSignal = await ready;
      controller.abort();
      const result = await pending;
      assert.equal(childSignal.aborted, true);
      assert.equal(result.status, 'cancelled');
      assert.equal(result.stage, phase);
      assert.equal(result.error.code, 'cancelled');
      const trace = f.events.slice();
      release(textReply('Late draft'));
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(f.events, trace);
      assert.equal(f.sourceCalls.some(item => item.name === 'confirm'), false);
      assert.equal(phases(f).at(-1), phase);
    });
  }
});
