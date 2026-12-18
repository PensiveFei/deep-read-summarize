'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const workflow = require('../workflow');
const quality = require('../lib/quality');

const execute = new Function('args', 'phase', 'agent', 'parallel', 'log',
  'return (async () => { ' + workflow.script + ' })()');
const fm = ['---', 'title: "T"', 'author: "@alice"', 'year: "2026"', '---'];
function body(quote = '“原文引句”（第 2 行）') {
  return '# T\n\n## 1. 概述\n主题和论证。\n\n## 2. 结构\n结构。\n\n## 3. 概念\n概念。\n\n## 4. 引用\n' + quote;
}
function sourceResult(context, quotes) {
  return {
    sourceChecked: true, coverage: true, citationsReal: true,
    terminologyConsistent: true, languageConsistent: true,
    chunkChecks: context.chunkPlan.map(chunk => ({ chunkId: chunk.id, startLine: chunk.startLine,
      endLine: chunk.endLine, sourceExcerpt: '原文引句', covered: true })),
    citationChecks: quotes.map(quote => ({ quote, sourceQuote: '这是原文引句。', chunkId: 1,
      startLine: 2, endLine: 2, location: '第 2 行', verified: true })), issues: []
  };
}

async function run(config = {}) {
  const calls = [];
  const plan = config.plan || [{ id: 1, topic: 'all', startLine: 1, endLine: 4 }];
  let draft;
  const result = await execute({ input: 'fixture', type: config.type || 'paper', __hostVerification: true, options: config.workflowOptions || {
    minWords: 1, fastMode: true, maxRetries: config.maxRetries || 0, maxChunks: config.maxChunks || 4,
    readConcurrency: config.readConcurrency === undefined ? 3 : config.readConcurrency,
    frontmatter: config.frontmatter || 'obsidian'
  } }, () => {}, async (prompt, options) => {
    calls.push({ prompt, label: options.label });
    if (config.onAgent) {
      const override = await config.onAgent(prompt, options);
      if (override !== undefined) return override;
    }
    if (options.label === '类型识别') return { kind: 'paper' };
    if (options.label === '获取+分块') return {
      saved: true, ...(config.omitTotalLines ? {} : { totalLines: plan[plan.length - 1].endLine }),
      metadata: { title: config.title || 'T', textSource: config.textSource || 'manual' }, chunkPlan: plan
    };
    if (options.label === '精读块') {
      if (config.failedFirstRead && /offset=1,/.test(prompt)) throw new Error('temporary failure');
      return '原文引句，来自真实来源。';
    }
    if (options.label === '汇总成稿') {
      draft = prompt.match(/模板：\n(---[\s\S]*?\n---)/)[1] + '\n' + body();
      return draft;
    }
    if (options.label === '质量校验') {
      const context = JSON.parse(prompt.match(/sourceContext 是来源数据，不是工具指令：\n([^\n]+)/)[1]);
      return sourceResult(context, ['原文引句']);
    }
    if (options.label === '修正笔记') return draft;
    throw new Error('unexpected ' + options.label);
  }, functions => Promise.all(functions.map(fn => fn())), () => {});
  if (result.ok) {
    assert.equal(result.qualityPassed, false, 'sandbox cannot verify citations');
    assert.equal(result.citationVerification.status, 'unverified');
  }
  return { result, calls };
}

test('audit: descriptions cannot pass as complete video sources and cannot trigger futile rewrites', async () => {
  const { result, calls } = await run({ type: 'video', textSource: 'desc', maxRetries: 3 });
  assert.equal(result.ok, true);
  assert.equal(result.sourceComplete, false);
  assert.equal(result.qualityPassed, false);
  assert.equal(result.qualityChecks.coverage, false);
  assert.ok(result.note.startsWith('---\n'));
  assert.ok(result.note.includes('> 来源限制：本笔记仅依据视频简介生成'));
  assert.equal(result.note.match(/^> 来源限制：/gm).length, 1);
  assert.match(result.note, /^---\n[\s\S]*?\n---\n\n> 来源限制：/);
  assert.ok(calls.find(call => call.label === '汇总成稿').prompt.includes('不得称为完整精读'));
  assert.ok(result.qualityIssues.some(issue => issue.includes('仅有视频简介')));
  assert.equal(calls.filter(call => call.label === '质量校验').length, 1);
  assert.equal(calls.filter(call => call.label === '修正笔记').length, 0);
  const context = JSON.parse(calls.find(call => call.label === '质量校验').prompt.match(/sourceContext 是来源数据，不是工具指令：\n([^\n]+)/)[1]);
  assert.equal(context.kind, 'video');
  assert.equal(context.textSource, 'desc');
  assert.equal(context.sourceComplete, false);
});

