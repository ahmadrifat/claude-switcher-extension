const test = require('node:test');
const assert = require('node:assert');
const { hostLabel, stateKey } = require('../out/host.js');
const pkg = require('../package.json');

test('host label: none locally, the distro in WSL', () => {
  assert.strictEqual(hostLabel(undefined, { WSL_DISTRO_NAME: 'Ubuntu' }, 'pc'), null);
  assert.strictEqual(hostLabel('wsl', { WSL_DISTRO_NAME: 'Ubuntu' }, 'pc'), 'WSL: Ubuntu');
  assert.strictEqual(hostLabel('wsl', {}, 'pc'), 'WSL');
  assert.strictEqual(hostLabel('ssh-remote', {}, 'box'), 'SSH: box');
  assert.strictEqual(hostLabel('dev-container', {}, 'abc'), 'Container');
});

test('state keys: unchanged locally, separate for each remote machine', () => {
  assert.strictEqual(stateKey('adopted.v1', undefined, {}, 'pc', '/h'), 'adopted.v1');
  const a = stateKey('adopted.v1', 'wsl', { WSL_DISTRO_NAME: 'Ubuntu' }, 'pc', '/home/a');
  const b = stateKey('adopted.v1', 'wsl', { WSL_DISTRO_NAME: 'Debian' }, 'pc', '/home/a');
  const c = stateKey('adopted.v1', 'ssh-remote', {}, 'box', '/home/a');
  assert.strictEqual(new Set(['adopted.v1', a, b, c]).size, 4);
});

test('the extension runs next to Claude Code in remote windows', () => {
  assert.deepStrictEqual(pkg.extensionKind, ['workspace', 'ui']);
});
