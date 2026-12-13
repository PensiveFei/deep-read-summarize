'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const legacyBudget = require('../lib/context-budget');
const { estimateTokens, createCounter, resolveBudget, boundaryScores, planChunks } = legacyBudget;
const planning = require('../lib/core/planning');
const { createLocalSource } = require('../lib/hosts/local-source');
const { normalizeWorkflowOptions } = require('../lib/options');
const plugin = require('../index');

const config = {
  contextWindow: 32768, outputReserve: 4096, systemReserve: 2048,
  toolReserve: 1024, safetyReserve: 1024, targetTokens: 4000,
  readMaxBytes: 1024, readMaxLines: 20
};

test('budget configuration is validated and normalization is idempotent', () => {
  const result = normalizeWorkflowOptions({ contextBudget: config });
  assert.deepEqual(normalizeWorkflowOptions(result), result);
  assert.deepEqual(result.contextBudget, config);
  assert.equal(normalizeWorkflowOptions().contextBudget, 'auto');
  assert.equal(normalizeWorkflowOptions({ contextBudget: false }).contextBudget, false);
  for (const bad of [true, [], { contextWindow: 1 }, { outputReserve: -1 }, { unknown: 3 }, { tokenizerDir: 'bad\npath' }]) {
    assert.throws(() => normalizeWorkflowOptions({ contextBudget: bad }), /contextBudget/);
  }
});

test('byte estimate handles Chinese, emoji, code and formulas; adapters are optional', async () => {
  const mixed = 'Hello 世界😀\nconst x = 3; $\\frac{a}{b}$';
  assert.equal(estimateTokens(mixed), Buffer.byteLength(mixed));
  assert.ok(estimateTokens('你好') > '你好'.length);
  const fallback = await createCounter({}, null);
  assert.equal(fallback.mode, 'estimated-tokens');
  const tiktoken = await createCounter({ encoding: 'o200k_base' }, null, async name => {
    assert.equal(name, 'js-tiktoken');
    return { getEncoding(encoding) {
      assert.equal(encoding, 'o200k_base');
      return { encode(value, allowed, disallowed) {
        assert.deepEqual(allowed, []); assert.deepEqual(disallowed, []);
        return Array.from(value);
      } };
    } };
  });
  assert.equal(tiktoken.mode, 'model-tokenizer');
  assert.equal(tiktoken.count('你好'), 2);
  const missing = await createCounter({ encoding: 'o200k_base' }, null, async () => { throw new Error('missing'); });
  assert.equal(missing.reason, 'tokenizer_unavailable');
  assert.equal(missing.count(mixed), estimateTokens(mixed));
});

test('local Hugging Face tokenizer receives the explicit offline model files', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-tokenizer-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'tokenizer.json'), '{"model":{"type":"BPE"}}');
  fs.writeFileSync(path.join(root, 'tokenizer_config.json'), '{"model_max_length":32768}');
  const counter = await createCounter({ tokenizerDir: root }, null, async name => {
    assert.equal(name, '@huggingface/tokenizers');
    return { Tokenizer: class {
      constructor(json, settings) { assert.equal(json.model.type, 'BPE'); assert.equal(settings.model_max_length, 32768); }
      tokenize(value) { return value.split(' '); }
    } };
  });
  assert.equal(counter.backend, 'huggingface-local');
  assert.equal(counter.count('test source'), 2);
});

test('real tiktoken adapter, when the optional peer is installed', async t => {
  try { require.resolve('js-tiktoken'); } catch (error) {
    if (process.env.DRS_REQUIRE_TOKENIZERS === '1') throw error;
    return t.skip('optional js-tiktoken peer not installed');
  }
  const counter = await createCounter({ encoding: 'o200k_base' }, null);
  assert.equal(counter.mode, 'model-tokenizer');
  assert.equal(counter.count('hello world'), 2);
  assert.ok(counter.count('你好世界') > 0);
});

