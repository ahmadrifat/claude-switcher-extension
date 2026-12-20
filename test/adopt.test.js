const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../out/store');
const A = require('../out/accounts');
const { accountEnv } = require('../out/auth');

const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('normal sign-in entry: fixed id, no override, made once, listed as normal', () => {
  const store = tmp('cse-adopt-');
  const n = S.createNormal(store);
  assert.strictEqual(n.id, 'normal');
  assert.strictEqual(n.owned, false);
  S.createNormal(store, 'Other label'); // a second app adopting at the same time
  const list = S.listAccounts(store);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].normal, true);
  assert.strictEqual(list[0].label, 'Normal sign-in');
  assert.strictEqual(list[0].resolvedConfigDir, S.normalConfigDir());
  const accts = A.buildAccounts(list, new Map(), Date.now());
  assert.strictEqual(accts[0].kind, 'normal');
  assert.strictEqual(accts[0].key, A.NORMAL_KEY);
  assert.strictEqual(A.findAccount(accts, undefined).kind, 'normal', 'no override = the normal entry');
  assert.strictEqual(A.findAccount(accts, path.join(os.homedir(), '.claude')), null, 'an override of ~/.claude is a folder, not the normal entry');
});

test('a folder called "normal" without the flag is ignored', () => {
  const store = tmp('cse-adopt-');
  S.writeJsonAtomic(path.join(store, 'accounts', 'normal', 'account.json'), { version: 1, id: 'normal', label: 'x', configDir: null });
  assert.deepStrictEqual(S.listAccounts(store), []);
});

test('normalConfigDir follows the app\'s own CLAUDE_CONFIG_DIR', () => {
  const home = path.resolve('/h');
  assert.strictEqual(S.normalConfigDir({}, home), path.join(home, '.claude'));
  assert.strictEqual(S.normalConfigDir({ CLAUDE_CONFIG_DIR: path.resolve('/x/cfg') }, home), path.resolve('/x/cfg'));
  assert.strictEqual(S.normalConfigDir({ CLAUDE_CONFIG_DIR: 'relative' }, home), path.join(home, '.claude'));
});

test('linked entry for the folder Claude Code already uses: by reference; removing it leaves the folder', () => {
  const store = tmp('cse-adopt-'), cfg = tmp('cse-cfg-');
  fs.writeFileSync(path.join(cfg, '.credentials.json'), 'stand-in');
  const l = S.createLinked(store, 'Account 1', cfg);
  const listed = S.listAccounts(store);
  assert.deepStrictEqual(listed.map(x => [x.id, x.owned, x.resolvedConfigDir]), [[l.id, false, path.resolve(cfg)]]);
  S.removeAccount(listed[0]);
  assert.deepStrictEqual(S.listAccounts(store), []);
  assert.ok(fs.existsSync(path.join(cfg, '.credentials.json')));
});

test('normal and linked entries move with the store', () => {
  const from = tmp('cse-from-'), to = tmp('cse-to-'), cfg = tmp('cse-cfg-');
  S.createNormal(from); S.createLinked(from, 'L', cfg);
  const res = S.moveAccounts(from, to);
  assert.strictEqual(res.moved.length, 2);
  assert.ok(S.listAccounts(to).some(a => a.normal));
});

test('status check for the normal sign-in keeps the app\'s own CLAUDE_CONFIG_DIR and strips gateways', () => {
  const base = { CLAUDE_CONFIG_DIR: '/mine', ANTHROPIC_AUTH_TOKEN: 't', PATH: 'p' };
  assert.deepStrictEqual(accountEnv(null, base), { CLAUDE_CONFIG_DIR: '/mine', PATH: 'p' });
  assert.deepStrictEqual(accountEnv(null, { PATH: 'p' }), { PATH: 'p' });
  assert.strictEqual(accountEnv('/acct', base).CLAUDE_CONFIG_DIR, '/acct');
});
