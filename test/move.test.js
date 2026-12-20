const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../out/store');

const tmp = (p, base = os.tmpdir()) => { fs.mkdirSync(base, { recursive: true }); return fs.mkdtempSync(path.join(base, p)); };
const localBase = path.join(__dirname, '..', '.test-tmp'); // the project's own disk

function claudeHome() {
  const home = tmp('cse-claude-');
  fs.mkdirSync(path.join(home, 'todos'));
  fs.writeFileSync(path.join(home, 'todos', 'keep.json'), '{}');
  fs.writeFileSync(path.join(home, 'CLAUDE.md'), '# mine');
  return home;
}

function seed(store, home, label) {
  const a = S.createAccount(store, label);
  S.linkShared(a.resolvedConfigDir, home);
  fs.writeFileSync(path.join(a.resolvedConfigDir, '.credentials.json'), 'stand-in'); // moved, never read
  return a;
}

function checkMoved(from, to, home, a) {
  const dst = path.join(to, 'accounts', a.id, 'claude-config');
  assert.ok(fs.existsSync(path.join(dst, '.credentials.json')), 'login file moved with its folder');
  assert.ok(fs.lstatSync(path.join(dst, 'todos')).isSymbolicLink(), 'link still a link');
  assert.ok(fs.existsSync(path.join(dst, 'todos', 'keep.json')), 'link still reaches ~/.claude');
  assert.strictEqual(fs.readFileSync(path.join(dst, 'CLAUDE.md'), 'utf8'), '# mine');
  assert.ok(!fs.existsSync(path.join(from, 'accounts', a.id)), 'old copy gone');
  assert.ok(fs.existsSync(path.join(home, 'todos', 'keep.json')), 'nothing deleted through a link');
}

test('same disk: accounts are renamed into the new folder; moved.json points apps there', () => {
  const home = claudeHome();
  const from = tmp('cse-from-'), to = path.join(tmp('cse-to-'), 'store');
  const a = seed(from, home, 'A'), b = seed(from, home, 'B');
  const res = S.moveAccounts(from, to, home);
  assert.deepStrictEqual(res.moved.map(m => m.id).sort(), [a.id, b.id].sort());
  assert.deepStrictEqual(res.skipped, []);
  checkMoved(from, to, home, a);
  assert.deepStrictEqual(S.listAccounts(from), []);
  assert.deepStrictEqual(S.listAccounts(to).map(x => x.label), ['A', 'B']);
  const m = S.readMoved(from);
  assert.strictEqual(m.movedTo, path.resolve(to));
  assert.deepStrictEqual(m.ids.sort(), [a.id, b.id].sort());
});

test('another disk: copied without following links, old copy removed', { skip: path.parse(os.tmpdir()).root.toLowerCase() === path.parse(__dirname).root.toLowerCase() && 'temp folder is on the same disk' }, () => {
  const home = claudeHome();
  const from = tmp('cse-from-'), to = path.join(tmp('cse-to-', localBase), 'store');
  try {
    const a = seed(from, home, 'A');
    const res = S.moveAccounts(from, to, home);
    assert.deepStrictEqual(res.moved.map(m => m.id), [a.id]);
    assert.deepStrictEqual(res.leftovers, []);
    checkMoved(from, to, home, a);
  } finally { S.removeTree(localBase); }
});

test('linked entries move as entries; the folder they point to stays put', () => {
  const from = tmp('cse-from-'), to = tmp('cse-to-'), ext = tmp('cse-ext-');
  fs.mkdirSync(path.join(from, 'accounts', 'switcher-x'), { recursive: true });
  fs.writeFileSync(path.join(from, 'accounts', 'switcher-x', 'account.json'), JSON.stringify({ version: 1, id: 'switcher-x', label: 'S', configDir: ext, source: 'claude-switcher' }));
  const res = S.moveAccounts(from, to);
  assert.deepStrictEqual(res.moved.map(m => [m.id, m.resolvedConfigDir]), [['switcher-x', path.resolve(ext)]]);
  assert.ok(fs.existsSync(ext));
});

test('same id already in the new folder: left where it is; new folder inside the old one: refused', () => {
  const home = claudeHome();
  const from = tmp('cse-from-'), to = tmp('cse-to-');
  const a = seed(from, home, 'A');
  fs.mkdirSync(path.join(to, 'accounts', a.id), { recursive: true });
  const res = S.moveAccounts(from, to, home);
  assert.deepStrictEqual(res.moved, []);
  assert.match(res.skipped[0].reason, /same id/);
  assert.ok(fs.existsSync(path.join(from, 'accounts', a.id, 'claude-config', '.credentials.json')));
  const inside = S.moveAccounts(from, path.join(from, 'sub'), home);
  assert.match(inside.skipped[0].reason, /inside the old one/);
  assert.strictEqual(S.readMoved(from), null);
});

test('moving into a folder clears its own moved.json', () => {
  const home = claudeHome();
  const a = tmp('cse-a-'), b = tmp('cse-b-');
  seed(a, home, 'A');
  S.moveAccounts(a, b, home);
  assert.ok(S.readMoved(a));
  S.moveAccounts(b, a, home);
  assert.strictEqual(S.readMoved(a), null, 'a is in use again');
  assert.ok(S.readMoved(b));
  assert.strictEqual(S.listAccounts(a).length, 1);
});

test('remaps the account in use to its new place', () => {
  const from = path.resolve('/x/old'), to = path.resolve('/y/new');
  assert.strictEqual(S.remapConfigDir(path.join(from, 'accounts', 'ab12cd34', 'claude-config'), from, to), path.join(to, 'accounts', 'ab12cd34', 'claude-config'));
  assert.strictEqual(S.remapConfigDir(path.join(from, 'accounts', 'ab12cd34'), from, to), null);
  assert.strictEqual(S.remapConfigDir(path.resolve('/elsewhere/claude-config'), from, to), null);
});
