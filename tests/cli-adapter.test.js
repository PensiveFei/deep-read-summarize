'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { QUOTE, LINES } = require('./fixtures/f03/replay.cjs');

const SCRIPT = path.join(__dirname, '../scripts/deepread.js');
const SOURCE = path.join(__dirname, 'fixtures/e2e/source.md');
const INPUT = 'public source.md';
const MOCK_KEY = 'cli-fixture-bearer';
const MODEL = 'deepseek-flash';
const OBSERVED_MODEL = 'fixture-reported-model';
const TEST_OPTIONS = { timeout: 20000 };

function installTestTransport() {
  const assert = require('node:assert/strict');
  const original = globalThis.fetch;
  const origin = new URL(process.env.DRS_CLI_TEST_ORIGIN);
  assert.equal(origin.protocol, 'http:');
  assert.equal(origin.hostname, '127.0.0.1');
  globalThis.fetch = (url, init) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    assert.equal(init.redirect, 'error');
    return original(new URL('/chat/completions', origin), init);
  };

  process.on('SIGINT', () => process.send({ kind: 'interrupted' }));
  // On Windows child.kill implements signal names as abrupt termination.
  // Deliver the event through Node so the normal CLI handler can run.
  process.on('message', command => {
    if (command === 'interrupt') process.emit('SIGINT');
  });
  process.channel.unref();

  if (process.env.DRS_CLI_TEST_PAUSE_WRITE !== '1') return;
  const files = require('node:fs/promises');
  const open = files.open;
  files.open = async (file, flags, mode) => {
    const handle = await open(file, flags, mode);
    if (flags !== 'wx') return handle;
    const write = handle.writeFile.bind(handle);
    handle.writeFile = async (...args) => {
      await write(...args);
      process.channel.ref();
      await new Promise(resolve => {
        function release(command) {
          if (command !== 'publish') return;
          process.removeListener('message', release);
          resolve();
        }
        process.on('message', release);
        process.send({ kind: 'staged', file });
      });
      process.channel.unref();
    };
    return handle;
  };
}

function phaseOf(messages) {
  const system = messages[0].content;
  if (system.includes('判定类型')) return 'classify';
  if (system.includes('精读当前提供的原文行')) return 'map';
  if (system.includes('汇总分块笔记')) return 'reduce';
  assert.match(system, /独立对照原文行/);
  return 'verify';
}

function mockReply(phase, prompt) {
  if (phase === 'classify') return JSON.stringify({ kind: 'blog' });
  if (phase === 'map') {
    assert.match(prompt, /^1: /);
    return '提交信息记录改动原因、验证和边界。';
  }
  if (phase === 'reduce') {
    const frontmatter = prompt.match(/模板：\n(---[\s\S]*?\n---)/);
    assert.ok(frontmatter);
    return [
      frontmatter[1], '# 写清提交信息',
      '## 1. 概述', '记录改动的原因。', '## 2. 结构', '说明验证情况。',
      '## 3. 概念', '一次提交只解决一个问题。',
      '## 4. 引用', '“' + QUOTE + '”（原文第 1 行）'
    ].join('\n');
  }

  const block = prompt.match(/^块 (\d+)（原文行 (\d+)–(\d+)）\n/m);
  assert.ok(block);
  const [, chunk, start, end] = block;
  return JSON.stringify({
    sourceChecked: true, coverage: true, citationsReal: true, terminologyConsistent: true, languageConsistent: true,
    issues: [], chunkChecks: [{ chunkId: chunk, startLine: Number(start), endLine: Number(end),
      covered: true, sourceExcerpt: QUOTE }],
    citationChecks: [{ chunkId: chunk, startLine: 1, endLine: 1, quote: QUOTE,
      sourceQuote: QUOTE, verified: true, location: '原文第 1 行' }]
  });
}

