'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { test } = require('node:test');

const { createDeepSeekProvider, DEEPSEEK_ORIGIN } = require('../lib/providers/deepseek');
const { PhaseError } = require('../lib/core/run-control');
const { read } = require('../lib/core/read');
const replay = require('./fixtures/f03/replay.cjs');

const ENDPOINT = DEEPSEEK_ORIGIN + '/chat/completions';
const MODEL = 'deepseek-flash';
const MODEL_REF = 'fixture-model-ref';
const SOURCE = Object.freeze({ kind: 'local_text', ref: 'fixture/input.md' });
const KEY = 'fixture-bearer-only';
const NO_OBSERVATION = { route: null, usage: null };
const CANCELLED = { status: 'stopped', reason: 'cancelled', ...NO_OBSERVATION };
const ROUTE = { provider: 'deepseek', model: MODEL, revision: null };
const USAGE = { inputTokens: 21, outputTokens: 9 };
const SCHEMA = Object.freeze({ type: 'object', properties: { line: { type: 'integer' }, quote: { type: 'string' } },
  required: ['line', 'quote'], additionalProperties: false });
const SIGNAL = new AbortController().signal;

function request(overrides = {}) {
  return {
    callId: 'map-1', phase: 'map', modelRef: MODEL_REF,
    messages: [{ role: 'system', content: 'Read the source.' }, { role: 'user', content: '第一行。' }],
    output: { kind: 'text' }, maxOutputTokens: 128, deadlineAtMs: Date.now() + 5000,
    ...overrides
  };
}

function reply(content = '返回完整正文。', finishReason = 'stop', fields = {}) {
  return Response.json({
    model: MODEL, usage: { prompt_tokens: 21, completion_tokens: 9, total_tokens: 30 },
    choices: [{ finish_reason: finishReason, message: { content } }], ...fields
  });
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function setup(options = {}) {
  const events = [], calls = [];
  const authorize = Object.hasOwn(options, 'authorize')
    ? options.authorize : async () => 'allowed';
  const credential = Object.hasOwn(options, 'credential')
    ? options.credential : async () => KEY;
  const transport = options.transport ?? (async () => reply());
  const p = createDeepSeekProvider({
    modelRef: MODEL_REF, source: SOURCE,
    authorizeModel: authorize && (async (...args) => { events.push('authorize'); return authorize(...args); }),
    getApiKey: credential && (async (...args) => { events.push('credential'); return credential(...args); }),
    async transport(url, init) {
      events.push('transport');
      calls.push({ url, init, body: JSON.parse(init.body) });
      return transport(url, init);
    },
    ...options.config
  });
  return { p, events, calls };
}

test('declares the fixed target and documented limits without accessing credentials or transport', async () => {
  const f = setup();
  assert.equal(f.p.id, 'deepseek');
  assert.deepEqual(f.p.target, { mode: 'direct', origin: DEEPSEEK_ORIGIN });
  assert.equal(Object.isFrozen(f.p.target), true);
  assert.deepEqual(await f.p.describeModel(MODEL_REF, SIGNAL), {
    contextWindow: 1_000_000, maxOutputTokens: 393_216, outputLimit: 'enforced',
    structuredOutput: 'json_text', maxInFlight: 1, resolvedRoute: ROUTE
  });
  await assert.rejects(f.p.describeModel('unbound-model', SIGNAL), { code: 'unsupported_capability' });
  assert.deepEqual(f.events, []);

  const other = setup({ config: { model: 'future-model' } });
  const profile = await other.p.describeModel(MODEL_REF, SIGNAL);
  assert.equal(profile.contextWindow, null);
  assert.equal(profile.maxOutputTokens, null);
  assert.deepEqual(profile.resolvedRoute, { provider: 'deepseek', model: 'future-model', revision: null });
  assert.deepEqual(other.events, []);
});

test('authorizes the bound source before sending only the text request and scoped bearer header', async () => {
  const source = { ...SOURCE };
  const output = '  # DeepRead\n完整结尾。\n';
  const f = setup({
    config: { source, model: 'deepseek-v4-pro', contextWindow: 24000, maxOutputTokens: 512, maxInFlight: 2 },
    authorize(target, bound, signal) {
      assert.deepEqual(target, { mode: 'direct', origin: DEEPSEEK_ORIGIN });
      assert.deepEqual(bound, SOURCE);
      assert.equal(signal.aborted, false);
      return 'allowed';
    },
    transport: async () => reply(output)
  });
  source.ref = 'mutated/other.md';
  const input = request({ baseUrl: 'https://untrusted.example', sourceId: SOURCE.ref });
  const returned = await f.p.generate(input, SIGNAL);
  assert.deepEqual(f.events, ['authorize', 'credential', 'transport']);
  assert.deepEqual(returned, { status: 'completed', output: { kind: 'text', text: output }, route: ROUTE, usage: USAGE });
  const [{ url, init, body }] = f.calls;
  assert.equal(url, ENDPOINT);
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers.Authorization, 'Bearer ' + KEY);
  assert.equal(init.signal.aborted, false);
  assert.deepEqual(body, { model: 'deepseek-v4-pro', messages: input.messages, max_tokens: 128,
    stream: false, thinking: { type: 'disabled' } });
  assert.doesNotMatch(JSON.stringify(body), /fixture-bearer-only|fixture\/input\.md|untrusted\.example/);
  assert.doesNotMatch(JSON.stringify(returned), /fixture-bearer-only/);
  const profile = await f.p.describeModel(MODEL_REF, SIGNAL);
  assert.equal(profile.contextWindow, 24000);
  assert.equal(profile.maxOutputTokens, 512);
  assert.equal(profile.maxInFlight, 2);
});

