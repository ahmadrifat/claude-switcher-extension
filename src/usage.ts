// Plan usage (5-hour and weekly limits) for one account (INSTRUCTIONS.md 0.9).
// The one exception to "never read login files": the account's access token is
// read in memory for a single request to api.anthropic.com and then dropped.
// It is never logged, stored, copied or renewed here; Claude Code renews it.
import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
export const USAGE_STALE_MS = 30 * 60000;

export interface Usage {
  checkedAt: number;
  fiveHour: number | null;          // percent used, 0-100
  fiveHourResetsAt: number | null;  // ms
  sevenDay: number | null;
  sevenDayResetsAt: number | null;
  error?: string;                   // 'expired' | 'signed out' | 'refused' | 'unavailable' | message
}

interface Token { accessToken: string; expiresAt: number | null }

function fromCredentials(j: any): Token | null {
  const o = j && j.claudeAiOauth;
  if (!o || typeof o.accessToken !== 'string' || !o.accessToken) return null;
  return { accessToken: o.accessToken, expiresAt: typeof o.expiresAt === 'number' ? o.expiresAt : null };
}

/** macOS Keychain item Claude Code uses: a suffix from the folder when CLAUDE_CONFIG_DIR is set. */
export function keychainService(configDir: string | null): string {
  if (!configDir) return 'Claude Code-credentials';
  return `Claude Code-credentials-${crypto.createHash('sha256').update(configDir).digest('hex').slice(0, 8)}`;
}

/**
 * The account's access token, or null. `configDir` null = the normal sign-in
 * (`normalDir` is where it lives: the app's own CLAUDE_CONFIG_DIR or ~/.claude;
 * `override` says whether that came from CLAUDE_CONFIG_DIR).
 */
export function readToken(configDir: string | null, normalDir: string, override: boolean, platform = process.platform): Promise<Token | null> {
  const dir = configDir ?? normalDir;
  if (platform === 'darwin') {
    const service = keychainService(configDir ?? (override ? normalDir : null));
    return new Promise(resolve => {
      execFile('security', ['find-generic-password', '-s', service, '-w'], { timeout: 15000, maxBuffer: 1 << 20 }, (err, stdout) => {
        if (err) { resolve(fileToken(dir)); return; }
        try { resolve(fromCredentials(JSON.parse(String(stdout).trim()))); } catch { resolve(null); }
      });
    });
  }
  return Promise.resolve(fileToken(dir));
}

function fileToken(dir: string): Token | null {
  try { return fromCredentials(JSON.parse(fs.readFileSync(path.join(dir, '.credentials.json'), 'utf8'))); } catch { return null; }
}

const pct = (b: any): number | null => {
  const u = b && typeof b.utilization === 'number' ? b.utilization : null;
  return u === null ? null : Math.round(u * 10) / 10;
};
const at = (b: any): number | null => {
  const t = b && b.resets_at ? Date.parse(b.resets_at) : NaN;
  return isFinite(t) ? t : null;
};

/** The endpoint's answer → what we keep. */
export function parseUsage(j: any, now = Date.now()): Usage {
  return {
    checkedAt: now,
    fiveHour: pct(j?.five_hour), fiveHourResetsAt: at(j?.five_hour),
    sevenDay: pct(j?.seven_day), sevenDayResetsAt: at(j?.seven_day),
  };
}

const failed = (error: string, now: number): Usage => ({ checkedAt: now, fiveHour: null, fiveHourResetsAt: null, sevenDay: null, sevenDayResetsAt: null, error });

type Fetch = (url: string, init: any) => Promise<{ status: number; ok: boolean; json(): Promise<any> }>;

/** One usage request with the account's own token. The token never leaves this function. */
export async function fetchUsage(configDir: string | null, normalDir: string, override: boolean,
  opts: { fetch?: Fetch; now?: () => number; platform?: NodeJS.Platform } = {}): Promise<Usage> {
  const now = opts.now || Date.now;
  const f: Fetch = opts.fetch || ((globalThis as any).fetch as Fetch);
  if (!f) return failed('unavailable', now());
  const tok = await readToken(configDir, normalDir, override, opts.platform);
  if (!tok) return failed('signed out', now());
  if (tok.expiresAt !== null && tok.expiresAt <= now() + 60000) return failed('expired', now()); // Claude Code renews it
  try {
    const r = await f(USAGE_URL, {
      headers: { Authorization: `Bearer ${tok.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20', Accept: 'application/json', 'User-Agent': 'claude-switcher-vscode' },
      signal: (AbortSignal as any).timeout ? (AbortSignal as any).timeout(15000) : undefined,
    });
    if (r.status === 401 || r.status === 403) return failed('refused', now());
    if (!r.ok) return failed(`HTTP ${r.status}`, now());
    return parseUsage(await r.json(), now());
  } catch (e) {
    return failed(((e as Error).name === 'TimeoutError' ? 'timed out' : (e as Error).message).split('\n')[0], now());
  }
}

export const usageFresh = (u: Usage | null | undefined, now = Date.now()) => !!u && !u.error && now - u.checkedAt <= USAGE_STALE_MS;

/** The higher of the two limits, or null when unknown. */
export const usageTop = (u: Usage | null | undefined) => {
  if (!u || u.error) return null;
  const v = [u.fiveHour, u.sevenDay].filter((x): x is number => typeof x === 'number');
  return v.length ? Math.max(...v) : null;
};

/** A window whose reset time has passed counts as 0% until the next check. */
export function effective(u: Usage, now = Date.now()): Usage {
  return {
    ...u,
    fiveHour: u.fiveHourResetsAt !== null && u.fiveHourResetsAt <= now ? 0 : u.fiveHour,
    sevenDay: u.sevenDayResetsAt !== null && u.sevenDayResetsAt <= now ? 0 : u.sevenDay,
  };
}

/** Best account to use: signed in, fresh usage, both limits under 100%, lowest of the two. */
export function pickBest<T extends { key: string; usage: Usage | null; login: string }>(list: T[], now = Date.now()): T | null {
  let best: T | null = null; let bestTop = Infinity;
  for (const a of list) {
    if (a.login === 'signedOut' || !usageFresh(a.usage, now)) continue;
    const top = usageTop(effective(a.usage!, now));
    if (top === null || top >= 100) continue;
    if (top < bestTop) { best = a; bestTop = top; }
  }
  return best;
}