async function fixture(t, { stallMap = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-cli-'));
  const outputDir = path.join(dir, 'output files');
  fs.mkdirSync(outputDir);
  fs.copyFileSync(SOURCE, path.join(dir, INPUT));
  const preload = path.join(dir, 'loopback.cjs');
  fs.writeFileSync(preload, '(' + installTestTransport.toString() + ')();\n');

  const requests = [], errors = [];
  let ready;
  const mapReceived = new Promise(resolve => { ready = resolve; });
  const server = http.createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/chat/completions');
      assert.equal(req.headers.authorization, 'Bearer ' + MOCK_KEY);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString('utf8');
      assert.ok(!text.includes(MOCK_KEY) && !text.includes(INPUT));
      const body = JSON.parse(text);
      assert.equal(body.stream, false);
      assert.ok(body.max_tokens > 0);
      const phase = phaseOf(body.messages);
      requests.push({ phase, model: body.model });
      if (phase === 'classify' || phase === 'verify') assert.deepEqual(body.response_format, { type: 'json_object' });
      if (stallMap && phase === 'map') {
        ready({ closed: once(res, 'close').then(() => !res.writableEnded) });
        return;
      }
      const content = mockReply(phase, body.messages[1].content);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: OBSERVED_MODEL, usage: { prompt_tokens: 20, completion_tokens: 10 },
        choices: [{ finish_reason: 'stop', message: { content } }]
      }));
    } catch (error) {
      errors.push(error);
      res.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const running = new Map();
  t.after(async () => {
    for (const child of running.keys()) child.kill();
    await Promise.allSettled(running.values());
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
    fs.rmSync(dir, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });

  function start({ args = [], provider = true, key = true, pause = false } = {}) {
    const env = { ...process.env, DRS_CLI_TEST_ORIGIN: 'http://127.0.0.1:' + server.address().port };
    delete env.NODE_OPTIONS;
    delete env.NODE_USE_ENV_PROXY;
    delete env.DEEPSEEK_API_KEY;
    delete env.DRS_CLI_TEST_PAUSE_WRITE;
    if (key) env.DEEPSEEK_API_KEY = MOCK_KEY;
    if (pause) env.DRS_CLI_TEST_PAUSE_WRITE = '1';
    const selected = provider ? ['--provider', 'deepseek'] : [];
    const child = spawn(process.execPath, [
      '--require', preload, SCRIPT, ...selected, '--length', 'concise', '--min-words', '1',
      '--timeout-ms', '12000', ...args, INPUT
    ], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const done = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
    });
    running.set(child, done);
    const settled = () => running.delete(child);
    void done.then(settled, settled);
    const unexpectedExit = result => assert.fail('CLI exited before reaching the test action. ' + result.stderr);

    return {
      done,
      nextMessage() {
        return Promise.race([once(child, 'message').then(([message]) => message), done.then(unexpectedExit)]);
      },
      waitingForMap() { return Promise.race([mapReceived, done.then(unexpectedExit)]); },
      interrupt() {
        if (process.platform === 'win32') child.send('interrupt');
        else assert.ok(child.kill('SIGINT'));
      },
      publish() { child.send('publish'); }
    };
  }

  return { start, requests, outputDir };
}

function assertSuccess(run) {
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.signal, null);
  assert.doesNotMatch(run.stdout + run.stderr, /cli-fixture-bearer/);
}

function assertJsonNote(text) {
  const result = JSON.parse(text);
  assert.equal(result.status, 'completed');
  assert.equal(result.contractVersion, 1);
  assert.equal(result.sourceStatus, 'complete');
  assert.equal(result.citationVerification, 'verified', JSON.stringify(result.issues));
  assert.equal(result.qualityPassed, true, JSON.stringify(result.issues));
  assert.ok(result.note.includes(QUOTE));
  assert.equal(result.evidence.sourceSha256, createHash('sha256').update(fs.readFileSync(SOURCE)).digest('hex'));
  assert.equal(result.evidence.sourceLineCount, LINES.length);
  assert.deepEqual(result.evidence.modelCalls.at(-1).observation, {
    route: { provider: 'deepseek', model: OBSERVED_MODEL, revision: null },
    usage: { inputTokens: 20, outputTokens: 10 }
  });
  return result;
}

test('the formal CLI outputs Markdown or a v1 JSON result and writes progress only to stderr', TEST_OPTIONS, async t => {
  const { start, requests, outputDir } = await fixture(t);
  const json = await start({ args: ['--format', 'json', '--model', 'deepseek-v4-pro'] }).done;
  assertSuccess(json);
  assertJsonNote(json.stdout);
  assert.match(json.stderr, /acquire started/);
  assert.match(json.stderr, /verify completed/);
  assert.doesNotMatch(json.stderr, /# 写清提交信息/);
  const markdown = await start({ args: ['--type', 'blog'] }).done;
  assertSuccess(markdown);
  assert.match(markdown.stdout, /^---\n/);
  assert.match(markdown.stdout, /## 4\. 引用/);
  assert.ok(markdown.stdout.includes(QUOTE));
  assert.doesNotMatch(markdown.stdout, /\[deepread\]/);
  assert.deepEqual(requests.map(request => request.phase), ['classify', 'map', 'reduce', 'verify', 'map', 'reduce', 'verify']);
  assert.deepEqual(requests.map(request => request.model), [
    ...Array(4).fill('deepseek-v4-pro'), ...Array(3).fill(MODEL)
  ]);
  assert.deepEqual(fs.readdirSync(outputDir), []);
});

test('provider selection is explicit and missing credentials reach no transport', TEST_OPTIONS, async t => {
  const { start, requests, outputDir } = await fixture(t);
  const denied = await start({ provider: false }).done;
  assert.equal(denied.code, 2);
  assert.match(denied.stderr, /--provider deepseek/);
  assert.equal(denied.stdout, '');
  const missing = await start({ key: false }).done;
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /auth_failed/);
  assert.equal(missing.stdout, '');
  assert.deepEqual(requests, []);
  assert.deepEqual(fs.readdirSync(outputDir), []);
});

test('a JSON file becomes visible atomically, with the same bytes that were staged', TEST_OPTIONS, async t => {
  const { start, outputDir } = await fixture(t);
  const destination = path.join(outputDir, 'note.json');
  const cli = start({ args: ['--format=json', '--output', destination], pause: true });
  const staged = await cli.nextMessage();
  assert.equal(staged.kind, 'staged');
  assert.equal(path.dirname(staged.file), fs.realpathSync.native(outputDir));
  assert.equal(fs.existsSync(destination), false);
  const expected = fs.readFileSync(staged.file);
  assertJsonNote(expected.toString('utf8'));

  cli.publish();
  const result = await cli.done;
  assertSuccess(result);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Saved .*note\.json/);
  assert.deepEqual(fs.readFileSync(destination), expected);
  assert.deepEqual(fs.readdirSync(outputDir), ['note.json']);
});