test('real Hugging Face adapter on a small local WordPiece fixture', async t => {
  try { require.resolve('@huggingface/tokenizers'); } catch (error) {
    if (process.env.DRS_REQUIRE_TOKENIZERS === '1') throw error;
    return t.skip('optional Hugging Face peer not installed');
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-real-tokenizer-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tokenizer = { version: '1.0', truncation: null, padding: null, added_tokens: [],
    normalizer: null, pre_tokenizer: { type: 'Whitespace' }, post_processor: null, decoder: null,
    model: { type: 'WordPiece', unk_token: '[UNK]', continuing_subword_prefix: '##',
      max_input_chars_per_word: 100, vocab: { '[UNK]': 0, hello: 1, world: 2, '中': 3 } } };
  fs.writeFileSync(path.join(root, 'tokenizer.json'), JSON.stringify(tokenizer));
  fs.writeFileSync(path.join(root, 'tokenizer_config.json'), JSON.stringify({ unk_token: '[UNK]' }));
  const counter = await createCounter({ tokenizerDir: root }, null);
  assert.equal(counter.mode, 'model-tokenizer');
  assert.equal(counter.count('hello world'), 2);
});

test('capacity comes from an explicit declaration or optional host model metadata, never a guessed model window', async () => {
  const route = { provider: 'deepseek', model: 'fixture' };
  const agent = { model: { current: () => route } };
  const llm = { resolveModelInfo: async (provider, model) => {
    assert.equal(provider, route.provider); assert.equal(model, route.model);
    return { context: { contextWindow: 65536 }, defaultMaxTokens: 4096 };
  } };
  const automatic = await resolveBudget('auto', agent, llm);
  assert.equal(automatic.profile.contextWindow, 65536);
  assert.equal(automatic.profile.outputReserve, 4096);
  assert.equal(automatic.profile.capacitySource, 'parent-model-metadata');
  const explicit = await resolveBudget(config, agent, llm);
  assert.equal(explicit.profile.contextWindow, config.contextWindow);
  assert.equal(explicit.profile.inputBudget, 24576);
  assert.ok(explicit.profile.sourceBudget < explicit.profile.inputBudget);
  assert.equal((await resolveBudget('auto', {}, null)).reason, 'model_capacity_unavailable');
  assert.equal((await resolveBudget(false, agent, llm)).reason, 'disabled');
});

test('structural boundaries protect display math, fenced code and tables', () => {
  const lines = ['# First', 'Text.', '', '~~~js', 'const a = 2;', '~~~', '$$', 'a+b=c', '$$', '|a|b|', '|--|--|', '|1|2|', '# Next', 'more'];
  const scores = boundaryScores(lines);
  assert.equal(scores[3], -1); assert.equal(scores[4], -1);
  assert.equal(scores[6], -1); assert.equal(scores[7], -1);
  assert.equal(scores[9], -1); assert.equal(scores[10], -1);
  assert.equal(scores[11], 3);
});

function assertCoverage(plan, lines, profile) {
  assert.equal(plan.ok, true);
  let next = 1;
  for (const chunk of plan.chunks) {
    assert.equal(chunk.startLine, next);
    assert.ok(chunk.endLine >= next);
    assert.ok(chunk.estimatedTokens <= profile.sourceBudget);
    let pageNext = next;
    for (const page of chunk.readWindows) {
      assert.equal(page.startLine, pageNext);
      assert.ok(page.endLine - page.startLine + 1 <= profile.readMaxLines);
      let bytes = 0;
      for (let i = page.startLine; i <= page.endLine; i++) bytes += Buffer.byteLength(i + ': ' + lines[i - 1] + '\n');
      assert.ok(bytes <= profile.readMaxBytes);
      pageNext = page.endLine + 1;
    }
    assert.equal(pageNext, chunk.endLine + 1);
    next = pageNext;
  }
  assert.equal(next, lines.length + 1);
}

test('dynamic token chunks and read pages cover all lines exactly once', async () => {
  const { profile } = await resolveBudget(config, {}, null);
  const lines = Array.from({ length: 120 }, (_, i) => i % 20 === 0 ? '# Section ' + i :
    i % 10 === 0 ? '' : 'English 中文 mixed source. '.repeat(6));
  const plan = planChunks(lines, profile, estimateTokens, 8, 1);
  assertCoverage(plan, lines, profile);
  assert.ok(plan.chunks.length > 1);
  assert.ok(plan.chunks.some(c => c.readWindows.length > 1));
});

test('hard context and chunk ceilings never silently drop source lines', async () => {
  const { profile } = await resolveBudget(config, {}, null);
  const lines = Array.from({ length: 200 }, () => 'a'.repeat(400));
  assert.equal(planChunks(lines, profile, estimateTokens, 1).reason, 'chunk_limit_exceeded');
  assert.equal(planChunks(['a'.repeat(2000)], profile, estimateTokens, 12).reason, 'unreadable_long_line');
  assert.equal(planChunks(['a'], { ...profile, sourceBudget: 0 }, estimateTokens, 12).reason, 'insufficient_context_budget');
  assertCoverage(planChunks(lines, profile, estimateTokens, 12), lines, profile);
});

test('Core computes a budget from injected capacity in a sandbox without Node or a host', () => {
  const sandbox = { module: { exports: {} } };
  const filename = path.join(__dirname, '../lib/core/planning.js');
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
  const { resolveContextBudget, estimateTokens: estimate, planChunks: plan } = sandbox.module.exports;
  const resolved = resolveContextBudget('auto', { contextWindow: 8192, maxOutputTokens: 512 });
  assert.deepEqual(JSON.parse(JSON.stringify(resolved)), { profile: {
    contextWindow: 8192, outputReserve: 512, systemReserve: 2048, toolReserve: 819, safetyReserve: 410,
    inputBudget: 4403, sourceBudget: 3011, targetTokens: 12000
  } });
  const explicit = resolveContextBudget({ contextWindow: 4096, outputReserve: 256 }, { contextWindow: 8192, maxOutputTokens: 512 });
  assert.equal(explicit.profile.contextWindow, 4096);
  assert.equal(explicit.profile.outputReserve, 256);
  assert.equal(resolveContextBudget('auto', { contextWindow: null, maxOutputTokens: 512 }).reason, 'model_capacity_unavailable');
  assert.equal(resolveContextBudget(false).reason, 'disabled');
  assert.equal(estimate('汉🚲'), Buffer.byteLength('汉🚲'));
  const planned = plan(['汉🚲'], {
    budget: resolved.profile, readLimits: { maxLines: 1, maxLineChars: 3, maxBytes: 7 }, maxChunks: 1
  });
  assert.equal(planned.ok, true);
  assert.equal(planned.chunks[0].endLine, 1);
  assert.equal(estimateTokens, planning.estimateTokens);
  assert.equal(boundaryScores, planning.boundaryScores);
});

test('Core read windows fit the local SourcePort limits and cover each physical line once', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-planned-pages-'));
  const file = path.join(root, 'input.md');
  const readLimits = { maxLines: 2, maxBytes: 6, maxLineChars: 3 };
  const scope = createLocalSource({ root, readLimits });
  t.after(() => {
    scope.dispose();
    fs.rmSync(file, { force: true });
    fs.rmdirSync(root);
  });
  const lines = ['甲', 'AB', '', '🚲', '尾', '🚲', 'X', 'Y', 'Z'];
  fs.writeFileSync(file, lines.join('\r\n') + '\r\n', 'utf8');
  const signal = new AbortController().signal;
  const snapshot = await scope.source.acquire({ kind: 'local_text', ref: 'input.md' }, signal);
  const { profile: budget } = planning.resolveContextBudget('auto', { contextWindow: 8192, maxOutputTokens: 512 });
  const counted = [];
  const result = planning.planChunks(lines, {
    budget, readLimits, maxChunks: 1, countTokens(text, lineNumber) {
      counted.push([text, lineNumber]);
      return lineNumber;
    }
  });
  assert.equal(result.ok, true);
  assert.equal(snapshot.lineCount, lines.length);
  assert.deepEqual(counted, lines.map((line, i) => [(i + 1) + ': ' + line + '\n', i + 1]));
  assert.equal(result.totalTokens, 54);
  assert.equal(result.chunks[0].estimatedTokens, 54 + 5 * 64);
  const covered = [];
  const windows = result.chunks[0].readWindows;
  assert.deepEqual(windows.map(page => [page.startLine, page.endLine]), [[1, 2], [3, 4], [5, 5], [6, 7], [8, 9]]);
  for (const window of windows) {
    const page = await scope.source.readLines(snapshot, window, signal);
    assert.equal(page.complete, true);
    assert.equal(page.snapshotId, snapshot.id);
    assert.equal(page.sha256, snapshot.sha256);
    assert.ok(page.lines.length <= readLimits.maxLines);
    assert.ok(Buffer.byteLength(page.lines.map(line => line.text).join('\n')) <= readLimits.maxBytes);
    covered.push(...page.lines);
  }
  assert.deepEqual(covered, lines.map((text, i) => ({ number: i + 1, text })));

  // The compatibility wrapper still accounts for DSH's rendered row prefix.
  assert.deepEqual(planChunks(lines, { ...budget, readMaxLines: 2, readMaxBytes: 6, readMaxLineChars: 3 },
    estimateTokens, 1), { ok: false, reason: 'unreadable_long_line', line: 1 });
});