test('JSON mode sends a schema instruction, supports JSON text and objects, and counts the actual wire prompt', async () => {
  const value = { line: 1, quote: '第一行。' };
  for (const content of [JSON.stringify(value), value]) {
    const f = setup({ transport: async () => reply(content) });
    const input = request({ phase: 'verify', output: { kind: 'structured', schema: SCHEMA }, maxOutputTokens: 96 });
    const estimate = await f.p.countTokens(input, SIGNAL);
    assert.deepEqual(f.events, []);
    const result = await f.p.generate(input, SIGNAL);
    const body = f.calls[0].body;
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.equal(body.max_tokens, 96);
    assert.equal(body.messages.length, 2);
    assert.deepEqual(body.messages[1], input.messages[1]);
    assert.match(body.messages[0].content, /^Read the source\.\n\nReturn one JSON object/);
    assert.ok(body.messages[0].content.endsWith(JSON.stringify(SCHEMA)));
    assert.equal(input.messages[0].content, 'Read the source.');
    assert.deepEqual(estimate, { count: body.messages.reduce((sum, message) => sum + Buffer.byteLength(message.content), 0), kind: 'estimate' });
    assert.deepEqual(result, { status: 'completed', output: { kind: 'json', value }, route: ROUTE, usage: USAGE });
  }
});

test('JSON instructions create a leading system message when only user text was supplied', async () => {
  const f = setup({ transport: async () => reply('{"line":1,"quote":"第一行。"}') });
  const onlyUser = { role: 'user', content: '第一行。' };
  const result = await f.p.generate(request({ messages: [onlyUser], output: { kind: 'structured', schema: SCHEMA } }), SIGNAL);
  assert.equal(result.status, 'completed');
  const { messages } = f.calls[0].body;
  assert.equal(messages[0].role, 'system');
  assert.deepEqual(messages[1], onlyUser);
});

