const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveStoreDir, expandPath, readPointer, writePointer, defaultStoreDir, samePath } = require('../out/storedir');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cse-home-'));

test('env var, then setting, then default', () => {
  const home = tmp();
  assert.deepStrictEqual(resolveStoreDir({ env: {}, home }), { dir: defaultStoreDir(home), source: 'default' });
  assert.deepStrictEqual(resolveStoreDir({ setting: path.join(home, 's'), env: {}, home }), { dir: path.join(home, 's'), source: 'setting' });
  assert.deepStrictEqual(resolveStoreDir({ setting: path.join(home, 's'), env: { CLAUDE_SWITCHER_EXT_HOME: path.join(home, 'e') }, home }), { dir: path.join(home, 'e'), source: 'env' });
  assert.strictEqual(resolveStoreDir({ setting: '   ', env: {}, home }).source, 'default');
});

test('expands ~, %VAR%, $VAR and ${VAR}', () => {
  const home = tmp();
  assert.strictEqual(expandPath('~/x', {}, home), path.join(home, 'x'));
  assert.strictEqual(expandPath('~', {}, home), home);
  assert.strictEqual(expandPath('%BASE%/x', { BASE: home }, home), path.join(home, 'x'));
  assert.strictEqual(expandPath('$BASE/x', { BASE: home }, home), path.join(home, 'x'));
  assert.strictEqual(expandPath('${BASE}/x', { BASE: home }, home), path.join(home, 'x'));
  assert.strictEqual(expandPath('', {}, home), '');
});

test('pointer file round trip, broken file reads as none', () => {
  const home = tmp();
  assert.strictEqual(readPointer(home), null);
  writePointer(path.join(home, 'store'), home);
  assert.strictEqual(readPointer(home), path.join(home, 'store'));
  fs.writeFileSync(path.join(home, '.claude-switcher-ext.json'), '{bad');
  assert.strictEqual(readPointer(home), null);
  assert.ok(samePath(path.join(home, 'a') + path.sep, path.join(home, 'a')));
});
