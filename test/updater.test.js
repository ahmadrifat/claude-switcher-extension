const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const U = require('../out/updater');

const DL = 'https://github.com/ahmadrifat/claude-switcher-extension/releases/download/v0.8.0/claude-switcher-vscode-0.8.0.vsix';
const rel = (extra = {}) => ({ tag_name: 'v0.8.0', html_url: 'https://github.com/ahmadrifat/claude-switcher-extension/releases/tag/v0.8.0', assets: [{ name: 'claude-switcher-vscode-0.8.0.vsix', browser_download_url: DL }], ...extra });

test('version comparison', () => {
  assert.strictEqual(U.compareVersions('v0.10.0', '0.9.3'), 1);
  assert.strictEqual(U.compareVersions('0.7.0', 'v0.7.0'), 0);
  assert.strictEqual(U.compareVersions('0.7', '0.7.1'), -1);
  assert.strictEqual(U.compareVersions('0.7.0-beta', '0.7.0'), -1);
  assert.strictEqual(U.compareVersions('1.0.0', '0.99.99'), 1);
});

test('takes the .vsix only from this repository\'s releases', () => {
  assert.deepStrictEqual(U.parseRelease(rel()), { version: '0.8.0', notesUrl: rel().html_url, vsixName: 'claude-switcher-vscode-0.8.0.vsix', vsixUrl: DL });
  assert.strictEqual(U.parseRelease(rel({ assets: [{ name: 'x.vsix', browser_download_url: 'https://evil.example/x.vsix' }] })), null);
  assert.strictEqual(U.parseRelease(rel({ assets: [{ name: 'notes.txt', browser_download_url: DL }] })), null);
  assert.strictEqual(U.parseRelease(rel({ draft: true })), null);
  assert.strictEqual(U.parseRelease(rel({ prerelease: true })), null);
  assert.strictEqual(U.parseRelease(rel({ html_url: 'https://evil.example/' })).notesUrl, U.RELEASES_PAGE);
});

test('latest release: none yet → null; rate limit → clear error', async () => {
  assert.strictEqual(await U.latestRelease(async () => ({ status: 404, ok: false })), null);
  await assert.rejects(U.latestRelease(async () => ({ status: 403, ok: false })), /rate limit/);
  const r = await U.latestRelease(async url => { assert.strictEqual(url, U.LATEST_URL); return { status: 200, ok: true, json: async () => rel() }; });
  assert.strictEqual(r.version, '0.8.0');
});

test('download: must look like a vsix (zip); old downloads are cleared', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cse-upd-'));
  fs.writeFileSync(path.join(dir, 'old.vsix'), 'x');
  const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(2000)]);
  const file = await U.downloadVsix(U.parseRelease(rel()), dir, async () => ({ status: 200, ok: true, arrayBuffer: async () => zip }));
  assert.deepStrictEqual(fs.readdirSync(dir), ['claude-switcher-vscode-0.8.0.vsix']);
  assert.strictEqual(fs.statSync(file).size, zip.length);
  await assert.rejects(U.downloadVsix(U.parseRelease(rel()), dir, async () => ({ status: 200, ok: true, arrayBuffer: async () => Buffer.from('<html>nope</html>') })), /not an extension/);
  await assert.rejects(U.downloadVsix({ ...U.parseRelease(rel()), vsixUrl: 'https://evil.example/x.vsix' }, dir), /not from/);
});