test('unknown model and usage observations stay null and zero token counts are preserved', async () => {
  const missing = setup({ transport: async () => reply('ok', 'stop', { model: undefined, usage: undefined }) });
  const result = await missing.p.generate(request(), SIGNAL);
  assert.deepEqual(result, { status: 'completed', output: { kind: 'text', text: 'ok' }, ...NO_OBSERVATION });

  const partial = setup({ transport: async () => reply('ok', 'stop', {
    model: 'returned-model', system_fingerprint: 'backend-configuration-fixture',
    usage: { prompt_tokens: 0, completion_tokens: '9', total_tokens: 9 }
  }) });
  assert.deepEqual(await partial.p.generate(request(), SIGNAL), {
    status: 'completed', output: { kind: 'text', text: 'ok' }, route: { provider: 'deepseek', model: 'returned-model', revision: null },
    usage: { inputTokens: 0, outputTokens: null }
  });
});

test('all policy denials and missing source bindings make zero credential or transport calls', async () => {
  for (const options of [
    { authorize: async () => 'denied' },
    { authorize: async () => true },
    { authorize: () => { throw new Error('policy offline'); } },
    { authorize: undefined },
    { config: { source: undefined } }
  ]) {
    const f = setup(options);
    const result = await f.p.generate(request(), SIGNAL);
    assert.equal(result.status, 'failed');
    assert.equal(result.error.code, 'policy_denied');
    assert.equal(f.events.includes('credential'), false);
    assert.equal(f.calls.length, 0);
  }
});

test('bad, missing and rejected credentials never reach transport and stay out of the result', async () => {
  for (const credential of [
    undefined, async () => '', async () => KEY + '\r\nextra', async () => { throw new Error(KEY); }
  ]) {
    const f = setup({ credential });
    const result = await f.p.generate(request(), SIGNAL);
    assert.equal(result.error.code, 'auth_failed');
    assert.equal(f.calls.length, 0);
    assert.doesNotMatch(JSON.stringify(result), /fixture-bearer-only/);
  }
});

test('rejects incompatible model refs, output sizes and non-object schemas without doing a request', async () => {
  const cycle = { type: 'object' };
  cycle.self = cycle;
  for (const [overrides, code] of [
    [{ modelRef: 'another-model' }, 'unsupported_capability'],
    [{ maxOutputTokens: 513 }, 'budget_exceeded'],
    [{ maxOutputTokens: 0 }, 'budget_exceeded'],
    [{ output: { kind: 'structured', schema: { type: 'array' } } }, 'unsupported_capability'],
    [{ output: { kind: 'structured', schema: cycle } }, 'unsupported_capability'],
    [{ messages: [{ role: 'tool', content: 'not a v1 request' }] }, 'unsupported_capability']
  ]) {
    const f = setup({ config: { maxOutputTokens: 512 } });
    const result = await f.p.generate(request(overrides), SIGNAL);
    assert.equal(result.error.code, code);
    assert.deepEqual(f.events, []);
  }
});

test('HTTP authentication, throttle, timeout, and upstream failures keep typed outcomes and release the body', async t => {
  for (const [status, code] of [
    [400, 'unsupported_capability'], [401, 'auth_failed'], [403, 'auth_failed'], [402, 'policy_denied'],
    [408, 'timeout'], [413, 'budget_exceeded'], [422, 'unsupported_capability'], [429, 'rate_limited'],
    [503, 'unavailable'], [504, 'timeout']
  ]) {
    await t.test(String(status), async () => {
      let discarded = 0;
      const stream = new ReadableStream({ cancel() { discarded++; } });
      const f = setup({ transport: async () => new Response(stream, { status }) });
      const result = await f.p.generate(request(), SIGNAL);
      assert.equal(result.error.code, code);
      assert.equal(result.route, null);
      assert.equal(result.usage, null);
      assert.equal(discarded, 1);
      assert.equal(f.calls.length, 1);
    });
  }
});

test('redirects are refused and their response body is discarded', async () => {
  let discarded = 0;
  const f = setup({ transport: async () => new Response(new ReadableStream({ cancel() { discarded++; } }), {
    status: 307, headers: { Location: 'https://untrusted.example/' }
  }) });
  assert.equal((await f.p.generate(request(), SIGNAL)).error.code, 'policy_denied');
  assert.equal(discarded, 1);
  assert.deepEqual(f.calls.map(call => call.url), [ENDPOINT]);
});

