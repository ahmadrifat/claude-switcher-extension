const test = require('node:test');
const assert = require('node:assert');
const { buildAccounts, findAccount, findById, keyOf } = require('../out/accounts');

const now = Date.parse('2026-12-17T02:00:00Z');
const st = (id, extra = {}) => ({ version: 1, id, label: `E-${id}`, createdAt: 1, updatedAt: 1, configDir: null, source: 'extension', dir: `C:\\store\\accounts\\${id}`, resolvedConfigDir: `C:\\store\\accounts\\${id}\\claude-config`, owned: true, ...extra });
const status = (loggedIn, exp, extra = {}) => ({ checkedAt: now, loggedIn, loginExpiresAt: exp, plan: 'Pro', email: 'a@x', ...extra });

test('own and linked accounts, with login state, plan and email from the last check', () => {
  const linked = st('bbbb2222', { owned: false, configDir: 'D:\\elsewhere\\cfg', resolvedConfigDir: 'D:\\elsewhere\\cfg' });
  const statuses = new Map([[keyOf('C:\\store\\accounts\\aaaa1111\\claude-config', 'win32'), status(true, now + 30 * 24 * 3600000)]]);
  const list = buildAccounts([st('aaaa1111'), linked], statuses, now, 'win32');
  assert.deepStrictEqual(list.map(a => [a.label, a.kind, a.login]), [['E-aaaa1111', 'own', 'ok'], ['E-bbbb2222', 'linked', 'unknown']]);
  assert.strictEqual(list[0].plan, 'Pro');
  assert.strictEqual(list[0].email, 'a@x');
  assert.strictEqual(list[0].markerId, 'aaaa1111');
});

test('two entries for one folder are shown once; signed-out state', () => {
  const dup = st('cccc3333', { owned: false, configDir: 'C:\\STORE\\accounts\\aaaa1111\\claude-config', resolvedConfigDir: 'C:\\STORE\\accounts\\aaaa1111\\claude-config' });
  const statuses = new Map([[keyOf('C:\\store\\accounts\\aaaa1111\\claude-config', 'win32'), status(false, null)]]);
  const list = buildAccounts([st('aaaa1111'), dup], statuses, now, 'win32');
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].login, 'signedOut');
});

test('finding the current account and accounts by id', () => {
  const list = buildAccounts([st('aaaa1111')], new Map(), now, 'win32');
  assert.strictEqual(findAccount(list, 'c:\\STORE\\accounts\\aaaa1111\\claude-config\\', 'win32').label, 'E-aaaa1111');
  assert.strictEqual(findAccount(list, 'C:\\Users\\me\\.claude-switcher\\accounts\\x\\claude-config', 'win32'), null);
  assert.strictEqual(findAccount(list, undefined, 'win32'), null);
  assert.strictEqual(findById(list, 'AAAA1111').kind, 'own');
  assert.strictEqual(findById(list, 'nope'), null);
});
