'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const files = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { test } = require('node:test');
const vm = require('node:vm');

const plugin = require('../index');
const { createDshHostAdapter } = require('../lib/hosts/dsh/adapter');
const { DEEPSEEK_ORIGIN } = require('../lib/providers/deepseek');
const fixture = require('./fixtures/f03/replay.cjs');

const FIXTURE = path.join(__dirname, 'fixtures/e2e/source.md');
const LEGACY = { ok: true, filePath: './output/legacy.md', note: '# Existing result', qualityPassed: false,
  qualityIssues: ['仍待核验'], failedChunks: 0 };
const OPTIONS = { minWords: 1, lengthMode: 'concise', maxChunks: 2, readRetries: 0, contextBudget: false };

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function workspace(t) {
  const tmp = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tmp, 'drs-dsh-adapter-'));
  const source = path.join(root, 'source.md');
  fs.copyFileSync(FIXTURE, source);
  t.after(() => {
    const resolved = fs.realpathSync.native(root);
    assert.equal(path.dirname(resolved), tmp);
    assert.match(path.basename(resolved), /^drs-dsh-adapter-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return { root, source };
}

function replyFor(phase, messages, { citationLine, failMap, autoKind }) {
  const body = messages.find(item => item.role === 'user').content;
  if (phase === 'classify') return { kind: autoKind };
  if (phase === 'map') {
    if (failMap && !body.startsWith('1: ')) return null;
    assert.match(body, /^\d+: /);
    return '完成这一块的精读。';
  }
  if (phase === 'reduce') {
    const template = /模板：\n(---[\s\S]*?\n---)/.exec(body);
    assert.ok(template, 'Core supplies the current Markdown template');
    return [template[1], '# 写清提交信息', '', '## 1. 概述', '写清改动原因。', '## 2. 结构', '说明验证结果。',
      '## 3. 概念', '一次提交解决一个问题。', '## 4. 引用', '“' + fixture.QUOTE + '”（第 ' + citationLine + ' 行）'].join('\n');
  }
  assert.equal(phase, 'verify');
  const ranges = [...body.matchAll(/^块 (\d+)（原文行 (\d+)–(\d+)）\n((?:^\d+: .*\n)+)/gm)]
    .map(([, chunkId, start, end, rows]) => {
      const startLine = Number(start), endLine = Number(end);
      const expected = fixture.LINES.slice(startLine - 1, endLine);
      assert.deepEqual(rows.slice(0, -1).split('\n'), expected.map((line, i) => (i + startLine) + ': ' + line));
      return { chunkId, startLine, endLine, covered: true, sourceExcerpt: expected.find(line => line.trim()) };
    });
  assert.ok(ranges.length);
  return {
    sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
    issues: [], chunkChecks: ranges, citationChecks: [{
      chunkId: ranges[0].chunkId, startLine: 1, endLine: 1, quote: fixture.QUOTE, sourceQuote: fixture.QUOTE, location: '第 1 行', verified: true
    }]
  };
}

function host(ws, { config, lifecycle = false, missing = [], citationLine = 1, failMap = false,
  autoKind = 'paper', onResolve, onBytes, onStage, onDispose } = {}) {
  const starts = [], disposals = [], fetched = [], registrations = [], releases = [];
  const resolutions = [], dependencies = [];
  const tools = new Map(), skills = new Map();
  const agent = { model: { current: () => ({ provider: 'fixture-host', model: 'fixture-model' }) } };
  const engine = {
    start(input) {
      starts.push(input);
      return {
        result: Promise.resolve().then(async () => {
          if (input.meta.name === 'deep-read-summarize') return { stopReason: 'completed', value: LEGACY };
          assert.equal(input.meta.name, 'deepread-managed-stage');
          const executeStage = () => vm.runInNewContext('(async () => {\n' + input.script + '\n})()', {
            args: input.args,
            agent(prompt, options) {
              assert.equal(input.parent, agent);
              assert.deepEqual([options.provider, options.model], ['fixture-host', 'fixture-model']);
              const messages = JSON.parse(prompt.split('\n\nModel messages (JSON):\n')[1]);
              return replyFor(options.phase, messages, { citationLine, failMap, autoKind });
            }
          });
          const value = onStage ? await onStage(input, executeStage) : await executeStage();
          return { stopReason: 'completed', value };
        }),
        async dispose() {
          disposals.push(input);
          await onDispose?.(input);
        }
      };
    }
  };
  const services = {
    tools: { register(definition) {
      registrations.push(definition);
      tools.set(definition.name, definition);
      return () => { releases.push('tool'); tools.delete(definition.name); };
    } },
    workflowEngine: engine,
    fs: {
      async resolve(filename, { cwd, signal }) {
        signal.throwIfAborted();
        assert.equal(cwd, ws.root, 'relative paths use the calling session directory');
        const target = path.resolve(cwd, filename);
        resolutions.push(target);
        return { targetKey: onResolve?.(target) ?? target };
      },
      processPath(target) { return target.targetKey; },
      async stat(target, signal) {
        signal.throwIfAborted();
        try {
          const s = await files.stat(target.targetKey, { bigint: true });
          return { type: s.isFile() ? 'file' : 'directory', size: Number(s.size), version: [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':') };
        } catch (error) {
          if (error.code === 'ENOENT') return undefined;
          throw error;
        }
      },
      async readBytes(target, signal, maxBytes) {
        signal.throwIfAborted();
        assert.ok(maxBytes > 0);
        fetched.push(target.targetKey);
        await onBytes?.(target, signal);
        return files.readFile(target.targetKey, { signal });
      }
    },
    workingDirectory: { async ensure(parent, signal) {
      assert.equal(parent, agent);
      signal.throwIfAborted();
      return ws.root;
    } }
  };
  const ctx = {
    get(name) { return missing.includes(name) ? undefined : services[name]; },
    skills: { register(definition) {
      assert.equal(skills.has(definition.name), false);
      skills.set(definition.name, definition);
      return () => { releases.push('skill'); skills.delete(definition.name); };
    } }
  };
  let restore, release;
  if (lifecycle) {
    ctx.fiber = { state: 2 };
    ctx.inject = (required, activate) => {
      dependencies.push(required);
      restore = () => { release = activate(ctx); };
      return { async dispose() {
        const cleanup = release;
        release = undefined;
        if (cleanup) await cleanup();
      } };
    };
  }
  const close = plugin.apply(ctx, config);
  return { starts, disposals, fetched, resolutions, dependencies, tools, skills, releases, registrations, services, agent, ctx, close,
    mount: () => restore(),
    async loseServices() {
      const cleanup = release;
      release = undefined;
      if (cleanup) await cleanup();
    },
    execute(input = {}, signal = new AbortController().signal) {
      return tools.get('deep_read_summarize').execute({ input: 'source.md', type: 'auto', options: OPTIONS, ...input }, { agent, signal });
    }
  };
}

test('default and false profile settings return the original workflow value and preserve the tool schema', async t => {
  const ws = workspace(t);
  for (const config of [undefined, { coreLocalText: false }, { coreLocalText: 'true' }, { options: { minWords: 50 } }]) {
    const f = host(ws, { config });
    assert.equal(await f.execute(), LEGACY);
    const definition = f.tools.get('deep_read_summarize');
    assert.deepEqual(Object.keys(definition.parameters.properties), ['input', 'type', 'options']);
    assert.equal(definition.parameters.additionalProperties, false);
    assert.equal(JSON.parse(definition.output.render({}, LEGACY)[0].text).note, LEGACY.note);
    assert.equal(f.starts[0].meta.name, 'deep-read-summarize');
    assert.deepEqual(f.fetched, []);
    assert.deepEqual(f.disposals, f.starts);
    await f.close();
    assert.equal(f.skills.size, 0);
    assert.equal(f.tools.size, 0);
  }
});

test('a tool-call option cannot enable the trusted profile route', async t => {
  const f = host(workspace(t));
  await assert.rejects(f.execute({ options: { ...OPTIONS, coreLocalText: true } }), /未知配置键.*coreLocalText/);
  await assert.rejects(f.execute({ coreLocalText: true }), /unknown deep_read_summarize argument/);
  assert.deepEqual(f.starts, []);
  assert.deepEqual(f.fetched, []);
  await f.close();
});

test('profile opt-in sends local UTF-8 through Core, keeps the legacy fields and only returns the Markdown', async t => {
  const ws = workspace(t);
  const f = host(ws, { config: { coreLocalText: true, options: { outputDir: './notes' } } });
  const result = await f.execute();
  assert.equal(result.ok, true);
  assert.equal(result.contractVersion, 1);
  assert.deepEqual(result.modelProvider, {
    id: 'dsh-managed', target: { mode: 'delegated' }, requestedModel: 'fixture-model',
    requestedRoute: { provider: 'fixture-host', model: 'fixture-model' }
  });
  assert.equal(result.kind, 'paper');
  assert.equal(result.title, fixture.QUOTE);
  assert.equal(result.qualityPassed, true, result.qualityIssues.join('\n'));
  assert.deepEqual(result.qualityIssues, []);
  assert.equal(result.qualityChecks.sourceChecked, true);
  assert.equal(result.qualityChecks.formatComplete, true);
  assert.equal(result.qualityChecks.citationsReal, true);
  assert.deepEqual(result.citationVerification, { status: 'verified', checked: 1 });
  assert.equal(result.qualityEvidence.sourceSha256, createHash('sha256').update(fs.readFileSync(ws.source)).digest('hex'));
  assert.equal(result.qualityEvidence.totalLines, fixture.LINES.length);
  assert.equal(typeof result.qualityEvidence.citationChecks[0].chunkId, 'number');
  assert.deepEqual(result.qualityEvidence.citations[0].location, { startLine: 1, endLine: 1 });
  assert.ok(result.qualityEvidence.modelCalls.every(call => call.observation.route === null && call.observation.usage === null));
  assert.equal(result.coverageComplete, true);
  assert.equal(result.sourceComplete, true);
  assert.equal(result.sourceStatus, 'complete');
  assert.equal(result.lengthMode, 'concise');
  assert.equal(result.minWords, 1);
  assert.equal(result.fastMode, true);
  assert.equal(result.failedChunks, 0);
  assert.match(result.note, /精读笔记/);
  assert.match(result.filePath, /^\.\/notes\/.+\.md$/);
  assert.equal(result.readTimings.length, result.chunksCount);
  assert.ok(result.readTimings.every(item => item.attempts === 1 && item.succeeded && typeof item.chunkId === 'number'));
  assert.ok(Object.values(result.timings).every(time => Number.isFinite(time) && time >= 0));
  assert.deepEqual(result.delivery, { status: 'returned' });
  assert.deepEqual(f.fetched, [ws.source, ws.source]);
  assert.deepEqual(f.starts.map(run => run.args.phase), ['classify', 'map', 'map', 'reduce', 'verify']);
  assert.ok(f.starts.every(run => run.meta.name === 'deepread-managed-stage' && !run.args.prompt.includes(ws.root)));
  assert.deepEqual(f.disposals, f.starts);
  const destination = path.join(ws.root, result.filePath);
  assert.equal(fs.existsSync(path.dirname(destination)), false);
  fs.mkdirSync(path.dirname(destination));
  fs.writeFileSync(destination, result.note);
  assert.equal(fs.readFileSync(destination, 'utf8'), result.note);
  assert.deepEqual(result.delivery, { status: 'returned' });
  await f.close();
});

test('managed reading supplies missing frontmatter and still requires verified citations after JSON fallback', async t => {
  const f = host(workspace(t), {
    config: { coreLocalText: true },
    async onStage(input, execute) {
      if (input.args.phase === 'verify' && input.args.schema) return null;
      const value = await execute();
      if (input.args.phase === 'reduce') return value.replace(/^---\n[\s\S]*?\n---\n/, '');
      if (input.args.phase === 'verify') return JSON.stringify(value);
      return value;
    }
  });
  const result = await f.execute();
  assert.equal(result.ok, true);
  assert.equal(result.qualityPassed, true, result.qualityIssues.join('\n'));
  assert.match(result.note, /^---\ntitle: .+\n/);
  assert.equal(result.citationVerification.status, 'verified');
  const attempts = f.starts.filter(run => run.args.phase === 'verify');
  assert.equal(attempts.length, 2);
  assert.ok(attempts[0].args.schema);
  assert.equal(attempts[1].args.schema, undefined);
  assert.deepEqual(f.disposals, f.starts);
  await f.close();
});

test('DSH snapshot confirmation distinguishes metadata churn from changed file bytes', async t => {
  for (const contentsChanged of [false, true]) {
    const ws = workspace(t);
    const expected = createHash('sha256').update(fs.readFileSync(ws.source)).digest('hex');
    let touched = false;
    const f = host(ws, { config: { coreLocalText: true },
      onStage(input, next) {
        if (!touched && input.args.phase === 'map') {
          touched = true;
          if (contentsChanged) {
            const text = fs.readFileSync(ws.source, 'utf8');
            fs.writeFileSync(ws.source, text.replace('什么', '怎样'));
          } else {
            const before = fs.statSync(ws.source);
            fs.utimesSync(ws.source, before.atime, new Date(before.mtimeMs + 10000));
            assert.notEqual(fs.statSync(ws.source).mtimeMs, before.mtimeMs);
          }
        }
        return next();
      }
    });
    const result = await f.execute({ type: 'book' });
    assert.equal(touched, true);
    assert.equal(result.ok, true);
    assert.equal(result.qualityEvidence.sourceSha256, expected);
    assert.equal(result.sourceStatus, contentsChanged ? 'unknown' : 'complete');
    assert.equal(result.qualityPassed, !contentsChanged);
    assert.equal(result.citationVerification.status, 'verified');
    assert.equal(result.coverageComplete, true);
    assert.deepEqual(f.fetched, [ws.source, ws.source]);
    if (contentsChanged) assert.match(result.qualityIssues.join('\n'), /已变化/);
    await f.close();
  }
});

test('unsupported sources and explicit custom types still use the old workflow after opt-in', async t => {
  const f = host(workspace(t), { config: { coreLocalText: true } });
  for (const args of [
    { input: 'https://example.com/source.md', type: 'auto' },
    { input: '文章 https://example.com/source.md', type: 'web' },
    { input: './paper.pdf', type: 'paper' },
    { input: './source.md', type: 'repo' },
    { input: './source.md', type: 'custom-type' },
    { input: 'file:///workspace/source.md', type: 'book' }
  ]) assert.equal(await f.execute(args), LEGACY);
  assert.ok(f.starts.every(run => run.meta.name === 'deep-read-summarize'));
  assert.deepEqual(f.fetched, []);
  await f.close();
});

test('an explicit profile parser override keeps its registered workflow path', async t => {
  const ws = workspace(t);
  const parsersDir = path.join(ws.root, 'parsers');
  fs.mkdirSync(parsersDir);
  fs.writeFileSync(path.join(parsersDir, 'paper.cjs'),
    'module.exports = { name: "paper", buildPrompt(input) { return "OVERRIDDEN " + input; } };');
  const f = host(ws, { config: { coreLocalText: true, customParsersDir: parsersDir } });
  assert.equal(await f.execute({ type: 'paper' }), LEGACY);
  assert.equal(await f.execute(), LEGACY);
  assert.deepEqual(f.starts.map(run => run.meta.name), ['deep-read-summarize', 'deep-read-summarize']);
  await f.close();
});

test('the new route preserves a usable draft and a failing citation result in the legacy format', async t => {
  const f = host(workspace(t), { config: { coreLocalText: true }, citationLine: 2, failMap: true });
  const result = await f.execute({ type: 'blog' });
  assert.equal(result.ok, true);
  assert.equal(result.qualityPassed, false);
  assert.deepEqual(result.citationVerification, { status: 'mismatch', checked: 0, reason: 'note_line_mismatch' });
  assert.equal(result.qualityChecks.citationsReal, false);
  assert.equal(result.failedChunks, 1);
  assert.deepEqual(result.qualityEvidence.failedChunkIds, [2]);
  assert.equal(result.readTimings[1].succeeded, false);
  assert.match(result.note, /质量提示/);
  assert.deepEqual(result.delivery, { status: 'returned' });
  await f.close();
});

test('DSH read authorization failure stops without starting a model or switching to the workflow', async t => {
  const f = host(workspace(t), { config: { coreLocalText: true },
    onBytes() { throw Object.assign(new Error('DSH denied fixture'), { code: 'FS_PERMISSION_DENIED' }); } });
  const result = await f.execute();
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'fetch');
  assert.equal(result.error.code, 'policy_denied');
  assert.equal(Object.hasOwn(result, 'note'), false);
  assert.deepEqual(f.starts, []);
  await f.close();
});

test('the adapter grants only the current source and the delegated model, and hands off saves to the main agent', async t => {
  const f = host(workspace(t), { missing: ['tools'] });
  const { control } = fixture.makeControl();
  const adapter = createDshHostAdapter({ fs: f.services.fs, workingDirectory: f.services.workingDirectory,
    parent: f.agent, modelRef: 'dsh-current' });
  const { ports, request } = await adapter.open({ input: 'source.md', type: 'blog', options: plugin.normalizeWorkflowOptions(OPTIONS) }, control);
  assert.equal(await ports.authorizeModel({ mode: 'delegated' }, request.source, control.signal), 'allowed');
  assert.equal(await ports.authorizeModel({ mode: 'direct', origin: 'https://example.com' }, request.source, control.signal), 'denied');
  await assert.rejects(ports.source.acquire({ ...request.source, ref: 'other.md' }, control.signal), { code: 'policy_denied' });
  assert.deepEqual(await adapter.deliver({}, { mode: 'save', destination: './source.md' }, control),
    { status: 'not_saved', reason: 'access_denied' });
  assert.deepEqual(f.fetched, []);
  adapter.dispose();
  await f.close();
});

test('missing core-specific services use the old tool and missing tool services retain the fallback skill', async t => {
  const ws = workspace(t);
  for (const missing of [['fs'], ['workingDirectory']]) {
    const f = host(ws, { config: { coreLocalText: true }, missing });
    assert.equal(await f.execute(), LEGACY);
    assert.equal(f.starts[0].meta.name, 'deep-read-summarize');
    await f.close();
  }
  for (const missing of [['workflowEngine'], ['tools']]) {
    const f = host(ws, { config: { coreLocalText: true }, missing, lifecycle: true });
    assert.deepEqual(f.dependencies, [['tools', 'workflowEngine']]);
    assert.match(f.skills.get(plugin.name).content, /使用 workflow 工具执行/);
    f.mount();
    assert.equal(f.tools.size, 0);
    assert.match(f.skills.get(plugin.name).content, /使用 workflow 工具执行/);
    await f.close();
    assert.equal(f.skills.size, 0);
  }
});

test('caller cancellation and unload cancel each managed run without returning a late note', { timeout: 5000 }, async t => {
  for (const stop of ['caller', 'unload', 'service loss']) {
    await t.test(stop, async t => {
      const ws = workspace(t);
      const started = deferred(), late = deferred(), disposing = deferred(), release = deferred();
      const f = host(ws, { config: { coreLocalText: true }, lifecycle: stop === 'service loss',
        onStage(input) { started.resolve(input.signal); return late.promise; },
        onDispose() { disposing.resolve(); return release.promise; }
      });
      if (stop === 'service loss') f.mount();
      const controller = new AbortController();
      const pending = f.execute({ type: 'paper' }, controller.signal);
      const rejection = assert.rejects(pending, /cancelled/);
      const child = await started.promise;
      let cleanup;
      if (stop === 'caller') controller.abort();
      else if (stop === 'unload') cleanup = f.close();
      else cleanup = f.loseServices();
      await disposing.promise;
      assert.equal(child.aborted, true);
      assert.equal(f.disposals.length, 1);
      if (stop === 'service loss') assert.match(f.skills.get(plugin.name).content, /使用 workflow 工具执行/);
      release.resolve();
      await rejection;
      late.resolve('late response');
      await cleanup;
      await nextTurn();
      assert.equal(f.starts.length, 1);
      assert.equal(f.disposals.length, 1);
      assert.equal(fs.existsSync(path.join(ws.root, 'output')), false);
      if (stop !== 'unload') await f.close();
      assert.equal(f.tools.size, 0);
      assert.equal(f.skills.size, 0);
      assert.equal(f.releases.filter(kind => kind === 'tool').length, 1);
    });
  }
});

const DIRECT_KEY = 'fixture-dsh-direct-only';
const DIRECT_MODEL = 'deepseek-v4-pro';
const ACTUAL_MODEL = 'fixture-reported-deepseek-model';

function directConfig(ws, overrides = {}) {
  return { coreLocalText: {
    provider: 'deepseek', model: DIRECT_MODEL, allowedOrigin: DEEPSEEK_ORIGIN, allowedSources: [ws.source], ...overrides
  } };
}

function mockDirect(t, { credential = DIRECT_KEY, onRequest } = {}) {
  const requests = [];
  let credentialReads = 0;
  const env = process.env;
  process.env = new Proxy(env, {
    get(target, name) {
      if (name === 'DEEPSEEK_API_KEY') {
        credentialReads++;
        return credential;
      }
      return Reflect.get(target, name);
    }
  });
  t.after(() => { process.env = env; });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, DEEPSEEK_ORIGIN + '/chat/completions');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer ' + DIRECT_KEY);
    assert.ok(!init.body.includes(DIRECT_KEY));
    const body = JSON.parse(init.body);
    const system = body.messages[0].content;
    const phase = system.includes('判定类型') ? 'classify' : system.includes('精读当前提供的原文行') ? 'map'
      : system.includes('汇总分块笔记') ? 'reduce' : 'verify';
    requests.push({ phase, body });
    if (onRequest) return onRequest(init.signal);
    assert.equal(body.model, DIRECT_MODEL);
    assert.equal(body.stream, false);
    assert.deepEqual(body.response_format, ['classify', 'verify'].includes(phase) ? { type: 'json_object' } : undefined);
    if (phase === 'verify') assert.match(system, /独立对照原文行/);
    const output = replyFor(phase, body.messages, { citationLine: 1, autoKind: 'blog' });
    return new Response(JSON.stringify({
      model: ACTUAL_MODEL, usage: { prompt_tokens: 35, completion_tokens: 15 }, choices: [{
        finish_reason: 'stop', message: { content: typeof output === 'string' ? output : JSON.stringify(output) }
      }]
    }));
  });
  return { requests, get credentialReads() { return credentialReads; } };
}

