// Where the extension's account store is (INSTRUCTIONS.md 0.2):
//   1. CLAUDE_SWITCHER_EXT_HOME, if set;
//   2. the claudeSwitcher.storeDir setting of this app;
//   3. ~/.claude-switcher-ext.
// The pointer file ~/.claude-switcher-ext.json remembers the folder last chosen
// in any app, so a fresh install can offer it.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const ENV_VAR = 'CLAUDE_SWITCHER_EXT_HOME';
export type StoreSource = 'env' | 'setting' | 'default';

export const defaultStoreDir = (home = os.homedir()) => path.join(home, '.claude-switcher-ext');
export const pointerFile = (home = os.homedir()) => path.join(home, '.claude-switcher-ext.json');

/** Expand ~, %VAR%, $VAR and ${VAR}; returns an absolute path or '' for empty input. */
export function expandPath(input: string, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  let s = (input || '').trim();
  if (!s) return '';
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = path.join(home, s.slice(1));
  const get = (name: string) => {
    if (env[name] !== undefined) return env[name] as string;
    const k = Object.keys(env).find(x => x.toUpperCase() === name.toUpperCase()); // Windows names ignore case
    return k ? (env[k] as string) : undefined;
  };
  s = s.replace(/%([A-Za-z_][\w]*)%/g, (m, n) => get(n) ?? m)
    .replace(/\$\{([A-Za-z_][\w]*)\}/g, (m, n) => get(n) ?? m)
    .replace(/\$([A-Za-z_][\w]*)/g, (m, n) => get(n) ?? m);
  return path.resolve(s);
}

export function resolveStoreDir(input: { setting?: string; env?: NodeJS.ProcessEnv; home?: string } = {}): { dir: string; source: StoreSource } {
  const env = input.env ?? process.env;
  const home = input.home ?? os.homedir();
  if (env[ENV_VAR]) return { dir: expandPath(env[ENV_VAR] as string, env, home), source: 'env' };
  const fromSetting = expandPath(input.setting || '', env, home);
  if (fromSetting) return { dir: fromSetting, source: 'setting' };
  return { dir: defaultStoreDir(home), source: 'default' };
}

export function readPointer(home = os.homedir()): string | null {
  try {
    const p = JSON.parse(fs.readFileSync(pointerFile(home), 'utf8'));
    return p && typeof p.storeDir === 'string' && p.storeDir.trim() ? path.resolve(p.storeDir) : null;
  } catch { return null; }
}

export function writePointer(dir: string, home = os.homedir()): void {
  const file = pointerFile(home);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ storeDir: path.resolve(dir) }, null, 2));
  fs.renameSync(tmp, file);
}

export const samePath = (a: string, b: string) => {
  const n = (p: string) => path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin'
    ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};