const structuredPlan = {
  budget: { inputBudget: 900, sourceBudget: 440, targetTokens: 240 },
  readLimits: { maxLines: 10, maxBytes: 1000, maxLineChars: 200 },
  maxChunks: 8, countTokens: () => 72
};

test('Core keeps headings with fenced code, formulas and tables when the hard budget fits', () => {
  const fence = '\x60'.repeat(3);
  const lines = [
    '# Intro', 'Start.', 'Paragraph text.',
    '# Code', fence + 'js', 'one', 'two', fence,
    '# Math', '$$', 'x + y', '$$',
    '# Table', '| a | b |', '| - | - |', '| 1 | 2 |'
  ];
  const result = planning.planChunks(lines, structuredPlan);
  assert.equal(result.ok, true);
  assert.deepEqual(result.chunks.map(chunk => [chunk.startLine, chunk.endLine, chunk.forcedBoundary]),
    [[1, 3, false], [4, 8, false], [9, 12, false], [13, 16, false]]);
  assert.ok(result.chunks.every(chunk => chunk.estimatedTokens <= structuredPlan.budget.sourceBudget));
  assert.deepEqual(planning.planChunks(lines, structuredPlan), result);
});

test('Core marks mandatory cuts inside a fence and still covers all lines', () => {
  const lines = ['# Code', '~~~js', ...Array(16).fill('line'), '~~~'];
  const result = planning.planChunks(lines, { ...structuredPlan, maxChunks: 4 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.chunks.map(chunk => [chunk.startLine, chunk.endLine, chunk.forcedBoundary]),
    [[1, 5, true], [6, 10, true], [11, 15, true], [16, 19, false]]);
  assert.ok(result.chunks.every(chunk => chunk.estimatedTokens <= structuredPlan.budget.sourceBudget));
});

test('Core separates an unreadable line, an indivisible over-budget line and a chunk ceiling', () => {
  assert.deepEqual(planning.planChunks(['ok', '🚲'], {
    ...structuredPlan, readLimits: { ...structuredPlan.readLimits, maxBytes: 3 }
  }), { ok: false, reason: 'unreadable_long_line', line: 2 });
  assert.deepEqual(planning.planChunks(['x'.repeat(201)], structuredPlan),
    { ok: false, reason: 'unreadable_long_line', line: 1 });
  assert.deepEqual(planning.planChunks(['a line that fits the page'], { ...structuredPlan, countTokens: () => 440 }), {
    ok: false, reason: 'line_exceeds_context_budget', line: 1, totalTokens: 441, maxChunks: 8, sourceBudget: 440
  });
  assert.deepEqual(planning.planChunks(Array(6).fill('line'), { ...structuredPlan, maxChunks: 1 }),
    { ok: false, reason: 'chunk_limit_exceeded', totalTokens: 438, maxChunks: 1, sourceBudget: 440 });
  assert.deepEqual(planning.planChunks(['line'], { ...structuredPlan, budget: { ...structuredPlan.budget, sourceBudget: 0 } }),
    { ok: false, reason: 'insufficient_context_budget' });
  assert.deepEqual(planning.planChunks(['line'], { ...structuredPlan, readLimits: { ...structuredPlan.readLimits, maxLines: 0 } }),
    { ok: false, reason: 'invalid_read_limits' });
  assert.deepEqual(planChunks(['line'], {
    ...structuredPlan.budget, readMaxBytes: 1000, readMaxLines: 10, readMaxLineChars: 200
  }, () => 440, 8), { ok: false, reason: 'chunk_limit_exceeded', totalTokens: 441, maxChunks: 8, sourceBudget: 440 });
});

test('Core uses the byte estimate without a tokenizer and rejects invalid counts', async () => {
  const lines = ['中文🚲', 'plain'];
  const options = { ...structuredPlan, countTokens: undefined };
  const missing = await createCounter({ encoding: 'o200k_base' }, null, async () => { throw new Error('missing peer'); });
  assert.equal(missing.mode, 'estimated-tokens');
  assert.equal(missing.reason, 'tokenizer_unavailable');
  const fallback = planning.planChunks(lines, options);
  assert.equal(fallback.ok, true);
  assert.equal(fallback.totalTokens, lines.reduce((sum, line, i) => sum + Buffer.byteLength((i + 1) + ': ' + line + '\n') + 1, 0));
  assert.deepEqual(planning.planChunks(lines, { ...options, countTokens: missing.count }), fallback);
  for (const count of [-1, 1.5, NaN, 1n, '1', undefined]) {
    assert.deepEqual(planning.planChunks(lines, { ...options, countTokens: () => count }),
      { ok: false, reason: 'invalid_tokenizer_count', line: 1 });
  }
});

// Full tool entry: real workflow VM, real host source snapshot, deterministic
// agent stand-ins. No external model, network, or paid requests.
function fixture(t, lines, mapLength = 10, fetchFields = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-budget-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let tool;
  const calls = [];
  let plans = [];
  const engine = { start({ script, args }) {
    const result = vm.runInNewContext('(async () => {\n' + script + '\n})()', {
      args, phase() {}, log() {}, parallel: tasks => Promise.all(tasks.map(task => task())),
      async agent(prompt, options) {
        calls.push({ label: options.label, prompt });
        if (options.label === '获取+分块') {
          const file = prompt.match(/目标文件：(.+?)（先创建目录/)[1];
          fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.join('\n'));
          return { saved: true, totalLines: lines.length, metadata: { title: 'Budget fixture' },
            chunkPlan: [{ id: 1, topic: 'Complete', startLine: 1, endLine: lines.length }], ...fetchFields };
        }
        if (options.label === '精读块') return 'a'.repeat(mapLength);
        if (options.label === '分层汇总') return 'Condensed result with source locations.';
        if (options.label === '汇总成稿') return prompt.match(/模板：\n(---[\s\S]*?\n---)/)[1] +
          '\n# Note\n\n## 1. 概述\nSummary.\n\n## 2. 结构拆解\nDetails.\n\n## 3. 关键概念与术语表\nConcepts.\n\n## 4. 关键引用\nNo verbatim quotes.';
        if (options.label === '全局一致性核验') return { terminologyConsistent: true, languageConsistent: true, issues: [] };
        if (options.label === '分块原文核验') return { sourceChecked: true, covered: true, sourceExcerpt: 'source', terminologyConsistent: true, languageConsistent: true, citationChecks: [], issues: [] };
        if (options.label === '质量校验') return { sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true, chunkChecks: [{ chunkId: 1, startLine: 1, endLine: lines.length, sourceExcerpt: 'source', covered: true }], citationChecks: [], issues: [] };
        throw new Error('unexpected label ' + options.label);
      }
    }).then(value => {
      if (value.__cachePrepared) plans.push(value.chunkPlan);
      return { stopReason: 'completed', value };
    });
    return { result, dispose: async () => {} };
  } };
  plugin.apply({ get(name) { return name === 'tools' ? { register(value) { tool = value; } } : engine; }, skills: { register() {} } });
  return { calls, get plans() { return plans; }, run: extra => tool.execute({ input: 'fixture', type: 'web',
    options: { tempDir: root, minWords: 1, fastMode: true, requireCitations: false, maxChunks: 8, contextBudget: config, ...extra } }, { agent: {} }) };
}

