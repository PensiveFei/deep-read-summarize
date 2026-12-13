'use strict';

// Diagnostic bridge used only by the F03 feasibility probe.
const STAGE = [
  'const options = { label: "DeepRead probe", phase: "probe" };',
  'if (args.schema) options.schema = args.schema;',
  'return await agent(args.prompt, options);'
].join('\n');

const META = {
  name: 'deepread-managed-probe',
  description: 'Verify one delegated model stage',
  phases: [{ title: 'probe', detail: 'Run one model stage' }]
};

async function runStage(engine, { parent, signal, prompt, schema }) {
  if (signal.aborted) return { status: 'cancelled' };
  const run = engine.start({ script: STAGE, meta: META, args: schema ? { prompt, schema } : { prompt }, parent, signal });
  let result;
  try {
    result = await run.result;
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    await run.dispose();
  }
  if (signal.aborted) return { status: 'cancelled' };
  if (!result || result.stopReason !== 'completed') {
    return { status: 'failed', reason: result?.stopReason || 'missing_stop_reason' };
  }
  const value = result.value;
  if (schema) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { status: 'failed', reason: 'invalid_output' };
    }
    return { status: 'completed', kind: 'json', value };
  }
  if (typeof value !== 'string') return { status: 'failed', reason: 'invalid_output' };
  return { status: 'completed', kind: 'text', value };
}

module.exports = { runStage };

if (require.main === module) {
  const assert = require('node:assert/strict');
  const { test } = require('node:test');
  const { mock } = require('node:test');
  const vm = require('node:vm');

  function fixture(result) {
    const dispose = mock.fn(async () => {});
    const start = mock.fn(({ script, args }) => ({
      result: Promise.resolve().then(() => result(script, args)),
      dispose
    }));
    const parent = { id: 'parent-fixture' };
    const controller = new AbortController();
    return { engine: { start }, dispose, controller, request: { parent, signal: controller.signal, prompt: 'Read the probe.' } };
  }

  test('forwards the parent and signal and returns a text result', async () => {
    const plan = fixture(async (script, args) => {
      const value = await vm.runInNewContext('(async () => {\n' + script + '\n})()', {
        args,
        agent(prompt, options) {
          assert.equal(prompt, 'Read the probe.');
          assert.equal(options.phase, 'probe');
          assert.equal(options.schema, undefined);
          return 'probe text';
        }
      });
      return { stopReason: 'completed', value };
    });

    assert.deepEqual(await runStage(plan.engine, plan.request), {
      status: 'completed', kind: 'text', value: 'probe text'
    });
    const [start] = plan.engine.start.mock.calls;
    assert.equal(start.arguments[0].parent, plan.request.parent);
    assert.equal(start.arguments[0].signal, plan.controller.signal);
    assert.equal(plan.dispose.mock.callCount(), 1);
  });

  test('forwards the schema through the stage script and returns structured output', async () => {
    const schema = {
      type: 'object', properties: { ok: { type: 'boolean' } },
      required: ['ok'], additionalProperties: false
    };
    const plan = fixture(async (script, args) => {
      const value = await vm.runInNewContext('(async () => {\n' + script + '\n})()', {
        args,
        agent(prompt, options) {
          assert.equal(prompt, 'Read the probe.');
          assert.equal(options.schema, schema);
          return { ok: true };
        }
      });
      return { stopReason: 'completed', value };
    });

    assert.deepEqual(await runStage(plan.engine, { ...plan.request, schema }), {
      status: 'completed', kind: 'json', value: { ok: true }
    });
    assert.equal(plan.dispose.mock.callCount(), 1);
  });

  test('reports invalid output and host stop reasons after releasing each run', async () => {
    const invalid = fixture(() => ({ stopReason: 'completed', value: null }));
    assert.deepEqual(await runStage(invalid.engine, invalid.request), {
      status: 'failed', reason: 'invalid_output'
    });
    assert.equal(invalid.dispose.mock.callCount(), 1);

    const stopped = fixture(() => ({ stopReason: 'error', value: 'do not deliver' }));
    assert.deepEqual(await runStage(stopped.engine, stopped.request), { status: 'failed', reason: 'error' });
    assert.equal(stopped.dispose.mock.callCount(), 1);
  });

  test('releases a run whose result rejects', async () => {
    const error = new Error('test engine rejection');
    const plan = fixture(() => { throw error; });
    await assert.rejects(runStage(plan.engine, plan.request), error);
    assert.equal(plan.dispose.mock.callCount(), 1);
  });

  test('discards a late successful response after cancellation and releases the run', async () => {
    let finish;
    const result = new Promise(resolve => { finish = resolve; });
    const plan = fixture(() => result);
    const completion = runStage(plan.engine, plan.request);
    plan.controller.abort();
    finish({ stopReason: 'completed', value: 'late response' });

    assert.deepEqual(await completion, { status: 'cancelled' });
    assert.equal(plan.dispose.mock.callCount(), 1);
  });

  test('does not start a run for an already-aborted request', async () => {
    const plan = fixture(() => { throw new Error('unexpected start'); });
    plan.controller.abort();
    assert.deepEqual(await runStage(plan.engine, plan.request), { status: 'cancelled' });
    assert.equal(plan.engine.start.mock.callCount(), 0);
    assert.equal(plan.dispose.mock.callCount(), 0);
  });
}