test('an existing destination is reported before sending the source and its bytes are preserved', TEST_OPTIONS, async t => {
  const { start, requests, outputDir } = await fixture(t);
  const destination = path.join(outputDir, 'note.md');
  const old = Buffer.from([0xff, 0x00, 0x1a]);
  fs.writeFileSync(destination, old);
  const result = await start({ args: ['-o', path.join('output files', 'note.md')] }).done;
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /already exists/);
  assert.deepEqual(requests, []);
  assert.deepEqual(fs.readFileSync(destination), old);
  assert.deepEqual(fs.readdirSync(outputDir), ['note.md']);
});

test('a competing destination created after staging also preserves its bytes', TEST_OPTIONS, async t => {
  const { start, outputDir } = await fixture(t);
  const destination = path.join(outputDir, 'note.md');
  const cli = start({ args: ['-o', destination], pause: true });
  assert.equal((await cli.nextMessage()).kind, 'staged');
  fs.writeFileSync(destination, 'concurrent writer\n', { flag: 'wx' });
  cli.publish();
  const result = await cli.done;
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /already exists/);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'concurrent writer\n');
  assert.deepEqual(fs.readdirSync(outputDir), ['note.md']);
});

test('--overwrite leaves the previous file visible until a complete Markdown note replaces it', TEST_OPTIONS, async t => {
  const { start, outputDir } = await fixture(t);
  const destination = path.join(outputDir, 'note.md');
  fs.writeFileSync(destination, 'old note\n');
  const cli = start({ args: ['-o', destination, '--overwrite'], pause: true });
  const staged = await cli.nextMessage();
  assert.equal(staged.kind, 'staged');
  assert.equal(fs.readFileSync(destination, 'utf8'), 'old note\n');
  const expected = fs.readFileSync(staged.file);
  assert.ok(expected.toString('utf8').includes(QUOTE));
  cli.publish();
  const result = await cli.done;
  assertSuccess(result);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Saved .*note\.md/);
  assert.deepEqual(fs.readFileSync(destination), expected);
  assert.deepEqual(fs.readdirSync(outputDir), ['note.md']);
});

test('SIGINT during a real loopback request stops Core and leaves no destination', TEST_OPTIONS, async t => {
  const { start, requests, outputDir } = await fixture(t, { stallMap: true });
  const cli = start({ args: ['--type', 'blog', '-o', path.join(outputDir, 'note.md')] });
  const active = await cli.waitingForMap();
  const interrupted = cli.nextMessage();
  cli.interrupt();
  assert.equal((await interrupted).kind, 'interrupted');
  const result = await cli.done;
  assert.equal(result.code, 130, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Cancelled/);
  assert.doesNotMatch(result.stderr, /Saved/);
  assert.equal(await active.closed, true);
  assert.deepEqual(requests.map(request => request.phase), ['map']);
  assert.deepEqual(fs.readdirSync(outputDir), []);
});

test('SIGINT after staging removes temporary files and preserves any preexisting output', TEST_OPTIONS, async t => {
  const { start, outputDir } = await fixture(t);
  const destination = path.join(outputDir, 'note.md');
  for (const overwrite of [false, true]) {
    if (overwrite) fs.writeFileSync(destination, 'previous note\n');
    const args = ['-o', destination, ...(overwrite ? ['--overwrite'] : [])];
    const cli = start({ args, pause: true });
    const staged = await cli.nextMessage();
    assert.equal(staged.kind, 'staged');
    const interrupted = cli.nextMessage();
    cli.interrupt();
    assert.equal((await interrupted).kind, 'interrupted');
    cli.publish();
    const result = await cli.done;
    assert.equal(result.code, 130, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Cancelled/);
    assert.doesNotMatch(result.stderr, /Saved/);
    assert.deepEqual(fs.readdirSync(outputDir), overwrite ? ['note.md'] : []);
    if (overwrite) assert.equal(fs.readFileSync(destination, 'utf8'), 'previous note\n');
  }
});