test('host replans actual saved source, uses paged reads and bounded hierarchical reduce', async t => {
  const lines = Array.from({ length: 200 }, (_, i) => 'source 中文 ' + i + ' ' + 'text '.repeat(24));
  const f = fixture(t, lines, 8000);
  const result = await f.run();
  assert.equal(result.ok, true);
  assert.equal(f.calls.filter(c => c.label === '获取+分块').length, 1);
  assert.equal(f.plans.length, 2);
  assert.equal(f.plans[0].length, 1);
  assert.ok(f.plans[1].length > 1);
  assert.ok(f.calls.some(c => c.label === '精读块' && c.prompt.includes('必须读取全部页')));
  assert.ok(f.calls.some(c => c.label === '分层汇总'));
  assert.ok(result.contextBudget.reduceRounds > 0);
  assert.equal(result.contextBudget.capacitySource, 'explicit');
  assert.equal(result.contextBudget.parentHistoryUnknown, true);
  assert.ok(f.calls.some(c => c.label === '分块原文核验'));
  assert.equal(result.coverageComplete, true);
});

test('host reports insufficient hard budget before invoking Map agents', async t => {
  const f = fixture(t, Array.from({ length: 200 }, () => 'a'.repeat(400)));
  const result = await f.run({ maxChunks: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'context_budget');
  assert.equal(result.contextBudget.reason, 'chunk_limit_exceeded');
  assert.equal(f.calls.filter(c => c.label === '精读块').length, 0);
});

test('a single oversized Map response fails explicitly before the Reduce call', async t => {
  const f = fixture(t, ['source', 'second'], 30000);
  const result = await f.run();
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'context_budget');
  assert.equal(f.calls.filter(c => c.label === '汇总成稿').length, 0);
  assert.equal(f.calls.filter(c => c.label === '分层汇总').length, 0);
});

