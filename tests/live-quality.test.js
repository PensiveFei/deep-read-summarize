'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { receipt, config, failureReason, OPTIONS, DIGEST } = require('../benchmarks/evaluation/live-quality.cjs');
const { loadCorpus } = require('../benchmarks/quality/score');

test('live quality uses the frozen public corpus and isolates the previous plugin from Core options', () => {
  const { digest, corpus } = loadCorpus();
  assert.equal(digest, DIGEST);
  assert.equal(corpus.cases.length, 16);
  const last = mode => config(mode, 'input.txt', 'sessions').at(-1).config;
  assert.equal(Object.hasOwn(last('baseline'), 'coreLocalText'), false);
  assert.equal(last('managed').coreLocalText, true);
  assert.deepEqual(last('direct').coreLocalText.allowedSources, ['input.txt']);
  assert.deepEqual(last('baseline').options, last('managed').options);
});

test('quality capture joins the untruncated tool result and rejects crossed samples and routes', () => {
  const args = { input: './a.txt', type: 'paper', options: OPTIONS };
  const tool = 'deep_read_summarize';
  const stream = [{ type: 'tool_call', tool, callId: 'c' }, { type: 'tool_result', callId: 'c', status: 'completed' }];
  const old = { ok: true, kind: 'paper', note: 'full body', lengthMode: 'concise', fastMode: true, minWords: 1 };
  const modern = { ...old, contractVersion: 1, qualityEvidence: { sourceSha256: 'hash' },
    modelProvider: { id: 'dsh-managed', requestedModel: 'deepseek-v4-pro', requestedRoute: { provider: 'deepseek-official' },
      target: { mode: 'delegated' } } };
  const journal = value => [{ type: 'tool/call', data: { callId: 'c', name: tool, arguments: JSON.stringify(args) } },
    { type: 'tool/result', surfaceOp: 'append', data: { message: { toolCallId: 'c', content: [{ text: JSON.stringify(value) }] } } }];
  assert.deepEqual(receipt(stream, journal(old), args, 'baseline').result, old);
  assert.deepEqual(receipt(stream, journal(modern), args, 'managed', 'hash').result, modern);
  assert.throws(() => receipt(stream, journal(modern), args, 'direct', 'hash'), /provider/);
  assert.throws(() => receipt(stream, journal(modern), args, 'managed', 'other'), /snapshot/);
  assert.throws(() => receipt(stream, journal(modern), args, 'baseline'), /unexpected_core/);
  assert.throws(() => receipt(stream, journal(old), { ...args, type: 'web' }, 'baseline'), /arguments/);
  for (const [actual, fields] of [
    [{ ...args, input: 'a.txt', type: 'auto' }, ['input', 'type']],
    [{ ...args, options: { ...OPTIONS, minWords: '1', resumeReads: undefined } }, ['options.minWords', 'options.resumeReads']],
    [{ ...args, private_field: 'secret', options: { ...OPTIONS, private_setting: true } }, ['*', 'options.*']],
    [{ ...args, options: null }, ['options']],
    [null, ['arguments']]
  ]) {
    const wrong = journal(old);
    wrong[0].data.arguments = JSON.stringify(actual);
    assert.throws(() => receipt(stream, wrong, args, 'baseline'), err => {
      assert.equal(failureReason(err), 'different_arguments');
      assert.deepEqual(err.fields, fields);
      assert.doesNotMatch(JSON.stringify(err), /private|secret|a\.txt/);
      return true;
    });
  }
  assert.throws(() => receipt(stream.slice(1), journal(old), args, 'baseline'), /missing/);
  assert.throws(() => receipt(stream, journal({ ...old, note: '' }), args, 'baseline'), /missing_note/);
});

test('quality failures retain fixed reason codes without leaking arbitrary child output', () => {
  const privateText = 'private_child_detail';
  const child = { message: privateText, stdout: privateText, stderr: privateText };
  assert.equal(failureReason(new Error(privateText)), 'runtime_error');
  assert.equal(failureReason({ ...child, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true, signal: 'SIGTERM' }), 'dsh_output_limit');
  assert.equal(failureReason({ ...child, killed: true, signal: 'SIGTERM' }), 'dsh_timeout');
  assert.equal(failureReason({ ...child, killed: false, signal: 'SIGTERM' }), 'dsh_interrupted');
  assert.equal(failureReason({ ...child, code: 1 }), 'dsh_nonzero_exit');
  assert.equal(failureReason(new SyntaxError(privateText)), 'invalid_json');
  assert.throws(() => receipt([], [], {}, 'managed'), err => failureReason(err) === 'missing_or_duplicate_call');
});