function assertNoDirectRequest(mock, f) {
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  assert.equal(mock.credentialReads, 0);
  assert.deepEqual(f.starts, []);
}

test('trusted direct profile uses only the shared DeepSeek transport and returns evidence for parent delivery', async t => {
  const ws = workspace(t);
  const mock = mockDirect(t);
  const cfg = directConfig(ws);
  const f = host(ws, { config: cfg, lifecycle: true, missing: ['llm', 'workflowEngine'] });
  assert.deepEqual(f.dependencies, [['tools']]);
  assert.doesNotMatch(f.skills.get(plugin.name).content, /## 使用 workflow 工具执行/);
  f.mount();
  const definition = f.tools.get('deep_read_summarize');
  assert.ok(definition);
  assert.deepEqual(Object.keys(definition.parameters.properties), ['input', 'type', 'options']);
  assert.ok(!f.skills.get(plugin.name).content.includes(ws.source));
  assert.doesNotMatch(f.skills.get(plugin.name).content, /allowedSources|allowedOrigin/);
  // Later changes to the plugin config object cannot widen or remove this run's authorization.
  cfg.coreLocalText.allowedSources.length = 0;

  const value = await f.execute();
  const result = JSON.parse(definition.output.render({}, value)[0].text);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.qualityPassed, true, result.qualityIssues.join('\n'));
  assert.equal(result.citationVerification.status, 'verified');
  assert.equal(result.sourceComplete, true);
  assert.equal(result.qualityEvidence.sourceSha256, createHash('sha256').update(fs.readFileSync(ws.source)).digest('hex'));
  assert.deepEqual(result.modelProvider, { id: 'deepseek', target: { mode: 'direct', origin: DEEPSEEK_ORIGIN },
    requestedModel: DIRECT_MODEL });
  const phases = ['classify', 'map', 'map', 'reduce', 'verify'];
  assert.deepEqual(mock.requests.map(request => request.phase), phases);
  assert.equal(mock.credentialReads, phases.length);
  assert.deepEqual(result.qualityEvidence.modelCalls.map(call => call.phase), phases);
  assert.ok(result.qualityEvidence.modelCalls.every(call => call.observation.route.model === ACTUAL_MODEL &&
    call.observation.route.provider === 'deepseek' && call.observation.route.revision === null &&
    call.observation.usage.inputTokens === 35 && call.observation.usage.outputTokens === 15));
  assert.ok(mock.requests.every(request => !JSON.stringify(request.body).includes(ws.root) &&
    !JSON.stringify(request.body).includes('allowedSources')));
  assert.deepEqual(f.starts, []);
  assert.deepEqual(f.fetched, [ws.source, ws.source]);

  const file = path.join(ws.root, result.filePath);
  assert.deepEqual(result.delivery, { status: 'returned' });
  assert.equal(fs.existsSync(path.dirname(file)), false, 'the precision-reading tool did not save the note');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, result.note);
  assert.equal(fs.readFileSync(file, 'utf8'), result.note, 'the agent can save and confirm the exact returned note');
  assert.deepEqual(result.delivery, { status: 'returned' });
  await f.close();
});

