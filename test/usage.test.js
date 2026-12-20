const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const U = require('../out/usage');

const now = Date.parse('2026-12-20T10:00:00Z');
const dirWith = cred => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cse-u-')); if (cred) fs.writeFileSync(path.join(d, '.credentials.json'), JSON.stringify(cred)); return d; };
const answer = { five_hour: { utilization: 33.0, resets_at: '2026-12-20T12:20:00Z' }, seven_day: { utilization: 37.4, resets_at: '2026-12-23T05:00:00Z' } };

test('parses the usage answer', () => {
  const u = U.parseUsage(answer, now);
  assert.deepStrictEqual(u, { checkedAt: now, fiveHour: 33, fiveHourResetsAt: Date.parse('2026-12-20T12:20:00Z'), sevenDay: 37.4, sevenDayResetsAt: Date.parse('2026-12-23T05:00:00Z') });
  assert.deepStrictEqual(U.parseUsage({}, now).fiveHour, null);
});

test('one request to api.anthropic.com with the token; the token is not in the result', async () => {
  const d = dirWith({ claudeAiOauth: { accessToken: 'tok-123', expiresAt: now + 3600000 } });
  const calls = [];
  const fake = async (url, init) => { calls.push([url, init.headers.Authorization]); return { status: 200, ok: true, json: async () => answer }; };
  const u = await U.fetchUsage(d, '/unused', false, { fetch: fake, now: () => now, platform: 'win32' });
  assert.deepStrictEqual(calls, [['https://api.anthropic.com/api/oauth/usage', 'Bearer tok-123']]);
  assert.strictEqual(u.fiveHour, 33);
  assert.ok(!JSON.stringify(u).includes('tok-123'));
});

test('expired token: no request, never renewed; no login: no request; refused: reported', async () => {
  let n = 0; const fake = async () => { n++; return { status: 401, ok: false, json: async () => ({}) }; };
  const exp = dirWith({ claudeAiOauth: { accessToken: 't', expiresAt: now - 1 } });
  assert.strictEqual((await U.fetchUsage(exp, '/x', false, { fetch: fake, now: () => now, platform: 'linux' })).error, 'expired');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(exp, '.credentials.json'), 'utf8')).claudeAiOauth.expiresAt, now - 1, 'login file untouched');
  assert.strictEqual((await U.fetchUsage(dirWith(null), '/x', false, { fetch: fake, now: () => now, platform: 'linux' })).error, 'signed out');
  assert.strictEqual(n, 0);
  const ok = dirWith({ claudeAiOauth: { accessToken: 't', expiresAt: now + 3600000 } });
  assert.strictEqual((await U.fetchUsage(ok, '/x', false, { fetch: fake, now: () => now, platform: 'linux' })).error, 'refused');
});

test('normal sign-in reads from the normal folder', async () => {
  const d = dirWith({ claudeAiOauth: { accessToken: 'n', expiresAt: null } });
  const fake = async (_u, init) => ({ status: 200, ok: true, json: async () => (init.headers.Authorization === 'Bearer n' ? answer : {}) });
  assert.strictEqual((await U.fetchUsage(null, d, false, { fetch: fake, now: () => now, platform: 'win32' })).sevenDay, 37.4);
});

test('macOS keychain item name', () => {
  assert.strictEqual(U.keychainService(null), 'Claude Code-credentials');
  assert.match(U.keychainService('/Users/me/acct'), /^Claude Code-credentials-[0-9a-f]{8}$/);
});

test('a passed reset counts as 0%; best = lowest of the higher limit, with room and fresh numbers', () => {
  const u = (f, s, extra = {}) => ({ checkedAt: now, fiveHour: f, fiveHourResetsAt: now + 3600000, sevenDay: s, sevenDayResetsAt: now + 86400000, ...extra });
  assert.strictEqual(U.effective(u(90, 10, { fiveHourResetsAt: now - 1 }), now).fiveHour, 0);
  const list = [
    { key: 'a', login: 'ok', usage: u(20, 70) },
    { key: 'b', login: 'ok', usage: u(40, 30) },
    { key: 'c', login: 'signedOut', usage: u(0, 0) },
    { key: 'd', login: 'ok', usage: u(100, 5) },
    { key: 'e', login: 'ok', usage: u(1, 1, { checkedAt: now - 3600000 }) },
    { key: 'f', login: 'ok', usage: null },
  ];
  assert.strictEqual(U.pickBest(list, now).key, 'b');
  assert.strictEqual(U.pickBest([list[2], list[3], list[5]], now), null);
});
