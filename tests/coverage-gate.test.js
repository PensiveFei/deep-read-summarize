// tests/coverage-gate.test.js — 门槛自己的测试
//
// 门槛写错的后果比没有门槛更糟：要么永远绿（没人再信它），要么因为一次正常重构
// 就红（下一个人直接把它从 CI 里删掉）。所以解析与判定都做成纯函数，在这里逐条验。
const assert = require('node:assert');
const path = require('node:path');
const { test } = require('node:test');

const { parseLcov, evaluate, requiredRuntimeFiles, LIMITS, MIN_FILE_LINES } = require('../scripts/coverage');

const HEALTHY = { lines: 80, branches: 70, functions: 80, fileLines: 40 };

test('parseLcov reads totals and normalises Windows path separators', () => {
  const text = [
    'SF:lib\\cache.js',
    'FN:1,read',
    'FNDA:2,read',
    'FNF:2',
    'FNH:1',
    'BRDA:3,0,0,1',
    'BRDA:3,0,1,0',
    'BRF:4',
    'BRH:3',
    'DA:1,2',
    'DA:2,0',
    'LF:10',
    'LH:8',
    'end_of_record'
  ].join('\n');
  const records = parseLcov(text);
  assert.equal(records.length, 1);
  assert.equal(records[0].file, 'lib/cache.js');
  assert.deepStrictEqual(
    [records[0].lf, records[0].lh, records[0].brf, records[0].brh, records[0].fnf, records[0].fnh],
    [10, 8, 4, 3, 2, 1]
  );
});

test('parseLcov counts DA lines when LF/LH are missing', () => {
  const text = [
    'SF:index.js',
    'DA:1,5',
    'DA:2,0',
    'DA:3,1',
    'end_of_record'
  ].join('\n');
  const records = parseLcov(text);
  assert.equal(records[0].lf, 3);
  assert.equal(records[0].lh, 2);
});

test('parseLcov keeps a final record that has no end_of_record', () => {
  const records = parseLcov('SF:workflow.js\nLF:4\nLH:4');
  assert.equal(records.length, 1);
  assert.equal(records[0].file, 'workflow.js');
});

test('evaluate passes a healthy report', () => {
  const records = [{ file: 'lib/a.js', lf: 100, lh: 95, brf: 20, brh: 18, fnf: 10, fnh: 9 }];
  const report = evaluate(records, HEALTHY);
  assert.equal(report.ok, true, report.failures.join('; '));
  assert.equal(report.aggregate.lines, 95);
});

test('evaluate fails when aggregate line coverage is below the limit', () => {
  const records = [{ file: 'lib/a.js', lf: 100, lh: 50, brf: 0, brh: 0, fnf: 0, fnh: 0 }];
  const report = evaluate(records, HEALTHY);
  assert.equal(report.ok, false);
  assert.ok(report.failures.some((f) => f.indexOf('总行覆盖') === 0), report.failures.join('; '));
});

test('evaluate names the file that is below the per-file floor', () => {
  // 总量靠一个高覆盖文件撑住，坏文件藏在平均线后面——这正是只看总量会漏掉的形状。
  const records = [
    { file: 'lib/good.js', lf: 200, lh: 200, brf: 0, brh: 0, fnf: 0, fnh: 0 },
    { file: 'lib/untested.js', lf: 50, lh: 5, brf: 0, brh: 0, fnf: 0, fnh: 0 }
  ];
  const report = evaluate(records, HEALTHY);
  assert.equal(report.ok, false);
  assert.ok(report.failures.some((f) => f.indexOf('lib/untested.js') === 0), report.failures.join('; '));
  // 平均仍然很高，说明单文件下限不是总量门槛的重复。
  assert.ok(report.aggregate.lines > 80, String(report.aggregate.lines));
});

test('files below the per-file minimum are exempt from the per-file floor', () => {
  const tiny = MIN_FILE_LINES - 1;
  const records = [
    { file: 'lib/good.js', lf: 200, lh: 200, brf: 0, brh: 0, fnf: 0, fnh: 0 },
    { file: 'scripts/tiny.js', lf: tiny, lh: 0, brf: 0, brh: 0, fnf: 0, fnh: 0 }
  ];
  const report = evaluate(records, HEALTHY);
  assert.equal(report.failures.length, 0, report.failures.join('; '));
});