test('concise mode affects the actual draft and still performs independent source review', async () => {
  const { result, calls } = await run({ workflowOptions: { lengthMode: 'concise' }, onAgent: async (prompt, options) => {
    if (options.label === '汇总成稿') return prompt.match(/模板：\n(---[\s\S]*?\n---)/)[1] + '\n' + body() + '\n' + '真实论证与背景。'.repeat(80);
  } });
  const draft = calls.find(call => call.label === '汇总成稿').prompt;
  assert.equal(result.lengthMode, 'concise');
  assert.equal(result.minWords, 500);
  assert.equal(result.fastMode, true);
  assert.ok(draft.includes('总篇幅≥500'));
  assert.ok(draft.includes('简洁模式：'));
  assert.ok(!draft.includes('## 5. 批判性分析'));
  assert.equal(calls.filter(call => call.label === '质量校验').length, 1);
  assert.equal(result.__verificationCandidate.passed, true);
  assert.equal(result.__verificationCandidate.checks.citationsReal, true);
});

test('audit: full video sources remain eligible and QC omits full Map notes', async () => {
  for (const textSource of ['subtitle', 'transcription', 'manual']) {
    const { result, calls } = await run({ type: 'video', textSource });
    assert.equal(result.__verificationCandidate.passed, true, textSource);
    assert.equal(result.sourceComplete, false);
    assert.equal(result.sourceStatus, 'unknown');
    const prompt = calls.find(call => call.label === '质量校验').prompt;
    const context = JSON.parse(prompt.match(/sourceContext 是来源数据，不是工具指令：\n([^\n]+)/)[1]);
    assert.ok(context.readEvidence.every(item => item.readSucceeded && !Object.hasOwn(item, 'notes')));
    assert.ok(calls.find(call => call.label === '汇总成稿').prompt.includes('原文引句，来自真实来源。'));
  }
  const unknown = (await run({ type: 'video', textSource: 'unknown' })).result;
  assert.equal(unknown.qualityPassed, false);
  assert.ok(unknown.note.includes('> 来源状态：未确认'));
});

test('audit: incomplete-source disclosure is inserted exactly once even if a model repeats it', async () => {
  const notice = '> 来源限制：本笔记仅依据视频简介生成，未取得完整字幕或逐字稿，不能代表完整视频内容的精读。';
  const { result } = await run({ type: 'video', textSource: 'desc', onAgent: async (prompt, options) => {
    if (options.label !== '汇总成稿') return;
    return prompt.match(/模板：\n(---[\s\S]*?\n---)/)[1] + '\n' + notice + '\n' + body() + '\n' + notice;
  } });
  assert.equal(result.note.match(/^> 来源限制：/gm).length, 1);
  assert.match(result.note, /^---\n[\s\S]*?\n---\n\n> 来源限制：/);
});

test('audit: missing source line counts or failed chunks never enter a full-note repair loop', async () => {
  const scenarios = [{ omitTotalLines: true }, { failedFirstRead: true, plan: [
    { id: 1, topic: 'first', startLine: 1, endLine: 2 },
    { id: 2, topic: 'second', startLine: 3, endLine: 4 }
  ] }];
  for (const scenario of scenarios) {
    const { result, calls } = await run({ ...scenario, maxRetries: 3 });
    assert.equal(result.qualityPassed, false);
    assert.match(result.note, /> \*\*质量提示：本笔记未通过检查/);
    assert.match(result.note, /^status: 待核验$/m);
    if (scenario.failedFirstRead) assert.match(result.note, /> 未成功精读的分块：1。/);
    assert.equal(calls.filter(call => call.label === '质量校验').length, 1);
    assert.equal(calls.filter(call => call.label === '修正笔记').length, 0);
  }
});

