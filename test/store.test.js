const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../out/store');

const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('create, list (oldest first), rename, remove owned account', () => {
  const store = tmp('cse-store-');
  const a = S.createAccount(store, 'Account 1', 1000);
  const b = S.createAccount(store, 'Account 2', 2000);
  assert.match(a.id, /^[0-9a-f]{8}$/);
  assert.deepStrictEqual(S.listAccounts(store).map(x => x.id), [a.id, b.id]);
  const l = S.listAccounts(store)[0];
  assert.strictEqual(l.owned, true);
  assert.strictEqual(l.resolvedConfigDir, path.join(store, 'accounts', a.id, 'claude-config'));
  S.updateEntry(l, { label: 'Work' });
  assert.strictEqual(S.listAccounts(store)[0].label, 'Work');
  S.removeAccount(S.listAccounts(store)[0]);
  assert.deepStrictEqual(S.listAccounts(store).map(x => x.id), [b.id]);
  assert.ok(!fs.existsSync(path.join(store, 'accounts', a.id)));
});

test('linked and temporary entries; bad entries ignored', () => {
  const store = tmp('cse-store-');
  const ext = tmp('cse-ext-');
  const put = (id, e) => { fs.mkdirSync(path.join(store, 'accounts', id), { recursive: true }); fs.writeFileSync(path.join(store, 'accounts', id, 'account.json'), JSON.stringify({ version: 1, id, ...e })); };
  put('switcher-ab12', { label: 'From switcher', configDir: ext, source: 'claude-switcher', createdAt: 1 });
  put('gone', { label: 'Old', temporary: true, expiresAt: 5, createdAt: 2 });
  put('BAD-ID', { label: 'x' });
  put('mismatch', { id: 'other' });
  const list = S.listAccounts(store, 10);
  assert.deepStrictEqual(list.map(x => x.id), ['switcher-ab12']);
  assert.strictEqual(list[0].owned, false);
  assert.strictEqual(list[0].source, 'claude-switcher');
  assert.strictEqual(list[0].resolvedConfigDir, path.resolve(ext));
  fs.writeFileSync(path.join(ext, 'keep.txt'), 'x');
  S.removeAccount(list[0]); // linked: the folder it points to stays
  assert.ok(fs.existsSync(path.join(ext, 'keep.txt')));
  assert.deepStrictEqual(S.listAccounts(store, 10), []);
});

test('links shared folders, copies settings, and removal never follows links', () => {
  const home = tmp('cse-claude-');
  fs.mkdirSync(path.join(home, 'todos'));
  fs.writeFileSync(path.join(home, 'todos', 'keep.json'), '{}');
  fs.writeFileSync(path.join(home, 'CLAUDE.md'), '# mine');
  fs.writeFileSync(path.join(home, 'settings.json'), '{"a":1}');
  const store = tmp('cse-store-');
  const a = S.createAccount(store, 'A');
  const problems = S.linkShared(a.resolvedConfigDir, home);
  assert.deepStrictEqual(problems, []);
  assert.ok(fs.lstatSync(path.join(a.resolvedConfigDir, 'projects')).isSymbolicLink());
  assert.ok(fs.existsSync(path.join(a.resolvedConfigDir, 'todos', 'keep.json')));
  assert.strictEqual(fs.readFileSync(path.join(a.resolvedConfigDir, 'CLAUDE.md'), 'utf8'), '# mine');
  assert.strictEqual(fs.readFileSync(path.join(a.resolvedConfigDir, 'settings.json'), 'utf8'), '{"a":1}');
  assert.deepStrictEqual(S.linkShared(a.resolvedConfigDir, home), []); // again: no errors
  S.removeAccount(S.listAccounts(store)[0]);
  assert.ok(fs.existsSync(path.join(home, 'todos', 'keep.json')), 'link target untouched');
  assert.ok(fs.existsSync(path.join(home, 'CLAUDE.md')));
});

test('status file round trip', () => {
  const store = tmp('cse-store-');
  const a = S.createAccount(store, 'A');
  assert.strictEqual(S.readStatus(a), null);
  S.writeStatus(a, { checkedAt: 5, loggedIn: true, loginExpiresAt: 9, plan: 'Pro', email: null });
  assert.strictEqual(S.readStatus(a).loggedIn, true);
});