test('a direct run checks the configured origin and exact canonical file before credentials or requests', async t => {
  for (const name of ['missing target', 'other origin', 'missing sources', 'relative allowlist', 'different file',
    'alias outside allowlist', 'canonical case differs', 'retarget before read', 'DSH read denial']) {
    await t.test(name, async t => {
      const ws = workspace(t);
      const other = path.join(ws.root, 'other.md');
      fs.copyFileSync(ws.source, other);
      const config = directConfig(ws);
      if (name === 'missing target') delete config.coreLocalText.allowedOrigin;
      if (name === 'other origin') config.coreLocalText.allowedOrigin = 'https://api.deepseek.com.example.test';
      if (name === 'missing sources') delete config.coreLocalText.allowedSources;
      if (name === 'relative allowlist') config.coreLocalText.allowedSources = ['source.md'];
      const mock = mockDirect(t);
      let resolutions = 0;
      const f = host(ws, {
        config,
        onResolve() {
          resolutions++;
          if (name === 'canonical case differs') return path.join(ws.root, 'SOURCE.md');
          if (name === 'alias outside allowlist' || (name === 'retarget before read' && resolutions === 2)) return other;
        },
        onBytes() {
          if (name === 'DSH read denial') throw Object.assign(new Error('Denied by DSH'), { code: 'FS_SANDBOX_DENIED' });
        }
      });
      const result = await f.execute(name === 'different file' ? { input: 'other.md' } : {});
      assert.equal(result.ok, false);
      assert.equal(result.stage, 'fetch');
      assert.equal(result.error.code, 'policy_denied');
      assert.equal(Object.hasOwn(result, 'note'), false);
      assertNoDirectRequest(mock, f);
      assert.deepEqual(f.fetched, name === 'DSH read denial' ? [ws.source] : []);
      if (!['alias outside allowlist', 'canonical case differs', 'retarget before read', 'DSH read denial'].includes(name)) {
        assert.deepEqual(f.resolutions, []);
      }
      await f.close();
    });
  }
});

