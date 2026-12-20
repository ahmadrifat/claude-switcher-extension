const test = require('node:test');
const assert = require('node:assert');
const { withAccount, withoutAccount, configDirOf, detect, toArray } = require('../out/envsetting');

const DATA = 'C:\\Users\\me\\.claude-switcher';
const CFG = 'C:\\Users\\me\\.claude-switcher\\accounts\\ab12cd34\\claude-config';

test('switching keeps every other variable and replaces only ours', () => {
  const cur = [
    { name: 'FOO', value: '1' },
    { name: 'claude_config_dir', value: 'C:\\old' },
    { name: 'CLAUDE_SWITCHER_VSCODE', value: 'old' },
    { name: 'BAR', value: 'two words' },
  ];
  const next = withAccount(cur, CFG, 'ab12cd34', 'win32');
  assert.deepStrictEqual(next, [
    { name: 'FOO', value: '1' },
    { name: 'BAR', value: 'two words' },
    { name: 'CLAUDE_CONFIG_DIR', value: CFG },
    { name: 'CLAUDE_SWITCHER_VSCODE', value: 'ab12cd34' },
  ]);
  assert.deepStrictEqual(cur[0], { name: 'FOO', value: '1' }); // input untouched
});

test('switching from an empty or object-shaped setting', () => {
  assert.deepStrictEqual(withAccount(undefined, CFG, 'x', 'win32').map(e => e.name), ['CLAUDE_CONFIG_DIR', 'CLAUDE_SWITCHER_VSCODE']);
  assert.deepStrictEqual(withAccount({ FOO: 'bar' }, CFG, 'x', 'win32')[0], { name: 'FOO', value: 'bar' });
});

test('normal sign-in removes ours, and the whole setting when nothing is left', () => {
  const cur = withAccount([{ name: 'FOO', value: '1' }], CFG, 'x', 'win32');
  assert.deepStrictEqual(withoutAccount(cur, 'win32'), [{ name: 'FOO', value: '1' }]);
  assert.strictEqual(withoutAccount(withAccount([], CFG, 'x', 'win32'), 'win32'), undefined);
  assert.strictEqual(withoutAccount(undefined, 'win32'), undefined);
});

test('unusual entries of other variables are kept as they are', () => {
  const odd = { name: 'X', value: 'y', note: 'kept' };
  assert.deepStrictEqual(withoutAccount([odd, 'junk'], 'win32'), [odd, 'junk']);
  assert.deepStrictEqual(toArray(null), []);
});

test('config dir: last absolute CLAUDE_CONFIG_DIR wins, relative ones ignored', () => {
  assert.strictEqual(configDirOf([{ name: 'CLAUDE_CONFIG_DIR', value: 'C:\\a' }, { name: 'claude_config_dir', value: 'C:\\b' }], 'win32'), 'C:\\b');
  assert.strictEqual(configDirOf([{ name: 'CLAUDE_CONFIG_DIR', value: 'C:\\a' }, { name: 'CLAUDE_CONFIG_DIR', value: 'rel' }], 'win32'), 'C:\\a');
  assert.strictEqual(configDirOf([], 'win32'), undefined);
  assert.strictEqual(configDirOf({ CLAUDE_CONFIG_DIR: CFG }, 'win32'), CFG);
});

test('detects the account, the normal sign-in and a custom folder', () => {
  assert.deepStrictEqual(detect(undefined, DATA, 'win32'), { kind: 'normal' });
  assert.deepStrictEqual(detect(CFG, DATA, 'win32'), { kind: 'account', id: 'ab12cd34', configDir: CFG });
  assert.strictEqual(detect(CFG.toUpperCase() + '\\', DATA, 'win32').kind, 'account');
  assert.strictEqual(detect('D:\\elsewhere\\cfg', DATA, 'win32').kind, 'custom');
  assert.strictEqual(detect(DATA + '\\accounts\\ab12cd34', DATA, 'win32').kind, 'custom');
});

const { gatewayVars, gatewayVarsInEnv, isForeignBaseUrl } = require('../out/envsetting');

test('gateway: token, foreign base URL and provider switches block; names only', () => {
  const setting = [
    { name: 'ANTHROPIC_BASE_URL', value: 'https://gateway.example' },
    { name: 'anthropic_auth_token', value: 'secret' },
    { name: 'ANTHROPIC_MODEL', value: 'm' },
  ];
  assert.deepStrictEqual(gatewayVars(setting, 'win32').sort(), ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']);
  assert.ok(!gatewayVars(setting, 'win32').join().includes('secret'));
  assert.deepStrictEqual(gatewayVars([{ name: 'CLAUDE_CODE_USE_BEDROCK', value: '1' }], 'win32'), ['CLAUDE_CODE_USE_BEDROCK']);
  assert.deepStrictEqual(gatewayVars({ ANTHROPIC_API_KEY: 'k' }, 'win32'), ['ANTHROPIC_API_KEY']);
});

test('gateway: Anthropic base URL, empty values, off switches and our own variables do not block', () => {
  assert.deepStrictEqual(gatewayVars([
    { name: 'ANTHROPIC_BASE_URL', value: 'https://api.anthropic.com' },
    { name: 'ANTHROPIC_AUTH_TOKEN', value: '  ' },
    { name: 'CLAUDE_CODE_USE_VERTEX', value: '0' },
    { name: 'CLAUDE_CONFIG_DIR', value: CFG },
    { name: 'FOO', value: 'bar' },
  ], 'win32'), []);
  assert.deepStrictEqual(gatewayVars(undefined, 'win32'), []);
  assert.strictEqual(isForeignBaseUrl('not a url'), true);
  assert.strictEqual(isForeignBaseUrl('https://API.anthropic.com/'), false);
});

test('gateway in the process environment', () => {
  assert.deepStrictEqual(gatewayVarsInEnv({ PATH: 'x', ANTHROPIC_API_KEY: 'k' }, 'win32'), ['ANTHROPIC_API_KEY']);
  assert.deepStrictEqual(gatewayVarsInEnv({ PATH: 'x' }, 'win32'), []);
});