test('empty input is rejected by the caller, not silently passing', () => {
  assert.deepStrictEqual(parseLcov(''), []);
});

test('evaluate leaves maintainer-only scripts out of the denominator', () => {
  // 不随包发布的脚本（release / coverage / canary / e2e）只是 CLI 外壳，
  // 逻辑被抽成纯函数由单测覆盖、端到端由各自 workflow 跑；它们进分母只会
  // 让「发布代码的真实覆盖率」被稀释成一个谁也看不懂的数字。
  const records = [
    { file: 'index.js', lf: 100, lh: 100, brf: 0, brh: 0, fnf: 0, fnh: 0 },
    { file: 'scripts/e2e-dsh.js', lf: 100, lh: 0, brf: 0, brh: 0, fnf: 0, fnh: 0 }
  ];
  const report = evaluate(records, HEALTHY, { shipped: ['index.js'] });
  assert.equal(report.ok, true, report.failures.join('; '));
  assert.equal(report.aggregate.lines, 100);
  assert.equal(report.skipped, 1);
});

test('the release coverage floors are unchanged and the runtime inventory includes both hosts and providers', () => {
  assert.deepEqual(LIMITS, { lines: 86, branches: 83, functions: 88, fileLines: 40 });
  const files = requiredRuntimeFiles();
  for (const file of ['index.js', 'scripts/deepread.js', 'lib/core/read.js', 'lib/hosts/cli.js', 'lib/hosts/dsh/adapter.js',
    'lib/composition/cli.js', 'lib/composition/dsh.js', 'lib/providers/deepseek.js', 'lib/providers/managed.js']) {
    assert.ok(files.includes(file), file);
  }
});

test('perfect tests and development coverage cannot compensate for a production failure', () => {
  const records = [
    { file: 'lib/core/read.js', lf: 100, lh: 60, brf: 100, brh: 60, fnf: 100, fnh: 60 },
    { file: 'tests/example.test.js', lf: 1000, lh: 1000, brf: 1000, brh: 1000, fnf: 1000, fnh: 1000 },
    { file: 'benchmarks/evaluation/run.js', lf: 500, lh: 500, brf: 500, brh: 500, fnf: 500, fnh: 500 }
  ];
  const result = evaluate(records, HEALTHY, { shipped: ['lib/core/read.js'] });
  assert.equal(result.ok, false);
  assert.deepEqual(result.aggregate, { lines: 60, branches: 60, functions: 60 });
  assert.deepEqual(result.tests.aggregate, { lines: 100, branches: 100, functions: 100 });
  assert.equal(result.skipped, 1);
});

test('the gate fails when a required module lacks a production record, even with a healthy average', () => {
  const records = parseLcov('SF:index.js\nLF:100\nLH:100\nend_of_record\nSF:lib/core/map.js\nLF:0\nLH:0\nend_of_record');
  const report = evaluate(records, LIMITS, { shipped: ['index.js', 'lib/core/map.js', 'lib/core/read.js'],
    required: ['lib/core/map.js', 'lib/core/read.js', 'lib/providers/deepseek.js'] });
  assert.equal(report.aggregate.lines, 100);
  assert.equal(report.ok, false);
  assert.deepEqual(report.failures, [
    'LCOV 未记录运行时文件 lib/core/map.js',
    'LCOV 未记录运行时文件 lib/core/read.js',
    '候选包缺少运行时文件 lib/providers/deepseek.js'
  ]);
});

test('the gate recognizes absolute records under the repository and excludes external copies', () => {
  const parent = path.join(__dirname, 'sample-coverage-root');
  const required = ['lib/core/read.js'];
  const data = (file) => ({ file, lf: 50, lh: 50, brf: 0, brh: 0, fnf: 0, fnh: 0 });
  const records = [data(path.join(parent, required[0])), data(path.join(parent, '../copy', required[0]))];
  const seen = evaluate(records, LIMITS, { shipped: required, required, root: parent });
  assert.equal(seen.ok, true);
  assert.deepEqual(seen.files.map(file => file.file), required);
  assert.equal(seen.skipped, 1);
  const missing = evaluate(records.slice(1), LIMITS, { shipped: required, required, root: parent });
  assert.equal(missing.ok, false);
  assert.ok(missing.failures.includes('LCOV 未记录运行时文件 lib/core/read.js'));
});