test('direct authorization is bound to the opaque run source and exactly one egress target', async t => {
  const ws = workspace(t);
  const f = host(ws, { missing: ['tools'] });
  const { control } = fixture.makeControl();
  const target = { mode: 'direct', origin: DEEPSEEK_ORIGIN };
  const adapter = createDshHostAdapter({
    fs: f.services.fs, workingDirectory: f.services.workingDirectory, parent: f.agent, modelRef: DIRECT_MODEL,
    directPolicy: { origin: DEEPSEEK_ORIGIN, sourcePaths: [ws.source] }
  });
  const { ports, request } = await adapter.open({
    input: 'source.md', type: 'blog', options: plugin.normalizeWorkflowOptions(OPTIONS)
  }, control);
  const altered = { ...request.source, ref: 'unbound' };
  await assert.rejects(ports.source.acquire(request.source, control.signal), { code: 'policy_denied' });
  for (const deniedTarget of [{ mode: 'delegated' }, { mode: 'replay' }, { mode: 'direct', origin: DEEPSEEK_ORIGIN + '/' }]) {
    assert.equal(await ports.authorizeModel(deniedTarget, request.source, control.signal), 'denied');
  }
  assert.equal(await ports.authorizeModel(target, altered, control.signal), 'denied');
  assert.deepEqual(f.resolutions, []);
  assert.equal(await ports.authorizeModel(target, request.source, control.signal), 'allowed');
  await assert.rejects(ports.source.acquire(altered, control.signal), { code: 'policy_denied' });
  assert.equal((await ports.source.acquire(request.source, control.signal)).status, 'complete');
  assert.deepEqual(f.fetched, [ws.source]);
  adapter.dispose();
  await f.close();
});