test('transport timeouts and connection failures never expose underlying secrets or retry in the Provider', async () => {
  for (const [cause, code] of [
    [Object.assign(new Error(KEY), { name: 'TimeoutError' }), 'timeout'],
    [new TypeError(KEY, { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } }), 'timeout'],
    [new Error(KEY), 'unavailable'],
    [new PhaseError('unavailable', KEY), 'unavailable'],
    [Object.assign(new Error(KEY), { name: 'AbortError' }), 'cancelled']
  ]) {
    const f = setup({ transport: async () => { throw cause; } });
    const result = await f.p.generate(request(), SIGNAL);
    if (code === 'cancelled') assert.deepEqual(result, CANCELLED);
    else assert.equal(result.error.code, code);
    assert.equal(f.calls.length, 1);
    assert.doesNotMatch(JSON.stringify(result), /fixture-bearer-only/);
  }
});

test('length, policy and upstream cancellation discard partial text and preserve reported usage', async () => {
  for (const [finish, reason] of [['length', 'length'], ['content_filter', 'policy'], ['aborted', 'cancelled']]) {
    const f = setup({ transport: async () => reply('{"line":', finish) });
    const result = await f.p.generate(request({ output: { kind: 'structured', schema: SCHEMA } }), SIGNAL);
    assert.deepEqual(result, { status: 'stopped', reason, route: ROUTE, usage: USAGE });
  }
  for (const [finish, code] of [['insufficient_system_resource', 'unavailable'], ['tool_calls', 'invalid_output'], [null, 'invalid_output']]) {
    const f = setup({ transport: async () => reply('partial', finish) });
    const result = await f.p.generate(request(), SIGNAL);
    assert.equal(result.error.code, code);
    assert.equal('output' in result, false);
    assert.equal(f.calls.length, 1);
  }
});

test('malformed, blank and incomplete response bodies cannot appear as successful notes', async t => {
  const structured = { kind: 'structured', schema: SCHEMA };
  for (const [name, makeResponse, output] of [
    ['not an HTTP JSON body', () => new Response('not JSON')],
    ['missing choice', () => Response.json({ usage: { completion_tokens: 3 } })],
    ['blank text', () => reply('  \n  ')],
    ['non-string text', () => reply({ quote: 'text' })],
    ['missing text', () => reply(null)],
    ['blank JSON mode response', () => reply('   '), structured],
    ['truncated JSON in completed response', () => reply('{"quote":'), structured],
    ['JSON array', () => reply('[]'), structured]
  ]) {
    await t.test(name, async () => {
      const f = setup({ transport: async () => makeResponse() });
      const result = await f.p.generate(request(output ? { output } : {}), SIGNAL);
      assert.equal(result.error.code, 'invalid_output');
      assert.equal('output' in result, false);
    });
  }
});

test('expired, pre-aborted, or cancelled authorization and credential lookups issue zero requests', { timeout: 5000 }, async () => {
  const disabled = new AbortController();
  disabled.abort();
  const initial = setup();
  assert.deepEqual(await initial.p.generate(request(), disabled.signal), CANCELLED);
  assert.equal((await initial.p.generate(request({ deadlineAtMs: Date.now() - 1 }), SIGNAL)).error.code, 'timeout');
  assert.deepEqual(initial.events, []);

  for (const stage of ['authorize', 'credential']) {
    const ready = deferred(), late = deferred();
    const f = setup({ [stage]: async () => { ready.resolve(); return late.promise; } });
    const controller = new AbortController();
    const pending = f.p.generate(request(), controller.signal);
    await ready.promise;
    controller.abort();
    assert.deepEqual(await pending, CANCELLED);
    late.resolve(stage === 'authorize' ? 'allowed' : KEY);
    await nextTurn();
    assert.deepEqual(f.events, stage === 'authorize' ? ['authorize'] : ['authorize', 'credential']);
    assert.equal(f.calls.length, 0);
  }
});

