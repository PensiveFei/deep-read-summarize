'use strict';

const assert = require('node:assert/strict');
const { setImmediate: nextTurn } = require('node:timers/promises');
const test = require('node:test');
const vm = require('node:vm');

const { createDshManagedExecutor } = require('../lib/hosts/dsh/managed-executor');
const { createManagedProvider } = require('../lib/providers/managed');
const { QUOTE } = require('./fixtures/f03/replay.cjs');

const MODEL_REF = 'fixture-managed';
const SCHEMA = Object.freeze({
  type: 'object', properties: { line: { type: 'integer' }, quote: { type: 'string' } },
  required: ['line', 'quote'], additionalProperties: false
});
const ROUTE = { provider: 'fixture-host', model: 'fixture-model' };
const OBSERVED = { ...ROUTE, revision: 'fixed-1' };
const USAGE = { inputTokens: 20, outputTokens: 9 };

function request(overrides = {}) {
  return {
    callId: 'map-1', phase: 'map', modelRef: MODEL_REF, deadlineAtMs: Date.now() + 5000, maxOutputTokens: 120,
    messages: [{ role: 'system', content: 'Read the public source.' }, { role: 'user', content: QUOTE }],
    output: { kind: 'text' }, ...overrides
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function executeScript({ script, args }, agent) {
  return vm.runInNewContext('(async () => {\n' + script + '\n})()', { args, agent });
}

function fixture({ result, onDispose, onStart, parent, llm, now, maxInFlight } = {}) {
  const starts = [], disposals = [];
  const caller = parent ?? { model: { current: () => ROUTE } };
  const engine = {
    start(input) {
      starts.push(input);
      onStart?.(input);
      return {
        result: Promise.resolve().then(() => result ? result(input) : { stopReason: 'completed', value: 'Finished note.' }),
        async dispose() {
          disposals.push(input);
          await onDispose?.(input);
        }
      };
    }
  };
  const executor = createDshManagedExecutor({ engine, parent: caller, llm, now, maxInFlight, modelRef: MODEL_REF });
  const provider = createManagedProvider({ executor, id: 'fixture-delegate' });
  return { provider, caller, starts, disposals, executor };
}

const noObservation = { route: null, usage: null };
const cancelled = { status: 'stopped', reason: 'cancelled', ...noObservation };

test('the managed Provider accepts a generic executor and preserves v1 requests and results', async () => {
  const output = { status: 'completed', output: { kind: 'text', text: 'Other host result' }, ...noObservation };
  const profile = { contextWindow: null, maxOutputTokens: null, outputLimit: 'estimated',
    structuredOutput: 'none', maxInFlight: 1, resolvedRoute: null };
  const signal = new AbortController().signal;
  const input = request();
  const provider = createManagedProvider({
    executor: {
      async describeModel(ref, actualSignal) {
        assert.equal(ref, MODEL_REF);
        assert.equal(actualSignal, signal);
        return profile;
      },
      async execute(actualRequest, actualSignal) {
        assert.equal(actualRequest, input);
        assert.equal(actualSignal, signal);
        return output;
      }
    }
  });
  assert.deepEqual(provider.target, { mode: 'delegated' });
  assert.equal(provider.id, 'managed');
  assert.deepEqual(await provider.describeModel(MODEL_REF, signal), profile);
  assert.deepEqual(await provider.generate(input, signal), output);
});

test('DSH binds the session route and declares only reported capacities and an estimated output cap', async () => {
  let current = { ...ROUTE }, metadataCalls = 0;
  const signal = new AbortController().signal;
  const parent = { model: { current: () => current } };
  const f = fixture({
    parent, maxInFlight: 3,
    llm: { async resolveModelInfo(provider, model, actualSignal) {
      metadataCalls++;
      assert.equal(provider, ROUTE.provider);
      assert.equal(model, ROUTE.model);
      assert.equal(actualSignal, signal);
      return { context: { contextWindow: 16000 }, defaultMaxTokens: 512 };
    } }
  });
  assert.deepEqual(await f.provider.describeModel(MODEL_REF, signal), {
    contextWindow: 16000, maxOutputTokens: 512, outputLimit: 'estimated', structuredOutput: 'schema', maxInFlight: 3,
    resolvedRoute: { ...ROUTE, revision: null }
  });
  current = { provider: 'other-provider', model: 'other-model' };
  const result = await f.provider.generate(request(), signal);
  assert.equal(result.status, 'completed');
  assert.deepEqual(f.starts[0].args.route, ROUTE);
  assert.equal(result.route, null, 'parent selection is not evidence of the child model');
  assert.equal(result.usage, null);
  assert.equal(metadataCalls, 1);
  assert.deepEqual(f.disposals, f.starts);
});

test('Desktop binds the active request header once when the parent has no model selection API', async () => {
  const signal = new AbortController().signal;
  let reads = 0;
  const config = { ...ROUTE, maxTokens: 100, reasoningEffort: 'high' };
  const parent = {
    options: { provider: 'initial', model: 'initial' },
    session: { requestHeader() { reads++; return { config }; } }
  };
  const f = fixture({ parent });
  const profile = await f.provider.describeModel(MODEL_REF, signal);
  assert.deepEqual(profile.resolvedRoute, { ...ROUTE, revision: null });
  config.model = 'later';
  const result = await f.provider.generate(request(), signal);
  assert.equal(reads, 1);
  assert.deepEqual(f.executor.getRequestedRoute(), ROUTE);
  assert.deepEqual(f.starts[0].args.route, ROUTE);
  assert.equal(result.route, null, 'the parent route does not identify the child response');
});

test('Desktop never combines partial routes, or replaces the current selection with a stale header', async () => {
  const signal = new AbortController().signal;
  const stale = { requestHeader() { throw new Error('must not inspect older requests'); } };
  const current = fixture({ parent: { model: { current: () => ROUTE }, session: stale } });
  await current.provider.generate(request(), signal);
  assert.deepEqual(current.starts[0].args.route, ROUTE);
  for (const parent of [
    { session: { requestHeader: () => undefined }, options: ROUTE },
    { session: { requestHeader: () => ({ config: { ...ROUTE, model: ' ' } }) } },
    { session: { requestHeader: () => ({ config: { model: ROUTE.model } }) } },
    { session: { requestHeader() { throw new Error('metadata unavailable'); } } },
    { model: { current: () => undefined }, session: { requestHeader: () => ({ config: ROUTE }) } }
  ]) {
    const f = fixture({ parent });
    const result = await f.provider.generate(request(), signal);
    assert.equal(result.status, 'completed');
    assert.equal(f.executor.getRequestedRoute(), null);
    assert.equal(f.starts[0].args.route, undefined);
    assert.equal(result.route, null);
  }
});

test('the staged text call sends plain args to one child and preserves the full reply and measured metadata', async () => {
  const source = '原文行：“' + QUOTE + '”\n"}; return "source text";';
  const inputRequest = request({ messages: [{ role: 'system', content: 'Read this public material.' },
    { role: 'user', content: source }] });
  const text = '  Complete Markdown\n' + '结尾。'.repeat(35) + '\n';
  const f = fixture({
    result: async input => ({
      stopReason: 'completed',
      value: await executeScript(input, (prompt, options) => {
        assert.equal(options.phase, 'map');
        assert.equal(options.label, 'DeepRead map');
        assert.equal(options.schema, undefined);
        assert.deepEqual({ provider: options.provider, model: options.model }, ROUTE);
        assert.match(prompt, /120 output tokens/);
        assert.deepEqual(JSON.parse(prompt.split('\n\nModel messages (JSON):\n')[1]), inputRequest.messages);
        return text;
      }),
      route: OBSERVED, usage: USAGE
    })
  });
  const signal = new AbortController().signal;
  const result = await f.provider.generate(inputRequest, signal);
  assert.deepEqual(result, { status: 'completed', output: { kind: 'text', text }, route: OBSERVED, usage: USAGE });
  assert.equal(f.starts.length, 1);
  assert.equal(f.starts[0].parent, f.caller);
  assert.equal(f.starts[0].maxTotalAgents, 1);
  assert.equal(f.starts[0].script.includes(source), false);
  assert.deepEqual(f.disposals, f.starts);
});

test('the staged structured call forwards the schema and treats payload metadata as data', async () => {
  const payload = { line: 1, quote: QUOTE, usage: { inputTokens: 999 } };
  const f = fixture({ result: async input => ({
    stopReason: 'completed',
    value: await executeScript(input, (prompt, options) => {
      assert.match(prompt, /structured_output/);
      assert.equal(options.schema, SCHEMA);
      return payload;
    }),
    route: { ...OBSERVED, revision: '' }, usage: { inputTokens: 0, outputTokens: '9' }
  }) });
  const signal = new AbortController().signal;
  const result = await f.provider.generate(request({ phase: 'verify', output: { kind: 'structured', schema: SCHEMA } }), signal);
  assert.deepEqual(result, {
    status: 'completed', output: { kind: 'json', value: payload },
    route: { ...ROUTE, revision: null }, usage: { inputTokens: 0, outputTokens: null }
  });
  assert.deepEqual(f.disposals, f.starts);

  const noUsage = fixture({ result: () => ({ stopReason: 'completed', value: payload }) });
  assert.deepEqual(await noUsage.provider.generate(request({ output: { kind: 'structured', schema: SCHEMA } }), signal),
    { status: 'completed', output: { kind: 'json', value: payload }, ...noObservation });
  assert.deepEqual(noUsage.disposals, noUsage.starts);
});

test('absent or unavailable metadata remains unknown and never makes an engine call', async () => {
  const signal = new AbortController().signal;
  for (const f of [
    fixture({ parent: {} }),
    fixture({ llm: { async resolveModelInfo() { throw new Error('No metadata available'); } } }),
    fixture({ llm: { async resolveModelInfo() { return { context: { contextWindow: -1 }, defaultMaxTokens: '512' }; } } })
  ]) {
    const model = await f.provider.describeModel(MODEL_REF, signal);
    assert.equal(model.contextWindow, null);
    assert.equal(model.maxOutputTokens, null);
    assert.equal(model.outputLimit, 'estimated');
    assert.deepEqual(f.starts, []);
  }
});

test('unsupported model references and non-object schemas never acquire a run', async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  await assert.rejects(f.provider.describeModel('different-model', signal), { code: 'unsupported_capability' });
  for (const input of [
    request({ modelRef: 'different-model' }),
    request({ output: { kind: 'structured', schema: { type: 'array', items: { type: 'number' } } } })
  ]) {
    const result = await f.provider.generate(input, signal);
    assert.equal(result.error.code, 'unsupported_capability');
  }
  assert.deepEqual(f.starts, []);
  assert.deepEqual(f.disposals, []);
});

test('invalid and empty workflow outputs stay failed and dispose their runs exactly once', async t => {
  for (const [name, outcome, output = { kind: 'text' }] of [
    ['missing status', { value: 'unverified' }],
    ['null child value', { stopReason: 'completed', value: null }],
    ['blank text', { stopReason: 'completed', value: ' \n' }],
    ['array instead of an object', { stopReason: 'completed', value: [] }, { kind: 'structured', schema: SCHEMA }],
    ['string instead of an object', { stopReason: 'completed', value: '{"line":1}' }, { kind: 'structured', schema: SCHEMA }]
  ]) {
    await t.test(name, async () => {
      const f = fixture({ result: () => outcome });
      const result = await f.provider.generate(request({ output }), new AbortController().signal);
      assert.equal(result.status, 'failed');
      assert.equal(result.error.code, 'invalid_output');
      assert.equal(f.disposals.length, 1);
      assert.deepEqual(f.disposals, f.starts);
    });
  }
});

test('verification retries once as JSON text when the native workflow returns no structured result', async t => {
  for (const fallback of ['json', 'invalid text', 'cancelled during cleanup']) {
    await t.test(fallback, async () => {
      const control = new AbortController();
      const expected = { line: 1, quote: QUOTE };
      const f = fixture({
        result(input) {
          if (input.args.schema) return { stopReason: 'completed', route: OBSERVED, usage: USAGE };
          assert.match(input.args.prompt, /JSON object matching this JSON Schema/);
          return { stopReason: 'completed', value: fallback === 'json' ? JSON.stringify(expected) : 'I verified it.',
            route: OBSERVED, usage: USAGE };
        },
        onDispose() { if (fallback === 'cancelled during cleanup') control.abort(); }
      });
      const output = await f.provider.generate(request({ phase: 'verify', output: { kind: 'structured', schema: SCHEMA } }), control.signal);
      assert.equal(f.starts.length, fallback === 'cancelled during cleanup' ? 1 : 2);
      assert.deepEqual(f.disposals, f.starts);
      assert.ok(f.starts.every(start => start.args.route.model === ROUTE.model));
      if (fallback === 'json') {
        assert.deepEqual(output, { status: 'completed', output: { kind: 'json', value: expected }, route: OBSERVED,
          usage: { inputTokens: 40, outputTokens: 18 } });
      } else if (fallback === 'invalid text') {
        assert.equal(output.status, 'failed');
        assert.equal(output.error.code, 'invalid_output');
      } else assert.deepEqual(output, cancelled);
    });
  }
});

test('workflow failures use typed codes when available and discard partial text', async t => {
  for (const [name, outcome, code] of [
    ['native unsupported schema', { stopReason: 'error', error: 'WorkflowError: agent() schema is outside the supported subset — unsupported JSON schema' }, 'unsupported_capability'],
    ['authentication', { stopReason: 'error', error: { code: 'AUTH', message: 'private transport details' } }, 'auth_failed'],
    ['rate limit', { stopReason: 'error', error: { status: 429 } }, 'rate_limited'],
    ['timeout', { stopReason: 'error', error: { code: 'ETIMEDOUT' } }, 'timeout'],
    ['unknown workflow code', { stopReason: 'error', error: 'A child failed with no typed code' }, 'unavailable'],
    ['unknown stop reason', { stopReason: 'stopped_unexpectedly' }, 'unavailable']
  ]) {
    await t.test(name, async () => {
      const f = fixture({ result: () => ({ value: 'partial text', ...outcome, route: OBSERVED, usage: USAGE }) });
      const result = await f.provider.generate(request(), new AbortController().signal);
      assert.equal(result.status, 'failed');
      assert.equal(result.error.code, code);
      assert.deepEqual(result.route, OBSERVED);
      assert.deepEqual(result.usage, USAGE);
      assert.equal('output' in result, false);
      assert.doesNotMatch(result.error.message, /private transport/);
      assert.deepEqual(f.disposals, f.starts);
    });
  }
});

test('a rejected start, a rejected result and a rejected disposer preserve lifecycle ownership', async () => {
  const signal = new AbortController().signal;
  const start = fixture({ onStart() { throw Object.assign(new Error('No adapter'), { code: 'NO_ADAPTER' }); } });
  assert.equal((await start.provider.generate(request(), signal)).error.code, 'unsupported_capability');
  assert.equal(start.starts.length, 1);
  assert.deepEqual(start.disposals, []);

  const result = fixture({ result() { throw Object.assign(new Error('Provider unavailable'), { statusCode: 429 }); },
    onDispose() { throw new Error('Cleanup also failed'); } });
  assert.equal((await result.provider.generate(request(), signal)).error.code, 'rate_limited');
  assert.equal(result.disposals.length, 1);

  const dispose = fixture({ onDispose() { throw new Error('Cleanup failed'); } });
  const failure = await dispose.provider.generate(request(), signal);
  assert.equal(failure.error.code, 'unavailable');
  assert.equal('output' in failure, false);
  assert.deepEqual(dispose.disposals, dispose.starts);
});

test('length, policy and host cancellation stop without delivering partial output', async () => {
  for (const reason of ['length', 'policy', 'cancelled']) {
    const f = fixture({ result: () => ({ stopReason: reason, value: 'partial', route: OBSERVED, usage: USAGE }) });
    assert.deepEqual(await f.provider.generate(request(), new AbortController().signal),
      reason === 'cancelled' ? cancelled : { status: 'stopped', reason, route: OBSERVED, usage: USAGE });
    assert.deepEqual(f.disposals, f.starts);
  }
});

test('pre-aborted and expired calls never start a workflow', async () => {
  const f = fixture();
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await f.provider.generate(request(), controller.signal), cancelled);
  const expired = await f.provider.generate(request({ deadlineAtMs: Date.now() - 1 }), new AbortController().signal);
  assert.equal(expired.error.code, 'timeout');
  assert.equal(f.starts.length, 0);
  assert.equal(f.disposals.length, 0);
});

