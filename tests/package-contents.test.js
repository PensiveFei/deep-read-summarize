'use strict';

const assert = require('node:assert/strict');
const { execSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { packInventory, requiredRuntimeFiles } = require('../scripts/coverage');

const ROOT = path.join(__dirname, '..');
const NAME = 'deep-read-summarize';
const LEGACY_EXPORTS = ['index.js', 'package.json', 'workflow.js', 'parsers/index.js', 'schemas/index.js', 'lib/cache.js'];
const PUBLISHED_QUALITY = ['benchmarks/quality/cases.json', 'benchmarks/quality/prepare.js', 'benchmarks/quality/score.js'];

function verifyInventory(pack) {
  assert.equal(pack.name, NAME);
  const files = new Set(pack.files.map(file => file.path));
  for (const file of [...requiredRuntimeFiles(), ...LEGACY_EXPORTS, ...PUBLISHED_QUALITY, 'cordis.patch.yml',
    'skills/deep-read-summarize/SKILL.md']) {
    assert.ok(files.has(file), 'missing from npm package: ' + file);
  }
  for (const file of files) {
    assert.doesNotMatch(file, /^(?:tests\/|benchmarks\/(?:evaluation|feasibility|paper-pair)\/|coverage\/)/);
    assert.doesNotMatch(file, /^scripts\/(?:release|coverage|model-canary|e2e-dsh|asr-check)\.js$/);
  }
}

function npm(command, cwd, env) {
  // All command text is constant. Paths travel via cwd, env and package.json.
  return execSync(command, { cwd, env, encoding: 'utf8', stdio: 'pipe', windowsHide: true, timeout: 30000 });
}

function archive(cwd, destination, env) {
  const [result] = JSON.parse(npm('npm pack --offline --ignore-scripts --json', cwd,
    { ...env, npm_config_pack_destination: destination }));
  assert.equal(path.basename(result.filename), result.filename);
  assert.ok(fs.statSync(path.join(destination, result.filename)).isFile());
  return result;
}

test('npm dry-run keeps both hosts, Providers, legacy exports and the published quality benchmark', () => {
  verifyInventory(packInventory());
  const pkg = require('../package.json');
  const lock = require('../package-lock.json');
  assert.deepEqual(pkg.bin, { deepread: 'scripts/deepread.js' });
  assert.deepEqual(lock.packages[''].bin, pkg.bin);
});

test('the candidate tarball installs offline and exposes a working Cordis plugin and deepread command', { timeout: 60000 }, t => {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'deepread-package-'));
  t.after(() => {
    const checked = fs.realpathSync.native(root);
    assert.equal(path.dirname(checked), parent);
    assert.match(path.basename(checked), /^deepread-package-/);
    fs.rmSync(checked, { recursive: true, force: true });
  });

  const archives = path.join(root, 'archives');
  const cwd = path.join(root, 'consumer with spaces');
  fs.mkdirSync(archives);
  fs.mkdirSync(cwd);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/(?:token|key|password|secret|credential|^NODE_OPTIONS$|^NODE_PATH$|^npm_config_)/i.test(key)));
  Object.assign(env, { npm_config_cache: path.join(root, 'empty-npm-cache'),
    npm_config_userconfig: path.join(root, 'user.npmrc'), npm_config_globalconfig: path.join(root, 'global.npmrc') });

  const candidate = archive(ROOT, archives, env);
  verifyInventory(candidate);
  // Older npm releases can run a directory's prepare hook during pack.
  // Bundle the already installed dependency from a scratch copy without hooks.
  const acornSource = path.join(root, 'acorn-source');
  fs.cpSync(path.dirname(require.resolve('acorn/package.json')), acornSource, { recursive: true });
  const acornManifest = path.join(acornSource, 'package.json');
  const acornPackage = JSON.parse(fs.readFileSync(acornManifest, 'utf8'));
  delete acornPackage.scripts;
  fs.writeFileSync(acornManifest, JSON.stringify(acornPackage));
  const acorn = archive(acornSource, archives, env);
  assert.equal(acorn.version, require('../package.json').dependencies.acorn);
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({
    name: 'deepread-offline-package-check',
    private: true,
    dependencies: { [NAME]: 'file:../archives/' + candidate.filename, acorn: 'file:../archives/' + acorn.filename },
    scripts: { 'check-help': 'deepread --help', 'check-read': 'deepread --provider deepseek source.md' }
  }));
  npm('npm install --offline --ignore-scripts --omit=peer --no-audit --no-fund --no-package-lock', cwd, env);

  const installed = spawnSync(process.execPath, ['-e', [
    "const assert = require('node:assert/strict');",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const plugin = require('deep-read-summarize');",
    "const pkg = require('deep-read-summarize/package.json');",
    "const root = path.dirname(require.resolve('deep-read-summarize/package.json'));",
    "assert.deepEqual(pkg.bin, {deepread:'scripts/deepread.js'});",
    "assert.equal(plugin.name, 'deep-read-summarize');",
    "assert.deepEqual(plugin.inject, ['skills']);",
    "assert.equal(plugin.workflow, require('deep-read-summarize/workflow'));",
    "assert.equal(plugin.parsers, require('deep-read-summarize/parsers'));",
    "assert.equal(plugin.schemas, require('deep-read-summarize/schemas'));",
    "assert.equal(typeof require('deep-read-summarize/lib/cache').fingerprint, 'function');",
    "assert.match(fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8'), /- id: deep-read-summarize/);",
    "let registered;",
    "const release = plugin.apply({skills: {register(skill) { registered = skill; return () => { registered = undefined; }; }}});",
    "assert.equal(registered.name, 'deep-read-summarize');",
    "assert.match(registered.content, /使用 workflow 工具执行/);",
    "release();",
    "assert.equal(registered, undefined);"
  ].join('\n')], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 12000 });
  assert.ifError(installed.error);
  assert.equal(installed.status, 0, installed.stderr);

  const help = npm('npm run --silent check-help', cwd, env);
  assert.match(help, /Usage:/);
  assert.match(help, /--provider/);
  assert.match(help, /--format/);
  fs.writeFileSync(path.join(cwd, 'source.md'), 'Public fixture for the installed CLI.\n');
  fs.writeFileSync(path.join(cwd, 'no-network.cjs'), "globalThis.fetch = () => { throw new Error('unexpected network call'); };\n");
  assert.throws(() => npm('npm run --silent check-read', cwd, {
    ...env, NODE_OPTIONS: '--require=./no-network.cjs'
  }), error => error.status === 1 && error.stdout === '' && /auth_failed/.test(error.stderr));
});
