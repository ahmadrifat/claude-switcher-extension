// The Claude Code extension's claudeCode.environmentVariables setting:
// an array of { name, value } (its reader also accepts a { NAME: value } map).
// Pure functions, unit tested in test/envsetting.test.js.
import * as path from 'path';

export const CONFIG_VAR = 'CLAUDE_CONFIG_DIR';
export const MARK_VAR = 'CLAUDE_SWITCHER_VSCODE';
export interface EnvVar { name: string; value: string }

const sameName = (a: string, b: string, platform = process.platform) =>
  platform === 'win32' ? a.toUpperCase() === b.toUpperCase() : a === b;

/** Normalise whatever is in the setting to an array, keeping entries as they are. */
export function toArray(value: unknown): any[] {
  if (Array.isArray(value)) return value.slice();
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).map(([name, v]) => ({ name, value: v == null ? '' : String(v) }));
  }
  return [];
}

const isOurs = (e: any, platform = process.platform) =>
  e && typeof e === 'object' && typeof e.name === 'string' &&
  (sameName(e.name, CONFIG_VAR, platform) || sameName(e.name, MARK_VAR, platform));

/** Point the setting at a config folder; every other variable stays as it was. */
export function withAccount(current: unknown, configDir: string, accountId: string, platform = process.platform): EnvVar[] {
  const rest = toArray(current).filter(e => !isOurs(e, platform));
  return [...rest, { name: CONFIG_VAR, value: configDir }, { name: MARK_VAR, value: accountId }];
}

/** Remove our two variables. undefined = remove the whole setting (it would be empty). */
export function withoutAccount(current: unknown, platform = process.platform): any[] | undefined {
  const rest = toArray(current).filter(e => !isOurs(e, platform));
  return rest.length ? rest : undefined;
}

/** The CLAUDE_CONFIG_DIR the Claude extension would use: the last absolute one, as it does. */
export function configDirOf(current: unknown, platform = process.platform): string | undefined {
  const isAbs = platform === 'win32' ? path.win32.isAbsolute : path.posix.isAbsolute;
  let found: string | undefined;
  for (const e of toArray(current)) {
    if (!e || typeof e.name !== 'string') continue;
    const v = e.value == null ? '' : String(e.value);
    if (sameName(e.name, CONFIG_VAR, platform) && v && isAbs(v)) found = v;
  }
  return found;
}

// Variables that make Claude Code ignore the config folder's login (a token or
// key, another provider), or send requests somewhere other than Anthropic. While
// any is set, switching CLAUDE_CONFIG_DIR wouldn't change the account, and a
// login could end up at a third-party gateway. Only names are reported, never values.
const TOKEN_VARS = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY'];
const PROVIDER_VARS = ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'];
const BASE_URL_VAR = 'ANTHROPIC_BASE_URL';

/** True when a base URL points anywhere but Anthropic's own API. */
export function isForeignBaseUrl(value: string): boolean {
  try { return new URL(value.trim()).hostname.toLowerCase() !== 'api.anthropic.com'; } catch { return true; }
}

const truthy = (v: string) => !!v && !/^(0|false|no|off)$/i.test(v.trim());

/** Names of the blocking variables set (non-empty) in an env list or a process env. */
export function gatewayVars(current: unknown, platform = process.platform): string[] {
  const found = new Set<string>();
  for (const e of toArray(current)) {
    if (!e || typeof e.name !== 'string') continue;
    const v = e.value == null ? '' : String(e.value);
    if (!v.trim()) continue;
    for (const n of TOKEN_VARS) if (sameName(e.name, n, platform)) found.add(n);
    for (const n of PROVIDER_VARS) if (sameName(e.name, n, platform) && truthy(v)) found.add(n);
    if (sameName(e.name, BASE_URL_VAR, platform) && isForeignBaseUrl(v)) found.add(BASE_URL_VAR);
  }
  return [...found];
}

/** Same check for an environment object such as VS Code's own process.env. */
export function gatewayVarsInEnv(env: Record<string, string | undefined>, platform = process.platform): string[] {
  return gatewayVars(Object.entries(env).map(([name, value]) => ({ name, value: value ?? '' })), platform);
}

const norm = (p: string, platform = process.platform) => {
  const r = (platform === 'win32' ? path.win32 : path.posix).normalize(p).replace(/[\\/]+$/, '');
  return platform === 'win32' ? r.toLowerCase() : r;
};

export type Current =
  | { kind: 'normal' }
  | { kind: 'account'; id: string; configDir: string }
  | { kind: 'custom'; configDir: string };

/** Which account a config folder belongs to: <data>\accounts\<id>\claude-config. */
export function detect(configDir: string | undefined, dataDir: string, platform = process.platform): Current {
  if (!configDir) return { kind: 'normal' };
  const p = platform === 'win32' ? path.win32 : path.posix;
  const rel = p.relative(norm(p.join(dataDir, 'accounts'), platform), norm(configDir, platform));
  const parts = rel.split(/[\\/]/);
  if (parts.length === 2 && parts[1] === 'claude-config' && parts[0] && !parts[0].startsWith('..')) {
    // Return the id as written in the path (case may differ on Windows; ids are lowercase hex).
    return { kind: 'account', id: parts[0], configDir };
  }
  return { kind: 'custom', configDir };
}
