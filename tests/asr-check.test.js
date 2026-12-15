// tests/asr-check.test.js — 装配检查自己的判据（不装 uv、不跑模型）
//
// 这些断言保护的是「判据本身」：静音没被拦住、缓存假命中、metrics 解析错位，
// 都会让这条检查变成装饰。真正的转写由 scripts/asr-check.js 在手动 workflow 里跑。
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const { parseMetrics, judge } = require('../scripts/asr-check');
const { writeSilenceWav } = require('../tests/fixtures/audio/silence');

test('parseMetrics takes the last metrics line and ignores everything else', () => {
  const stdout = [
    '[transcribe] 创建 venv（Python 3.12）：C:\\tmp\\venv',
    '[transcribe] metrics {"cacheHit":false,"device":"cpu","duration":9.5}',
    'TRANSCRIBED 42 bytes to out.txt',
    'DONE',
    '[transcribe] metrics {"cacheHit":true,"device":"cpu","duration":9.5}'
  ].join('\n');
  const metrics = parseMetrics(stdout);
  assert.equal(metrics.cacheHit, true);
  assert.equal(metrics.duration, 9.5);
});

test('parseMetrics returns null instead of throwing on malformed input', () => {
  assert.equal(parseMetrics(''), null);
  assert.equal(parseMetrics('[transcribe] metrics {not json}'), null);
});

test('judge passes a healthy run', () => {
  const report = judge([
    { name: 'a', status: 0, stdout: '[transcribe] metrics {"cacheHit":false}', outBytes: 120, expectCacheHit: false },
    { name: 'b', status: 0, stdout: '[transcribe] metrics {"cacheHit":true}', outBytes: 120, expectCacheHit: true },
    { name: 'c', status: 3, stdout: '转写结果为空（0 字节）：音频可能是纯静音', outBytes: 0, expectFail: true }
  ]);
  assert.equal(report.ok, true, report.failures.join('; '));
});

test('judge fails when the silent input is accepted', () => {
  const report = judge([
    { name: '静音', status: 0, stdout: '[transcribe] metrics {"cacheHit":false}', outBytes: 0, expectFail: true }
  ]);
  assert.equal(report.ok, false);
  assert.ok(report.failures.some((f) => f.includes('不该成功')), report.failures.join('; '));
});

test('judge fails when a failed run still leaves an output file', () => {
  const report = judge([
    { name: '静音', status: 3, stdout: '转写结果为空（0 字节）', outBytes: 12, expectFail: true }
  ]);
  assert.equal(report.ok, false);
  assert.ok(report.failures.some((f) => f.includes('不该留下输出文件')), report.failures.join('; '));
});

test('judge fails when the second run does not reuse the cache', () => {
  const report = judge([
    { name: 'b', status: 0, stdout: '[transcribe] metrics {"cacheHit":false}', outBytes: 120, expectCacheHit: true }
  ]);
  assert.equal(report.ok, false);
  assert.ok(report.failures.some((f) => f.includes('期望命中缓存')), report.failures.join('; '));
});

test('judge fails when metrics are missing or the transcript is empty', () => {
  const report = judge([
    { name: 'a', status: 0, stdout: 'no metrics here', outBytes: 0, expectCacheHit: false }
  ]);
  assert.equal(report.ok, false);
  assert.ok(report.failures.some((f) => f.includes('输出文件为空')), report.failures.join('; '));
  assert.ok(report.failures.some((f) => f.includes('metrics')), report.failures.join('; '));
});

test('judge rejects a cached transcript whose bytes differ', () => {
  const report = judge([
    { name: '缓存命中', status: 0, stdout: '[transcribe] metrics {"cacheHit":true}', outBytes: 5,
      expectCacheHit: true, identical: false }
  ]);
  assert.equal(report.ok, false);
  assert.deepStrictEqual(report.failures, ['缓存命中：两次输出内容不一致']);
});

test('the ASR check exits 1 for equal-length transcripts with different bytes', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-asr-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const speech = path.join(dir, 'speech.wav');
  const preload = path.join(dir, 'mock-transcribe.cjs');
  const script = path.join(__dirname, '../scripts/asr-check.js');
  fs.writeFileSync(speech, '');
  fs.writeFileSync(preload, `
    const fs = require('node:fs');
    const path = require('node:path');
    require('node:child_process').spawnSync = (command, args) => {
      if (command === 'ffmpeg') return { status: 1 };
      const audio = args[args.indexOf('--audio') + 1];
      if (path.basename(audio) === 'silence-10s.wav') return { status: 3, stderr: '转写结果为空（0 字节）' };
      const cacheHit = !args.includes('--refresh-cache');
      const bytes = cacheHit ? process.env.DRS_TEST_ASR_CACHED_BYTES : process.env.DRS_TEST_ASR_FRESH_BYTES;
      fs.writeFileSync(args[args.indexOf('--out') + 1], Buffer.from(bytes, 'hex'));
      return { status: 0, stdout: '[transcribe] metrics ' + JSON.stringify({ cacheHit }) };
    };
  `);

  function run(fresh, cached) {
    const result = spawnSync(process.execPath, ['--require', preload, script, '--speech', speech], {
      encoding: 'utf8',
      env: { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir,
        DRS_TEST_ASR_FRESH_BYTES: fresh.toString('hex'), DRS_TEST_ASR_CACHED_BYTES: cached.toString('hex') }
    });
    assert.ifError(result.error);
    return result;
  }

  const fresh = Buffer.from('alpha');
  const success = run(fresh, fresh);
  assert.equal(success.status, 0, success.stdout + success.stderr);
  assert.match(success.stdout, /ASR OK/);

  for (const [original, cached] of [
    [fresh, Buffer.from('omega')],
    [Buffer.from([0x61, 0x80]), Buffer.from([0x61, 0x81])]
  ]) {
    assert.equal(original.length, cached.length);
    assert.notDeepStrictEqual(original, cached);
    const failure = run(original, cached);
    assert.equal(failure.status, 1, failure.stdout + failure.stderr);
    assert.match(failure.stderr, /缓存命中：两次输出内容不一致/);
    assert.doesNotMatch(failure.stdout, /ASR OK/);
  }
});

test('the silence fixture writes a valid 10-second PCM header', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drs-wav-'));
  try {
    const file = path.join(dir, 's.wav');
    const info = writeSilenceWav(file, 10);
    assert.equal(info.seconds, 10);
    assert.equal(info.bytes, 44 + 16000 * 2 * 10);
    const head = fs.readFileSync(file).subarray(0, 12).toString('latin1');
    assert.equal(head.slice(0, 4), 'RIFF');
    assert.equal(head.slice(8, 12), 'WAVE');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
