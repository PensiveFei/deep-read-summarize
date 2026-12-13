'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const acorn = require('acorn');

const { makeControl, makeReplayHost, makeReplayProvider, MODEL_REF } = require('./fixtures/f03/replay.cjs');

const ROOT = path.join(__dirname, '..');
const CORE = path.join(ROOT, 'lib/core');
const HOSTS = path.join(ROOT, 'lib/hosts');
const PROVIDERS = path.join(ROOT, 'lib/providers');
const COMPOSITION = path.join(ROOT, 'lib/composition');
const LAB = path.join(ROOT, 'benchmarks/evaluation');
const TESTS = path.join(ROOT, 'tests');

function inside(directory, file) {
  const rel = path.relative(directory, file);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function modules(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(item => {
    const entry = path.join(directory, item.name);
    if (item.isDirectory()) return modules(entry);
    return /\.(?:cjs|mjs|js)$/.test(item.name) ? [entry] : [];
  });
}

function imports(text, label, requireStatic) {
  const root = acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
  const specifiers = [];
  function walk(node) {
    if (!node || typeof node.type !== 'string') return;
    const { type, callee } = node;
    const commonJs = type === 'CallExpression' && (callee.type === 'Identifier' && callee.name === 'require' ||
      callee.type === 'MemberExpression' && callee.object.name === 'module' &&
      (callee.property.name === 'require' || callee.property.value === 'require'));
    const source = commonJs ? node.arguments[0]
      : ['ImportExpression', 'ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(type) ? node.source : null;
    if (source?.type === 'Literal' && typeof source.value === 'string') specifiers.push(source.value);
    else if (requireStatic && (commonJs || type === 'ImportExpression')) {
      assert.fail(label + ' has an import that cannot be checked statically');
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(root);
  return specifiers;
}

function edges(file, strict) {
  const resolve = createRequire(file).resolve;
  return imports(fs.readFileSync(file, 'utf8'), path.relative(ROOT, file), strict).map(specifier => resolve(specifier));
}

function visitGraph(entries, check, requireStatic) {
  const seen = new Set();
  function visit(file) {
    if (seen.has(file)) return;
    seen.add(file);
    for (const dependency of edges(file, requireStatic)) {
      check(file, dependency);
      if (path.isAbsolute(dependency) && inside(ROOT, dependency) && !inside(path.join(ROOT, 'node_modules'), dependency) &&
          /\.(?:js|mjs|cjs)$/.test(dependency)) visit(dependency);
    }
  }
  entries.forEach(visit);
}

test('the import check sees both module syntaxes and rejects computed dependencies in the two axes', () => {
  assert.deepEqual(imports("import './a.js'; export * from './b.js'; require('./c.js');", 'sample', true),
    ['./a.js', './b.js', './c.js']);
  assert.throws(() => imports('require(selected)', 'sample', true), /cannot be checked statically/);
  assert.throws(() => imports('import(selected)', 'sample', true), /cannot be checked statically/);
});

test('Core imports only Core, and Host Adapters and Providers cannot reach each other through an intermediate module', () => {
  visitGraph(modules(CORE), (file, dependency) => {
    assert.ok(path.isAbsolute(dependency) && inside(CORE, dependency), path.relative(ROOT, file) + ' reaches ' + dependency);
  }, true);
  for (const [root, other] of [[HOSTS, PROVIDERS], [PROVIDERS, HOSTS]]) {
    visitGraph(modules(root), (file, dependency) => {
      if (!path.isAbsolute(dependency)) return;
      assert.ok(!inside(other, dependency) && !inside(COMPOSITION, dependency),
        path.relative(ROOT, file) + ' crosses to ' + path.relative(ROOT, dependency));
    }, true);
  }
});

test('product entry points can load without Evaluation Lab or test imports', () => {
  visitGraph([path.join(ROOT, 'index.js'), path.join(ROOT, 'scripts/deepread.js')], (file, dependency) => {
    if (!path.isAbsolute(dependency)) return;
    assert.ok(!inside(LAB, dependency) && !inside(TESTS, dependency), path.relative(ROOT, file) + ' imports test code');
  }, false);
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts/deepread.js'), '--provider', 'fixture-replay', 'source.md'],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Pass --provider deepseek/);
  assert.equal(result.stdout, '');
});

test('a standalone copy of Core runs entirely with memory ports and the shared replay Provider', async t => {
  const tmp = fs.realpathSync.native(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(tmp, 'deepread-core-isolated-'));
  t.after(() => {
    const resolved = fs.realpathSync.native(directory);
    assert.equal(path.dirname(resolved), tmp);
    assert.match(path.basename(resolved), /^deepread-core-isolated-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  for (const module of modules(CORE)) {
    const destination = path.join(directory, path.relative(CORE, module));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(module, destination);
  }
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Core used a network API'));
  const { read } = require(path.join(directory, 'read.js'));
  const { host } = makeReplayHost();
  const { control, events } = makeControl();
  const { request, ports } = await host.open({ modelRef: MODEL_REF }, control);
  const { provider } = makeReplayProvider();
  const result = await read(request, ports, provider, control);
  assert.equal(result.status, 'completed', result.error?.message);
  assert.equal(result.qualityPassed, true, result.issues.join('\n'));
  assert.equal(result.citationVerification, 'verified');
  assert.deepEqual(await host.deliver(result, { mode: 'return' }, control), { status: 'returned' });
  assert.deepEqual([...new Set(events.map(event => event.phase))], ['acquire', 'classify', 'plan', 'map', 'reduce', 'verify']);
  assert.equal(network.mock.callCount(), 0);
});
