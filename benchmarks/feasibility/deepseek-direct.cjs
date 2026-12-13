'use strict';

// Feasibility probe only. The caller owns the policy and supplies the public fixture.
const DEEPSEEK_ORIGIN = 'https://api.deepseek.com';
const MODEL = 'deepseek-flash';

function failed(reason, metadata = null) {
  return { status: 'failed', reason, metadata };
}

function httpFailure(status) {
  if (status === 401 || status === 403) return 'auth_failed';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'provider_unavailable';
  return 'http_error';
}

async function requestDirect({ origin, model = MODEL, source, authorizeModel, apiKey, signal, transport = fetch }) {
  const cancelled = { status: 'cancelled' };
  if (signal.aborted) return cancelled;

  let endpoint;
  try {
    endpoint = new URL('/chat/completions', origin);
  } catch {
    return failed('invalid_destination');
  }
  const loopback = endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1';
  if (origin !== endpoint.origin || (origin !== DEEPSEEK_ORIGIN && !loopback)) {
    return failed('invalid_destination');
  }

  let decision;
  try {
    decision = await authorizeModel({ mode: 'direct', origin }, source.id, signal);
  } catch {
    return signal.aborted ? cancelled : failed('policy_unavailable');
  }
  if (signal.aborted) return cancelled;
  if (decision !== 'allowed') return failed('permission_denied');
  if (!apiKey?.trim()) return failed('missing_credentials');

  let response;
  try {
    response = await transport(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'Return a JSON object with exactly two properties. Example: {"line":1,"quote":"Example input."} Copy the user message verbatim as quote.' },
          { role: 'user', content: source.line }
        ],
        stream: false,
        response_format: { type: 'json_object' },
        thinking: { type: 'disabled' },
        max_tokens: 128
      })
    });
  } catch {
    return signal.aborted ? cancelled : failed('transport_error');
  }

  if (signal.aborted || !response.ok) {
    await response.body?.cancel().catch(() => {});
    if (signal.aborted) return cancelled;
    return failed(httpFailure(response.status), { httpStatus: response.status });
  }

  let body;
  try {
    body = await response.json();
  } catch {
    return signal.aborted ? cancelled : failed('invalid_response');
  }
  if (signal.aborted) return cancelled;

  const choice = body?.choices?.[0];
  const metadata = {
    requestId: response.headers.get('x-request-id') ?? body?.id ?? null,
    model: body?.model ?? null,
    finishReason: choice?.finish_reason ?? null,
    usage: body?.usage ?? null
  };
  if (!choice) return failed('invalid_response', metadata);
  if (choice.finish_reason !== 'stop') return failed('incomplete_output', metadata);

  let value;
  try {
    value = JSON.parse(choice.message?.content);
  } catch {
    return failed('invalid_structured_output', metadata);
  }
  if (value?.line !== 1 || value.quote !== source.line || Object.keys(value).length !== 2) {
    return failed('invalid_structured_output', metadata);
  }
  return { status: 'completed', value, metadata };
}

module.exports = { requestDirect, DEEPSEEK_ORIGIN, MODEL };