test('cancellation drops a delayed non-cooperative response and closes its body', { timeout: 5000 }, async () => {
  const started = deferred(), late = deferred();
  const f = setup({ transport: async (_, init) => { started.resolve(init.signal); return late.promise; } });
  const controller = new AbortController();
  const result = f.p.generate(request(), controller.signal);
  const signal = await started.promise;
  controller.abort();
  assert.deepEqual(await result, CANCELLED);
  assert.equal(signal.aborted, true);
  let discarded = 0;
  late.resolve(new Response(new ReadableStream({ cancel() { discarded++; } })));
  await nextTurn();
  assert.equal(discarded, 1);
  assert.equal(f.calls.length, 1);
});

test('the deadline covers pending HTTP and body parsing and drops their late results', { timeout: 5000 }, async () => {
  for (const stage of ['transport', 'body']) {
    const now = 1700000000000;
    const ready = deferred(), wait = deferred();
    let seen;
    const f = setup({ config: { now: () => now }, transport: async (_, init) => {
      seen = init.signal;
      if (stage === 'transport') { ready.resolve(); return wait.promise; }
      const response = reply();
      response.json = () => { ready.resolve(); return wait.promise; };
      return response;
    } });
    const pending = f.p.generate(request({ deadlineAtMs: now + 60 }), SIGNAL);
    await ready.promise;
    const result = await pending;
    assert.equal(result.error.code, 'timeout');
    assert.equal(seen.aborted, true);
    if (stage === 'transport') wait.resolve(reply());
    else wait.resolve({ model: MODEL, choices: [{ finish_reason: 'stop', message: { content: 'late' } }] });
    await nextTurn();
    assert.equal(f.calls.length, 1);
  }
});

test('Core denies the exact direct target before source access or any Provider call', async () => {
  const { control } = replay.makeControl();
  const { host } = replay.makeReplayHost();
  const { request, ports } = await host.open({ modelRef: MODEL_REF }, control);
  let policyChecks = 0;
  ports.authorizeModel = async (target, source) => {
    policyChecks++;
    assert.deepEqual(target, { mode: 'direct', origin: DEEPSEEK_ORIGIN });
    assert.deepEqual(source, request.source);
    return 'denied';
  };
  ports.source.acquire = () => assert.fail('Source access preceded host authorization');
  const f = setup({ config: { source: request.source, authorizeModel: ports.authorizeModel, now: control.now } });
  const result = await read(request, ports, f.p, control);
  assert.equal(result.status, 'failed');
  assert.equal(result.stage, 'acquire');
  assert.equal(result.error.code, 'policy_denied');
  assert.equal(policyChecks, 1);
  assert.deepEqual(f.events, []);
});