test('budgeted checkpoint prompts preserve cache identity across repeated runs', async t => {
  const lines = Array.from({ length: 60 }, (_, i) => 'source ' + i + ' text '.repeat(25));
  const f = fixture(t, lines);
  const option = { resumeReads: true, readCacheIdentity: 'fixture/model@v1;temperature=0' };
  const first = await f.run(option);
  assert.equal(first.ok, true);
  assert.equal(first.readResume.saved, first.chunksCount);
  const count = f.calls.filter(c => c.label === '精读块').length;
  const second = await f.run(option);
  assert.equal(second.ok, true);
  assert.equal(second.readResume.resumed, first.chunksCount);
  assert.equal(f.calls.filter(c => c.label === '精读块').length, count);
});

test('host retries planning with byte estimates when the tokenizer fails during counting', async t => {
  t.mock.method(legacyBudget, 'resolveBudget', async (...args) => {
    const budget = await resolveBudget(...args);
    return { profile: { ...budget.profile, mode: 'model-tokenizer', backend: 'fixture' },
      count() { throw new Error('tokenizer counting failed'); } };
  });
  const f = fixture(t, ['source first line', 'source second line']);
  const result = await f.run();
  assert.equal(result.ok, true);
  assert.equal(result.coverageComplete, true);
  assert.equal(result.contextBudget.mode, 'estimated-tokens');
  assert.equal(result.contextBudget.backend, 'utf8-bytes');
  assert.equal(result.contextBudget.reason, 'tokenizer_count_failed');
  assert.ok(f.calls.some(call => call.label === '精读块'));
});