test('the tool fails explicitly with missing DeepSeek credentials and never falls back', async t => {
  const ws = workspace(t);
  const mock = mockDirect(t, { credential: '' });
  const f = host(ws, { config: directConfig(ws) });
  const result = await f.execute();
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'auth_failed');
  assert.match(result.message, /credential/);
  assert.equal(Object.hasOwn(result, 'note'), false);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  assert.equal(mock.credentialReads, 1);
  assert.deepEqual(f.starts, []);
  assert.equal(fs.existsSync(path.join(ws.root, 'output')), false);
  await f.close();
});

test('a direct profile reports unsupported inputs and unavailable services without starting another route', async t => {
  const ws = workspace(t);
  const mock = mockDirect(t);
  const f = host(ws, { config: directConfig(ws) });
  for (const args of [{ input: 'document.pdf' }, { input: 'https://example.test/source.md' }, { type: 'repo' }]) {
    const result = await f.execute(args);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'unsupported_capability');
  }
  assertNoDirectRequest(mock, f);
  assert.deepEqual(f.resolutions, []);
  await f.close();

  for (const missing of [['fs'], ['workingDirectory'], ['processPath']]) {
    const limited = host(ws, { config: directConfig(ws), missing });
    if (missing.includes('processPath')) delete limited.services.fs.processPath;
    const result = await limited.execute();
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'unavailable');
    assertNoDirectRequest(mock, limited);
    await limited.close();
  }
  const absent = host(ws, { config: directConfig(ws), missing: ['tools'], lifecycle: true });
  absent.mount();
  assert.equal(absent.tools.size, 0);
  const skill = absent.skills.get(plugin.name).content;
  assert.match(skill, /精读工具暂不可用/);
  assert.doesNotMatch(skill, /## 使用 workflow 工具执行/);
  assertNoDirectRequest(mock, absent);
  await absent.close();
});