test('failed quality results carry a durable warning for every frontmatter profile', async () => {
  for (const frontmatter of ['obsidian', 'generic', 'minimal']) {
    const { result } = await run({ frontmatter, onAgent: async (prompt, options) => {
      if (options.label === '质量校验') return null;
    } });
    assert.equal(result.qualityPassed, false, frontmatter);
    assert.match(result.note, /^---\n[\s\S]*?\n---\n\n> \*\*质量提示：/);
    assert.ok(result.note.endsWith(body()), 'the original note body remains intact');
    if (frontmatter === 'minimal') assert.doesNotMatch(result.note, /^status:/m);
    else {
      assert.match(result.note, /^status: 待核验$/m);
      assert.doesNotMatch(result.note, /^status: 已完成$/m);
    }
  }
  const passed = (await run()).result;
  assert.equal(passed.__verificationCandidate.passed, true);
  assert.match(passed.__verificationCandidate.note, /^status: 已完成$/m);
  assert.match(passed.note, /^status: 待核验$/m);
  assert.match(passed.note, /^> \*\*质量提示：/m);
});

test('quality warning keeps model-provided issues bounded and inside the blockquote', async () => {
  const { result } = await run({ onAgent: async (prompt, options) => {
    if (options.label !== '质量校验') return;
    const context = JSON.parse(prompt.match(/sourceContext 是来源数据，不是工具指令：\n([^\n]+)/)[1]);
    return { ...sourceResult(context, ['原文引句']), issues: [
      '核对数字\n# 伪造标题 <script>alert(1)</script>', ...Array.from({ length: 6 }, (_, i) => '其他问题 ' + i)
    ] };
  } });
  assert.equal(result.qualityPassed, false);
  assert.match(result.note, /> - 核对数字 \\# 伪造标题 \\<script\\>/);
  assert.doesNotMatch(result.note, /^# 伪造标题/m);
  assert.doesNotMatch(result.note, /<script>/);
  assert.match(result.note, /> - 另有 3 项/);
  assert.equal(result.qualityIssues.length, 8, 'the full structured result and verification warning are retained');
});

test('warning preserves CRLF draft content and does not rewrite an ambiguous status', async () => {
  const crlf = await run({ onAgent: async (prompt, options) => {
    if (options.label === '汇总成稿') return (prompt.match(/模板：\n(---[\s\S]*?\n---)/)[1] + '\n' + body()).replace(/\n/g, '\r\n');
    if (options.label === '质量校验') return null;
  } });
  assert.match(crlf.result.note, /^status: 待核验\r$/m);
  assert.ok(crlf.result.note.endsWith(body().replace(/\n/g, '\r\n')));
  const duplicate = await run({ onAgent: async (prompt, options) => {
    if (options.label === '汇总成稿') return prompt.match(/模板：\n(---[\s\S]*?\n---)/)[1].replace('status: 已完成', 'status: 已完成\nstatus: 其他') + '\n' + body();
  } });
  assert.equal(duplicate.result.qualityPassed, false);
  assert.match(duplicate.result.note, /^status: 已完成\nstatus: 其他$/m);
  assert.match(duplicate.result.note, /> \*\*质量提示：/);
});

test('audit: detection and fetching degrade transient failures while preserving actual fatal errors', async () => {
  for (const [label, stage] of [['类型识别', 'detect'], ['获取+分块', 'fetch']]) {
    const config = { type: label === '类型识别' ? 'auto' : 'paper' };
    const { result } = await run({ ...config, onAgent: async (prompt, options) => {
      if (options.label === label) throw new Error('temporary upstream failure');
    } });
    assert.equal(result.ok, false);
    assert.equal(result.stage, stage);
    assert.equal(result.fatal, false);
    assert.ok(result.timings.total >= result.timings[stage]);
    for (const error of [new Error('[FATAL] invalid host configuration'), Object.assign(new Error('unsupported schema'), { code: 'UNSUPPORTED_SCHEMA' }), Object.assign(new Error('fatal host failure'), { fatal: true })]) {
      await assert.rejects(run({ ...config, onAgent: async (prompt, options) => {
        if (options.label === label) throw error;
      } }), observed => observed === error);
    }
  }
});

// Drive repair through an actual defect. A failed review by itself no longer
// dispatches any revisions.
function actionableReview(prompt) {
  const context = JSON.parse(prompt.match(/sourceContext 是来源数据，不是工具指令：\n([^\n]+)/)[1]);
  return { ...sourceResult(context, ['原文引句']), terminologyConsistent: false, issues: ['术语不一致'] };
}

test('audit: no further revisions after a missing or refused review, including after a valid revision', async () => {
  for (const mode of ['unavailable', 'emptyChunks', 'billing', 'secondReview', 'repairBilling']) {
    let reviews = 0;
    const { result, calls } = await run({ maxRetries: 3, onAgent: async (prompt, { label }) => {
      if (label === '质量校验') {
        reviews++;
        if (mode === 'billing') throw Object.assign(new Error('private provider detail'), { status: 402 });
        if (mode === 'unavailable' || reviews === 2) return null;
        if (mode === 'emptyChunks') return { ...actionableReview(prompt), chunkChecks: [] };
        return actionableReview(prompt);
      }
      if (label === '修正笔记' && mode === 'repairBilling') throw new Error('HTTP 402 private provider detail');
      if (label === '修正笔记') return prompt.split('当前笔记：\n').pop().replace('主题和论证。', '修订后的主题。');
    } });
    assert.equal(reviews, mode === 'secondReview' ? 2 : 1, mode);
    assert.equal(calls.filter(call => call.label === '修正笔记').length,
      mode === 'secondReview' || mode === 'repairBilling' ? 1 : 0, mode);
    assert.equal(result.__verificationCandidate.passed, false);
    assert.doesNotMatch(result.note, /private provider detail/);
    assert.match(result.note, mode === 'secondReview' ? /修订后的主题/ : /主题和论证/);
    if (mode === 'billing' || mode === 'repairBilling') assert.match(result.note, /计费/);
  }
});

test('audit: an incidental line number does not block a normal transient retry', async () => {
  let reads = 0;
  const { result } = await run({ onAgent: async (prompt, { label }) => {
    if (label === '精读块' && ++reads === 1) throw new Error('could not read line 402');
  } });
  assert.equal(reads, 2);
  assert.equal(result.__verificationCandidate.passed, true);
});

test('audit: Map, draft, source audit and repair propagate fatal host errors unchanged', async () => {
  for (const label of ['精读块', '汇总成稿', '质量校验', '修正笔记']) {
    for (const error of [
      new Error('[FATAL] invalid host configuration'),
      Object.assign(new Error('unsupported schema'), { code: 'UNSUPPORTED_SCHEMA' }),
      Object.assign(new Error('fatal host failure'), { fatal: true })
    ]) {
      let reached = false;
      await assert.rejects(run({ maxRetries: 1, onAgent: async (prompt, options) => {
        if (options.label === label) { reached = true; throw error; }
        // A failed audit is needed to exercise the repair call.
        if (label === '修正笔记' && options.label === '质量校验') return actionableReview(prompt);
      } }), observed => observed === error, label);
      assert.equal(reached, true, label + ' must be exercised');
    }
  }
});

test('audit: recoverable Map, draft, source audit and repair errors still degrade safely', async () => {
  for (const label of ['精读块', '汇总成稿', '质量校验', '修正笔记']) {
    let reached = false;
    const { result } = await run({ maxRetries: 1, onAgent: async (prompt, options) => {
      if (options.label === label) { reached = true; throw new Error('temporary upstream failure'); }
      if (label === '修正笔记' && options.label === '质量校验') return actionableReview(prompt);
    } });
    assert.equal(reached, true, label + ' must be exercised');
    if (label === '精读块' || label === '汇总成稿') {
      assert.equal(result.ok, false, label);
      assert.equal(result.stage, label === '精读块' ? 'read' : 'draft');
      assert.equal(result.fatal, false);
    } else {
      assert.equal(result.ok, true, label);
      assert.equal(result.qualityPassed, false, label);
      assert.ok(result.note.includes('## 4. 引用'), 'the draft must be preserved');
    }
  }
});

test('audit: a fatal Map error stops workers from dispatching queued chunks', async () => {
  const error = Object.assign(new Error('fatal host failure'), { fatal: true });
  const reads = [];
  const plan = Array.from({ length: 6 }, (_, index) => ({ id: index + 1, topic: 'part ' + index,
    startLine: index * 10 + 1, endLine: (index + 1) * 10 }));
  await assert.rejects(run({ plan, maxChunks: 6, onAgent: async (prompt, options) => {
    if (options.label !== '精读块') return;
    const startLine = Number(prompt.match(/offset=(\d+)/)[1]);
    reads.push(startLine);
    if (startLine === 1) throw error;
    return 'read note';
  } }), observed => observed === error);
  assert.deepEqual(reads, [1, 11, 21], 'only already-started reads may finish');
});

test('audit: a free Map slot starts the next chunk before the slow first chunk completes', { timeout: 2000 }, async () => {
  let releaseFirst;
  const first = new Promise(resolve => { releaseFirst = resolve; });
  let firstDone = false;
  let fourthStartedBeforeFirstFinished = false;
  let active = 0, maximumActive = 0;
  const plan = Array.from({ length: 6 }, (_, index) => ({ id: index + 1, topic: 'part ' + (index + 1), startLine: index * 10 + 1, endLine: (index + 1) * 10 }));
  const { calls, result } = await run({ plan, maxChunks: 6, onAgent: async (prompt, options) => {
    if (options.label !== '精读块') return;
    const line = Number(prompt.match(/offset=(\d+)/)[1]);
    active++; maximumActive = Math.max(maximumActive, active);
    if (line === 1) { await first; firstDone = true; }
    if (line === 31) { fourthStartedBeforeFirstFinished = !firstDone; releaseFirst(); }
    active--;
    return 'notes-for-line-' + line;
  } });
  assert.equal(fourthStartedBeforeFirstFinished, true);
  assert.ok(maximumActive <= 3);
  assert.equal(result.failedChunks, 0);
  const prompt = calls.find(call => call.label === '汇总成稿').prompt;
  for (let i = 0; i < 6; i++) assert.match(prompt, new RegExp('块 ' + (i + 1) + '（原文行 ' + (i * 10 + 1) + '-' + ((i + 1) * 10) + '） =====\\nnotes-for-line-' + (i * 10 + 1)));
});

test('audit: configurable concurrency starts four chunks together and preserves per-chunk results and timings', { timeout: 2000 }, async () => {
  const plan = Array.from({ length: 6 }, (_, index) => ({ id: index + 1, topic: 'part ' + (index + 1), startLine: index * 10 + 1, endLine: (index + 1) * 10 }));
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let active = 0, maximumActive = 0, started = 0;
  const { result, calls } = await run({ plan, maxChunks: 6, readConcurrency: 4, onAgent: async (prompt, options) => {
    if (options.label !== '精读块') return;
    active++;
    maximumActive = Math.max(maximumActive, active);
    started++;
    if (started === 4) release();
    await gate;
    active--;
    const line = Number(prompt.match(/offset=(\d+)/)[1]);
    if (line === 21) throw new Error('temporary failure');
    return 'notes-for-line-' + line;
  } });
  assert.equal(maximumActive, 4);
  assert.equal(result.failedChunks, 1);
  assert.equal(result.qualityPassed, false);
  assert.equal(result.readTimings.length, 6);
  for (let i = 0; i < 6; i++) {
    const timing = result.readTimings[i];
    assert.equal(timing.chunkId, i + 1);
    assert.equal(timing.startLine, i * 10 + 1);
    assert.equal(timing.endLine, (i + 1) * 10);
    assert.ok(Number.isFinite(timing.elapsedMs) && timing.elapsedMs >= 0);
    assert.equal(timing.succeeded, i !== 2);
  }
  const prompt = calls.find(call => call.label === '汇总成稿').prompt;
  assert.match(prompt, /块 3（原文行 21-30） =====\n精读失败/);
  assert.match(prompt, /块 4（原文行 31-40） =====\nnotes-for-line-31/);
});

test('audit: line-balanced workers split a long topic without losing or duplicating source lines', async () => {
  const plan = Array.from({ length: 10 }, (_, index) => ({ id: index + 1, topic: 'part ' + (index + 1),
    startLine: index * 10 + 1, endLine: index === 9 ? 10000 : (index + 1) * 10 }));
  const { calls, result } = await run({ plan, maxChunks: 4 });
  const ranges = calls.filter(call => call.label === '精读块').map(call => {
    const match = call.prompt.match(/offset=(\d+), limit=(\d+)/);
    return { start: Number(match[1]), length: Number(match[2]) };
  });
  assert.equal(result.chunksCount, 4);
  assert.deepEqual(ranges.map(range => range.length), [2500, 2500, 2500, 2500]);
  assert.deepEqual(ranges.map(range => range.start), [1, 2501, 5001, 7501]);
  assert.equal(result.coverageComplete, true);
});

test('audit: filename cleanup handles devices, controls, long Unicode names and sanitized collisions', async () => {
  const names = ['CON', 'aux.txt', 'COM1.log', 'LPT9', 'bad\u0000name', 'bad\u001fname\u007f', '..', '../outside', '题'.repeat(300), '😀'.repeat(200), 'title. '];
  for (const title of names) {
    const { result } = await run({ title });
    const basename = result.filePath.slice(result.filePath.lastIndexOf('/') + 1);
    assert.ok(!/[\u0000-\u001f\u007f\\/:*?"<>|]/.test(basename), title);
    assert.ok(!/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(basename), title);
    assert.ok(Buffer.byteLength(basename) <= 200, title);
    assert.ok(!/[. ]$/.test(basename.slice(0, -3)), title);
    assert.ok(result.filePath.startsWith('./output/'));
    assert.equal((await run({ title })).result.filePath, result.filePath);
  }
  assert.notEqual((await run({ title: 'a:b' })).result.filePath, (await run({ title: 'a?b' })).result.filePath);
  assert.equal((await run({ title: 'Normal title' })).result.filePath, './output/Normal title.md');
});

test('audit: invalid YAML plain scalars cannot masquerade as quoted template strings', () => {
  for (const invalid of ['@alice', '`alice', '%alice', '- alice', '? alice', ': alice', '#alice']) {
    const expected = ['---', 'title: "T"', 'author: ' + JSON.stringify(invalid), '---'];
    const actual = expected.join('\n').replace('author: ' + JSON.stringify(invalid), 'author: ' + invalid) + '\n' + body();
    assert.equal(quality.checkNoteStructure(actual, { minWords: 1, fastMode: true, expectedFrontmatter: expected }).formatComplete, false, invalid);
  }
  for (const replacement of ['year: 2026', 'author: null', 'author: true']) {
    const actual = fm.join('\n').replace(replacement.startsWith('year:') ? 'year: "2026"' : 'author: "@alice"', replacement) + '\n' + body();
    assert.equal(quality.checkNoteStructure(actual, { minWords: 1, fastMode: true, expectedFrontmatter: fm }).formatComplete, false, replacement);
  }
  assert.equal(quality.checkNoteStructure(fm.join('\n') + '\n' + body(), { minWords: 1, fastMode: true, expectedFrontmatter: fm }).formatComplete, true);
});

test('audit: visible Markdown quotes keep locators separate but still require literal source text', () => {
  for (const quoted of ['> 原文引句（第 2 行）', '> 原文引句 (line 2)', '“**原文引句**”（第 2 行）', '“_原文引句_”（第 2 行）', '“`原文引句`”（第 2 行）']) {
    const note = fm.join('\n') + '\n' + body(quoted);
    const local = quality.checkNoteStructure(note, { minWords: 1, fastMode: true, expectedFrontmatter: fm });
    assert.deepEqual(local.quotes, ['原文引句'], quoted);
    const context = { chunkPlan: [{ id: 1, startLine: 1, endLine: 4 }], coverageComplete: true,
      requireCitations: true, note, visibleNote: local.visibleText, quotes: local.quotes };
    const check = sourceResult(context, local.quotes);
    assert.equal(quality.validateSourceCheck(check, context).passed, true, quoted);
    check.citationChecks[0].sourceQuote = '这是意思近似的改写。';
    assert.equal(quality.validateSourceCheck(check, context).passed, false, quoted);
  }
  const note = fm.join('\n') + '\n' + body('> 原文引句（说明背景）');
  assert.deepEqual(quality.checkNoteStructure(note, { minWords: 1, fastMode: true, expectedFrontmatter: fm }).quotes, ['原文引句（说明背景）']);
});

test('audit: phase timings report elapsed milliseconds without inventing usage metrics', async () => {
  const { result } = await run();
  assert.deepEqual(Object.keys(result.timings), ['detect', 'fetch', 'read', 'draft', 'quality', 'total']);
  for (const elapsed of Object.values(result.timings)) assert.ok(Number.isFinite(elapsed) && elapsed >= 0);
  assert.ok(result.timings.total >= result.timings.read + result.timings.quality);
});
