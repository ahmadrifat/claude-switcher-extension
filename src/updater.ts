// Updates from GitHub releases (INSTRUCTIONS.md 0.10). Pure parts here (unit
// tested); the VS Code side (asking, installing, reloading) is in extension.ts.
import * as fs from 'fs';
import * as path from 'path';

export const REPO = 'ahmadrifat/claude-switcher-extension';
export const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;

export interface Release { version: string; notesUrl: string; vsixName: string; vsixUrl: string }

/** -1, 0 or 1. "v0.10.0" > "0.9.3"; a pre-release tag ("0.7.0-beta") sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [main, pre] = v.trim().replace(/^v/i, '').split('-', 2);
    return { n: main.split('.').map(x => parseInt(x, 10) || 0), pre: pre ?? null };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < Math.max(x.n.length, y.n.length); i++) {
    const d = (x.n[i] ?? 0) - (y.n[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre > y.pre ? 1 : -1;
}

/** The release's .vsix, only if it is a download from this repository's releases. */
export function parseRelease(j: any): Release | null {
  if (!j || typeof j.tag_name !== 'string' || j.draft || j.prerelease) return null;
  const assets: any[] = Array.isArray(j.assets) ? j.assets : [];
  const a = assets.find(x => typeof x?.name === 'string' && /\.vsix$/i.test(x.name)
    && typeof x.browser_download_url === 'string' && x.browser_download_url.startsWith(DOWNLOAD_PREFIX));
  if (!a) return null;
  return {
    version: j.tag_name.replace(/^v/i, ''),
    notesUrl: typeof j.html_url === 'string' && j.html_url.startsWith(`https://github.com/${REPO}/`) ? j.html_url : RELEASES_PAGE,
    vsixName: path.basename(a.name),
    vsixUrl: a.browser_download_url,
  };
}

type Fetch = (url: string, init?: any) => Promise<{ status: number; ok: boolean; json(): Promise<any>; arrayBuffer(): Promise<ArrayBuffer> }>;
const fetchOf = (f?: Fetch): Fetch => f || ((globalThis as any).fetch as Fetch);
const HEADERS = { 'User-Agent': 'claude-switcher-vscode', Accept: 'application/vnd.github+json' };

/** The latest release, or null when there is none (or no .vsix in it). Throws on network errors. */
export async function latestRelease(f?: Fetch): Promise<Release | null> {
  const r = await fetchOf(f)(LATEST_URL, { headers: HEADERS, signal: timeout(15000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(r.status === 403 ? 'GitHub refused the check (rate limit); try again later' : `GitHub answered ${r.status}`);
  return parseRelease(await r.json());
}

/** Download the .vsix into `dir`; returns its path. */
export async function downloadVsix(rel: Release, dir: string, f?: Fetch): Promise<string> {
  if (!rel.vsixUrl.startsWith(DOWNLOAD_PREFIX)) throw new Error('download is not from this extension\'s releases');
  const r = await fetchOf(f)(rel.vsixUrl, { headers: { 'User-Agent': HEADERS['User-Agent'] }, redirect: 'follow', signal: timeout(120000) });
  if (!r.ok) throw new Error(`download failed (${r.status})`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error('the download is not an extension package');
  fs.mkdirSync(dir, { recursive: true });
  for (const old of fs.readdirSync(dir)) { if (/\.vsix$/i.test(old)) { try { fs.unlinkSync(path.join(dir, old)); } catch { /* in use */ } } }
  const file = path.join(dir, rel.vsixName);
  fs.writeFileSync(file, buf);
  return file;
}

const timeout = (ms: number) => (AbortSignal as any).timeout ? (AbortSignal as any).timeout(ms) : undefined;