test('Core uses the same direct provider for classification, Map, Reduce and verification, and owns retries', async () => {
  const { host } = replay.makeReplayHost();
  const { control } = replay.makeControl();
  const { request: base, ports } = await host.open({ modelRef: MODEL_REF }, control);
  const input = { ...base, typeHint: 'auto', options: {
    minWords: 1, lengthMode: 'concise', maxChunks: 2, readRetries: 1, requireCitations: true, contextBudget: false
  } };
  const calls = [];
  let policies = 0, credentials = 0, firstMap = true;
  ports.authorizeModel = async (target, source, signal) => {
    signal.throwIfAborted();
    assert.deepEqual(target, { mode: 'direct', origin: DEEPSEEK_ORIGIN });
    assert.deepEqual(source, input.source);
    policies++;
    return 'allowed';
  };

  const provider = createDeepSeekProvider({
    source: input.source, modelRef: MODEL_REF, authorizeModel: ports.authorizeModel, now: control.now,
    maxOutputTokens: 512,
    getApiKey() { credentials++; return KEY; },
    async transport(url, init) {
      assert.equal(url, ENDPOINT);
      const { messages, response_format: format } = JSON.parse(init.body);
      assert.doesNotMatch(init.body, /public\/e2e\/source\.md|fixture-bearer-only/);
      const system = messages[0].content, user = messages[1].content;
      if (system.includes('判定类型')) {
        calls.push('classify');
        assert.deepEqual(format, { type: 'json_object' });
        return reply('{"kind":"blog"}');
      }
      if (system.includes('精读当前提供的原文行')) {
        calls.push('map');
        if (firstMap) {
          firstMap = false;
          return new Response(null, { status: 429 });
        }
        assert.match(user, /^\d+: /);
        return reply('已归纳精读块。');
      }
      if (system.includes('汇总分块笔记')) {
        calls.push('reduce');
        const template = user.match(/模板：\n(---[\s\S]*?\n---)/);
        assert.ok(template);
        return reply([template[1], '# 写清提交信息', '## 1. 概述', '记录改动原因。', '## 2. 结构', '说明验证。',
          '## 3. 概念', '一次提交一个问题。', '## 4. 引用', '“' + replay.QUOTE + '”（第 1 行）'].join('\n'));
      }
      calls.push('verify');
      assert.deepEqual(format, { type: 'json_object' });
      assert.match(system, /独立对照原文行/);
      const chunkChecks = [...user.matchAll(/^块 (\d+)（原文行 (\d+)–(\d+)）\n((?:^\d+: .*\n)+)/gm)]
        .map(([, chunkId, start, end, rows]) => ({
          chunkId, startLine: Number(start), endLine: Number(end), covered: true,
          sourceExcerpt: rows.split('\n').map(row => row.replace(/^\d+: /, '')).find(row => row.trim())
        }));
      assert.ok(chunkChecks.length && chunkChecks[0].sourceExcerpt === replay.QUOTE);
      return reply(JSON.stringify({
        sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true, issues: [],
        chunkChecks, citationChecks: [{ chunkId: chunkChecks[0].chunkId, startLine: 1, endLine: 1,
          quote: replay.QUOTE, sourceQuote: replay.QUOTE, location: '第 1 行', verified: true }]
      }));
    }
  });
  const result = await read(input, ports, provider, control);
  assert.equal(result.status, 'completed');
  assert.equal(result.qualityPassed, true, result.issues.join('\n'));
  assert.equal(result.citationVerification, 'verified');
  assert.deepEqual(calls, ['classify', 'map', 'map', 'map', 'reduce', 'verify']);
  assert.equal(credentials, calls.length);
  assert.equal(policies, calls.length + 1, 'Core authorizes the source before opening it, and each request rechecks it');
  assert.deepEqual(result.evidence.modelCalls.map(call => call.callId),
    ['classify', 'map-1', 'map-1-2', 'map-2', 'reduce', 'verify']);
  assert.equal(result.evidence.modelCalls[1].observation.usage, null);
  assert.deepEqual(result.evidence.modelCalls[2].observation.usage, USAGE);
});

test('an injected fetch transport can cancel an actual local HTTP connection without sending a retry', { timeout: 8000 }, async t => {
  const received = deferred(), closed = deferred();
  let requests = 0;
  const server = http.createServer(async (incoming, outgoing) => {
    requests++;
    const data = [];
    for await (const chunk of incoming) data.push(chunk);
    const body = JSON.parse(Buffer.concat(data).toString('utf8'));
    outgoing.once('close', () => closed.resolve(!outgoing.writableEnded));
    received.resolve({ body, authorization: incoming.headers.authorization });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const loopback = 'http://127.0.0.1:' + server.address().port + '/chat/completions';
  const f = setup({ transport(url, init) {
    assert.equal(url, ENDPOINT);
    return fetch(loopback, init);
  } });
  const controller = new AbortController();
  const pending = f.p.generate(request(), controller.signal);
  const { body, authorization } = await received.promise;
  assert.equal(body.max_tokens, 128);
  assert.equal(authorization, 'Bearer ' + KEY);
  controller.abort();
  assert.deepEqual(await pending, CANCELLED);
  assert.equal(await closed.promise, true);
  assert.equal(requests, 1);
});
