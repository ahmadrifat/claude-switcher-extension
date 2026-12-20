const test = require('node:test');
const assert = require('node:assert');
const { parseStatus, loginState, accountEnv, EXPIRING_MS } = require('../out/auth');

const now = Date.parse('2026-12-17T00:00:00Z');

test('parses claude auth status --json', () => {
  const s = parseStatus(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', loginExpiresAt: '2027-01-07T18:38:34.643Z', subscriptionType: 'pro', email: 'a@x' }), now);
  assert.deepStrictEqual(s, { checkedAt: now, loggedIn: true, loginExpiresAt: Date.parse('2027-01-07T18:38:34.643Z'), plan: 'Pro', email: 'a@x' });
  const none = parseStatus('noise before\n{"loggedIn": false, "loginExpiresAt": null}', now);
  assert.strictEqual(none.loggedIn, false);
  assert.strictEqual(none.loginExpiresAt, null);
  assert.throws(() => parseStatus('not json', now));
});

test('login states', () => {
  const s = (loggedIn, exp, extra = {}) => ({ checkedAt: now, loggedIn, loginExpiresAt: exp, plan: null, email: null, ...extra });
  assert.strictEqual(loginState(null, now), 'unknown');
  assert.strictEqual(loginState(s(null, null), now), 'unknown');
  assert.strictEqual(loginState(s(true, null, { error: 'x' }), now), 'unknown');
  assert.strictEqual(loginState(s(false, null), now), 'signedOut');
  assert.strictEqual(loginState(s(true, now - 1), now), 'signedOut');
  assert.strictEqual(loginState(s(true, now + EXPIRING_MS - 1), now), 'expiring');
  assert.strictEqual(loginState(s(true, now + 10 * EXPIRING_MS), now), 'ok');
  assert.strictEqual(loginState(s(true, null), now), 'ok');
});

test('account env: our folder set, gateway variables removed', () => {
  const env = accountEnv('C:\\store\\a\\claude-config', { PATH: 'p', anthropic_auth_token: 't', ANTHROPIC_BASE_URL: 'u', CLAUDE_CONFIG_DIR: 'old', ANTHROPIC_MODEL: 'm' });
  assert.deepStrictEqual(env, { PATH: 'p', ANTHROPIC_MODEL: 'm', CLAUDE_CONFIG_DIR: 'C:\\store\\a\\claude-config' });
});