test('abort discards a non-cooperative late result and waits for exactly one disposal', { timeout: 5000 }, async () => {
  const ready = deferred(), late = deferred();
  const f = fixture({ result(input) { ready.resolve(input.signal); return late.promise; } });
  const controller = new AbortController();
  const pending = f.provider.generate(request(), controller.signal);
  const childSignal = await ready.promise;
  controller.abort();
  assert.deepEqual(await pending, cancelled);
  assert.equal(childSignal.aborted, true);
  assert.equal(f.disposals.length, 1);
  late.resolve({ stopReason: 'completed', value: 'late notes', route: OBSERVED, usage: USAGE });
  await nextTurn();
  assert.deepEqual(f.disposals, f.starts);
});

test('cancellation arriving during cleanup suppresses an otherwise completed result', { timeout: 5000 }, async () => {
  const disposing = deferred(), released = deferred();
  const controller = new AbortController();
  const f = fixture({ onDispose() { disposing.resolve(); return released.promise; } });
  const pending = f.provider.generate(request(), controller.signal);
  await disposing.promise;
  let returned = false;
  pending.then(() => { returned = true; });
  controller.abort();
  await nextTurn();
  assert.equal(returned, false);
  released.resolve();
  assert.deepEqual(await pending, cancelled);
  assert.equal(f.disposals.length, 1);
});

test('a running stage shares its deadline with the child and disposes before returning a timeout', { timeout: 5000 }, async () => {
  const ready = deferred(), late = deferred();
  const clock = 1700000000000;
  const f = fixture({ now: () => clock, result(input) { ready.resolve(input.signal); return late.promise; } });
  const result = f.provider.generate(request({ deadlineAtMs: clock + 50 }), new AbortController().signal);
  const childSignal = await ready.promise;
  assert.equal((await result).error.code, 'timeout');
  assert.equal(childSignal.aborted, true);
  assert.equal(f.disposals.length, 1);
  late.reject(new Error('Late child error'));
  await nextTurn();
  assert.deepEqual(f.disposals, f.starts);
});