test('unknown model capacity preserves the legacy character path', async t => {
  const f = fixture(t, ['source', 'second']);
  const result = await f.run({ contextBudget: 'auto' });
  assert.equal(result.ok, true);
  assert.equal(result.contextBudget.mode, 'characters');
  assert.equal(result.contextBudget.reason, 'model_capacity_unavailable');
  assert.equal(f.plans.length, 1);
  assert.equal(f.calls.filter(c => c.label === '精读块').length, 1);
});

test('budgeted reads cover the snapshot even when the fetch count is missing or wrong', async t => {
  const lines = ['source', 'second', 'last'];
  for (const totalLines of [undefined, 1, 9]) {
    const f = fixture(t, lines, 10, { totalLines, chunkPlan: [{ id: 1, topic: 'tail', startLine: 2, endLine: 3 }] });
    const result = await f.run();
    assert.equal(result.ok, true);
    assert.equal(result.coverageComplete, false);
    assert.equal(result.qualityPassed, false);
    const plan = f.plans[1];
    assert.equal(plan[0].startLine, 1);
    assert.equal(plan[plan.length - 1].endLine, lines.length);
    assert.ok(f.calls.some(call => call.label === '精读块'));
  }
});

test('host snapshot supplies the Map ranges even without usable suggested ranges', async t => {
  for (const chunkPlan of [[], [{ topic: 'tail', startLine: 4, endLine: 9 }]]) {
    const f = fixture(t, ['source', 'second', 'last'], 10, { totalLines: 9, chunkPlan });
    const r = await f.run();
    assert.equal(r.ok, true);
    assert.equal(r.coverageComplete, false);
    assert.equal(f.plans[1][0].startLine, 1);
    assert.equal(f.plans[1].at(-1).endLine, 3);
    assert.ok(f.calls.some(call => call.label === '精读块'));
  }
});