test('direct egress configuration is ignored as a tool option or a nested workflow default', async t => {
  const ws = workspace(t);
  const mock = mockDirect(t);
  const config = directConfig(ws);
  const f = host(ws, { config: { options: config } });
  await assert.rejects(f.execute({ options: { ...OPTIONS, ...config } }), /未知配置键.*coreLocalText/);
  await assert.rejects(f.execute(config), /unknown deep_read_summarize argument/);
  assertNoDirectRequest(mock, f);
  assert.equal(await f.execute(), LEGACY);
  assert.equal(f.starts[0].meta.name, 'deep-read-summarize');
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  assert.equal(mock.credentialReads, 0);
  await f.close();
});

test('cancellation and DSH tool removal abort direct HTTP and discard a late response', { timeout: 6000 }, async t => {
  for (const stop of ['caller', 'unload', 'service loss']) {
    await t.test(stop, async t => {
      const ws = workspace(t);
      const started = deferred(), late = deferred(), discarded = deferred();
      const mock = mockDirect(t, { onRequest(signal) { started.resolve(signal); return late.promise; } });
      const f = host(ws, { config: directConfig(ws), lifecycle: stop === 'service loss' });
      if (stop === 'service loss') f.mount();
      const controller = new AbortController();
      const rejection = assert.rejects(f.execute({}, controller.signal), /cancelled/);
      const transport = await started.promise;

      let cleanup;
      if (stop === 'caller') controller.abort();
      else if (stop === 'unload') cleanup = f.close();
      else cleanup = f.loseServices();
      await rejection;
      await cleanup;
      assert.equal(transport.aborted, true);
      late.resolve(new Response(new ReadableStream({ cancel() { discarded.resolve(); } })));
      await discarded.promise;

      assert.equal(mock.requests.length, 1);
      assert.deepEqual(f.starts, []);
      assert.equal(fs.existsSync(path.join(ws.root, 'output')), false);
      if (stop === 'service loss') assert.doesNotMatch(f.skills.get(plugin.name).content, /## 使用 workflow 工具执行/);
      if (stop !== 'unload') await f.close();
      assert.equal(f.tools.size, 0);
      assert.equal(f.skills.size, 0);
    });
  }
});
