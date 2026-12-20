// Login checks through Claude Code itself: `claude auth status --json` with
// CLAUDE_CONFIG_DIR set to the account's folder (INSTRUCTIONS.md 0.5). The
// extension never opens a login file; Claude Code reads its own.
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { StatusFile } from './store';

export const EXPIRING_MS = 3 * 24 * 3600000;
const STRIP = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'];

export type LoginState = 'ok' | 'expiring' | 'signedOut' | 'unknown';

/** The `claude` bundled with the Claude extension. */
export function claudeBinary(extensionPath: string | undefined, platform = process.platform): string | null {
  if (!extensionPath) return null;
  const p = path.join(extensionPath, 'resources', 'native-binary', platform === 'win32' ? 'claude.exe' : 'claude');
  return fs.existsSync(p) ? p : null;
}

/** Environment for a `claude` run against one account folder: gateway variables removed. */
export function accountEnv(configDir: string | null, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (STRIP.includes(k.toUpperCase())) continue;
    if (configDir !== null && k.toUpperCase() === 'CLAUDE_CONFIG_DIR') continue;
    env[k] = v;
  }
  if (configDir !== null) env.CLAUDE_CONFIG_DIR = configDir;
  return env;
}

/** Turn `auth status --json` output into what we keep. Throws on bad JSON. */
export function parseStatus(stdout: string, now = Date.now()): StatusFile {
  const start = stdout.indexOf('{');
  const j = JSON.parse(start >= 0 ? stdout.slice(start) : stdout);
  const exp = typeof j.loginExpiresAt === 'string' ? Date.parse(j.loginExpiresAt) : NaN;
  const plan = typeof j.subscriptionType === 'string' && j.subscriptionType ? j.subscriptionType
    : typeof j.planTier === 'string' && j.planTier ? j.planTier : null;
  return {
    checkedAt: now,
    loggedIn: typeof j.loggedIn === 'boolean' ? j.loggedIn : null,
    loginExpiresAt: isFinite(exp) ? exp : null,
    plan: plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : null,
    email: typeof j.email === 'string' && j.email ? j.email : null,
  };
}

export function loginState(s: StatusFile | null | undefined, now = Date.now()): LoginState {
  if (!s || s.loggedIn === null || s.error) return 'unknown';
  if (!s.loggedIn) return 'signedOut';
  if (s.loginExpiresAt !== null && s.loginExpiresAt <= now) return 'signedOut';
  if (s.loginExpiresAt !== null && s.loginExpiresAt - now <= EXPIRING_MS) return 'expiring';
  return 'ok';
}

/** `configDir` null: the normal sign-in, run with no override. */
export function checkStatus(binary: string, configDir: string | null, now = () => Date.now()): Promise<StatusFile> {
  return new Promise(resolve => {
    execFile(binary, ['auth', 'status', '--json'], { env: accountEnv(configDir), timeout: 45000, windowsHide: true, maxBuffer: 1 << 20 },
      (err, stdout) => {
        try { resolve(parseStatus(String(stdout), now())); }
        catch { resolve({ checkedAt: now(), loggedIn: null, loginExpiresAt: null, plan: null, email: null, error: err ? err.message.split('\n')[0] : 'unreadable answer' }); }
      });
  });
}

/** `claude auth logout` for one folder (before deleting an account the extension owns). */
export function logout(binary: string, configDir: string | null): Promise<void> {
  return new Promise(resolve => {
    execFile(binary, ['auth', 'logout'], { env: accountEnv(configDir), timeout: 45000, windowsHide: true }, () => resolve());
  });
}