if (require.main === module) {
  const assert = require('node:assert/strict');
  const test = require('node:test');

  const origin = 'http://127.0.0.1:31999';
  const source = { id: 'public-fixture', line: 'A public test line.' };
  const value = { line: 1, quote: source.line };
  const permit = async () => 'allowed';

  function run(options) {
    return requestDirect({
      origin, source, authorizeModel: permit, apiKey: 'loopback-only',
      signal: new AbortController().signal, ...options
    });
  }

  function reply(content = JSON.stringify(value), finishReason = 'stop') {
    return Response.json({
      id: 'completion-fixture', model: 'fixture-model',
      choices: [{ finish_reason: finishReason, message: { content } }],
      usage: { prompt_tokens: 27, completion_tokens: 10, total_tokens: 37 }
    }, { headers: { 'x-request-id': 'request-fixture' } });
  }

  test('denied, missing permission, or missing credential sends zero requests', async () => {
    let requests = 0;
    const transport = async () => { requests++; return reply(); };
    for (const decision of ['denied', undefined]) {
      const result = await run({ authorizeModel: async () => decision, transport });
      assert.equal(result.reason, 'permission_denied');
    }
    const unavailable = await run({ authorizeModel: async () => { throw new Error('Policy offline'); }, transport });
    assert.equal(unavailable.reason, 'policy_unavailable');
    const missing = await run({ apiKey: '', transport });
    assert.equal(missing.reason, 'missing_credentials');
    assert.equal(requests, 0);
  });

  test('requires a canonical allowed origin and authorizes the exact source and scope before fetch', async () => {
    let calls = 0;
    const transport = async () => { calls++; return reply(); };
    for (const invalid of ['outside', 'https://example.test', 'http://localhost:31999', origin + '/other',
      'https://api.deepseek.com@example.test', DEEPSEEK_ORIGIN + '/#fragment']) {
      const result = await run({ origin: invalid, transport });
      assert.equal(result.reason, 'invalid_destination');
    }

    const signal = new AbortController().signal;
    let approved = false;
    const result = await run({
      origin: DEEPSEEK_ORIGIN,
      signal,
      authorizeModel: async (target, sourceId, seenSignal) => {
        assert.deepEqual(target, { mode: 'direct', origin: DEEPSEEK_ORIGIN });
        assert.equal(sourceId, source.id);
        assert.equal(seenSignal, signal);
        approved = true;
        return 'allowed';
      },
      transport: async (endpoint, options) => {
        assert.ok(approved);
        assert.equal(endpoint.href, DEEPSEEK_ORIGIN + '/chat/completions');
        assert.equal(options.method, 'POST');
        assert.equal(options.signal, signal);
        assert.equal(options.redirect, 'error');
        assert.equal(options.headers.Authorization, 'Bearer loopback-only');
        assert.deepEqual(JSON.parse(options.body), {
          model: MODEL,
          messages: [
            { role: 'system', content: 'Return a JSON object with exactly two properties. Example: {"line":1,"quote":"Example input."} Copy the user message verbatim as quote.' },
            { role: 'user', content: source.line }
          ],
          stream: false,
          response_format: { type: 'json_object' },
          thinking: { type: 'disabled' },
          max_tokens: 128
        });
        return transport();
      }
    });
    assert.equal(calls, 1);
    assert.deepEqual(result, {
      status: 'completed', value, metadata: {
        requestId: 'request-fixture', model: 'fixture-model', finishReason: 'stop',
        usage: { prompt_tokens: 27, completion_tokens: 10, total_tokens: 37 }
      }
    });
  });

  test('rejects malformed JSON, wrong shape, wrong quote, and truncated output', async () => {
    for (const content of ['', '{', 'null', '{"line":"1","quote":"A public test line."}',
      '{"line":2,"quote":"A public test line."}', '{"line":1,"quote":"Another line."}',
      '{"line":1,"quote":"A public test line.","extra":true}']) {
      const result = await run({ transport: async () => reply(content) });
      assert.equal(result.reason, 'invalid_structured_output', content);
    }
    const truncated = await run({ transport: async () => reply(JSON.stringify(value), 'length') });
    assert.equal(truncated.reason, 'incomplete_output');
    assert.equal(truncated.metadata.finishReason, 'length');
  });

  test('returns null for metadata the provider did not supply', async () => {
    const result = await run({ transport: async () => Response.json({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }]
    }) });
    assert.deepEqual(result.metadata, { requestId: null, model: null, finishReason: 'stop', usage: null });
  });

  test('cancellation before or during authorization sends zero requests', async () => {
    let calls = 0;
    const transport = async () => { calls++; return reply(); };
    const before = new AbortController();
    before.abort();
    const preCancelled = await run({ signal: before.signal, transport });
    const during = new AbortController();
    const policyCancelled = await run({
      signal: during.signal,
      authorizeModel: async () => { during.abort(); return 'allowed'; },
      transport
    });
    assert.deepEqual(preCancelled, { status: 'cancelled' });
    assert.deepEqual(policyCancelled, { status: 'cancelled' });
    assert.equal(calls, 0);
  });

  test('passes the cancellation signal and discards a response delivered after cancellation', async () => {
    const controller = new AbortController();
    const result = await run({
      signal: controller.signal,
      transport: async (_, { signal }) => {
        assert.equal(signal, controller.signal);
        controller.abort();
        return reply();
      }
    });
    assert.deepEqual(result, { status: 'cancelled' });
  });

  test('maps HTTP and connection errors without retrying', async () => {
    for (const [status, reason] of [[401, 'auth_failed'], [403, 'auth_failed'],
      [429, 'rate_limited'], [503, 'provider_unavailable'], [400, 'http_error']]) {
      let calls = 0;
      const result = await run({
        transport: async () => { calls++; return new Response(null, { status }); }
      });
      assert.deepEqual(result, { status: 'failed', reason, metadata: { httpStatus: status } });
      assert.equal(calls, 1);
    }
    let calls = 0;
    const disconnected = await run({ transport: async () => { calls++; throw new Error('Connection closed'); } });
    assert.deepEqual(disconnected, { status: 'failed', reason: 'transport_error', metadata: null });
    assert.equal(calls, 1);
  });
}