test('character reads use the saved EOF even with a stale balance plan, bad count or missing ranges', async t => {
  const lines = ['source', 'second', 'last'];
  for (const totalLines of [1, 9, undefined, 3.7, 3]) {
    const f = fixture(t, lines, 10, {
      totalLines,
      chunkPlan: totalLines === 3 ? [] : [{ id: 1, topic: 'first', startLine: 1, endLine: 1 }],
      balancePlan: { totalLines, candidates: [{ groups: 2, endLines: [1, totalLines] }] }
    });
    const r = await f.run({ contextBudget: false, maxChunks: 2 });
    assert.equal(r.ok, true);
    assert.equal(r.contextBudget.mode, 'characters');
    assert.equal(r.coverageComplete, totalLines === 3);
    if (totalLines !== 3) assert.equal(r.qualityPassed, false);
    assert.equal(f.calls.filter(c => c.label === '获取+分块').length, 1);
    const reads = f.calls.filter(c => c.label === '精读块');
    assert.ok(reads.length <= 2);
    let next = 1;
    for (const { prompt } of reads) {
      const [, offset, limit] = prompt.match(/offset=(\d+), limit=(\d+)/);
      assert.equal(Number(offset), next);
      next += Number(limit);
    }
    assert.equal(next, lines.length + 1, 'every saved line must reach a reader exactly once');
  }
});

test('corrected character ranges survive checkpoint reuse without another Map call', async t => {
  const f = fixture(t, ['source', 'second', 'last'], 10, {
    totalLines: 1, chunkPlan: [{ topic: 'original', startLine: 1, endLine: 1 }]
  });
  const options = { contextBudget: 'auto', maxChunks: 1, resumeReads: true, readCacheIdentity: 'test/v1' };
  const first = await f.run(options);
  assert.equal(first.readTimings[0].endLine, 3);
  assert.equal(first.readResume.saved, 1);
  const second = await f.run(options);
  assert.equal(second.readResume.resumed, 1);
  assert.equal(second.coverageComplete, false);
  assert.equal(f.calls.filter(c => c.label === '精读块').length, 1);
});

test('disabling citations does not bypass verification of chunk excerpts in parallel QC', async t => {
  const f = fixture(t, Array.from({ length: 80 }, () => 'plain text '.repeat(12)));
  const result = await f.run();
  assert.ok(f.calls.some(c => c.label === '分块原文核验'));
  assert.equal(result.citationVerification.status, 'not_applicable');
  assert.equal(result.qualityChecks.sourceChecked, false);
  assert.equal(result.qualityPassed, false);
  assert.match(result.note, /分块 1.*摘录/);
});
