// The account store (INSTRUCTIONS.md 0.3): one subfolder per account, no
// shared index, every write atomic (temp file + rename). Login files are never
// opened here; Claude Code writes them itself.
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const SHARED_DIRS = ['projects', 'todos', 'file-history', 'plans', 'agents', 'commands', 'skills', 'plugins'];
export const SHARED_FILES = ['CLAUDE.md'];
const ID_RE = /^[a-z0-9-]{1,64}$/;

export interface Entry {
  version: 1;
  id: string;
  label: string;
  createdAt: number;
  updatedAt: number;
  configDir: string | null;      // null = own claude-config next to account.json
  source: 'extension' | 'claude-switcher';
  temporary?: boolean;
  expiresAt?: number | null;
  /** The app's normal sign-in: no CLAUDE_CONFIG_DIR override. Its id is always NORMAL_ID. */
  normal?: boolean;
}

export interface StoredAccount extends Entry {
  dir: string;                   // <store>/accounts/<id>
  resolvedConfigDir: string;     // where CLAUDE_CONFIG_DIR points (normal: the app's own config folder)
  owned: boolean;                // the extension may delete resolvedConfigDir
}

export const NORMAL_ID = 'normal';

/** The folder Claude Code uses with no override in the setting. */
export const normalConfigDir = (env: NodeJS.ProcessEnv = process.env, home = os.homedir()) =>
  env.CLAUDE_CONFIG_DIR && path.isAbsolute(env.CLAUDE_CONFIG_DIR) ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(home, '.claude');

export interface StatusFile {
  checkedAt: number;
  loggedIn: boolean | null;
  loginExpiresAt: number | null;
  plan: string | null;
  email: string | null;          // UI only
  error?: string;
}

export const accountsDir = (store: string) => path.join(store, 'accounts');

export function writeJsonAtomic(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function readJson(file: string): any {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** Every valid, unexpired entry, oldest first. */
export function listAccounts(store: string, now = Date.now()): StoredAccount[] {
  let names: string[] = [];
  try { names = fs.readdirSync(accountsDir(store)); } catch { return []; }
  const out: StoredAccount[] = [];
  for (const name of names) {
    if (!ID_RE.test(name)) continue;
    const dir = path.join(accountsDir(store), name);
    const e = readJson(path.join(dir, 'account.json'));
    if (!e || e.id !== name) continue;
    if (e.temporary && typeof e.expiresAt === 'number' && e.expiresAt <= now) continue;
    if (name === NORMAL_ID) {
      if (!e.normal) continue;
      out.push({
        version: 1, id: name, label: typeof e.label === 'string' && e.label.trim() ? e.label.trim() : 'Normal sign-in',
        createdAt: Number(e.createdAt) || 0, updatedAt: Number(e.updatedAt) || 0, configDir: null, source: 'extension',
        temporary: false, expiresAt: null, normal: true, dir, resolvedConfigDir: normalConfigDir(), owned: false,
      });
      continue;
    }
    const linked = typeof e.configDir === 'string' && path.isAbsolute(e.configDir);
    out.push({
      version: 1, id: name,
      label: typeof e.label === 'string' && e.label.trim() ? e.label.trim() : name,
      createdAt: Number(e.createdAt) || 0, updatedAt: Number(e.updatedAt) || 0,
      configDir: linked ? e.configDir : null,
      source: e.source === 'claude-switcher' ? 'claude-switcher' : 'extension',
      temporary: !!e.temporary, expiresAt: typeof e.expiresAt === 'number' ? e.expiresAt : null,
      dir, resolvedConfigDir: linked ? path.resolve(e.configDir) : path.join(dir, 'claude-config'), owned: !linked,
    });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function newId(store: string): string {
  for (;;) {
    const id = crypto.randomBytes(4).toString('hex');
    if (!fs.existsSync(path.join(accountsDir(store), id))) return id;
  }
}

/** The ~/.claude folder Claude Code uses without CLAUDE_CONFIG_DIR. */
export const claudeHome = (home = os.homedir()) => path.join(home, '.claude');

const lexists = (p: string) => { try { fs.lstatSync(p); return true; } catch { return false; } };

/** Share history and settings with ~/.claude, as Claude Switcher does. Safe to run again. */
export function linkShared(configDir: string, home = claudeHome()): string[] {
  const problems: string[] = [];
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true });
  for (const name of SHARED_DIRS) {
    const target = path.join(home, name), link = path.join(configDir, name);
    if (!fs.existsSync(target) || lexists(link)) continue;
    try { fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch (e) { problems.push(`${name}: ${(e as Error).message}`); }
  }
  for (const name of SHARED_FILES) {
    const target = path.join(home, name), link = path.join(configDir, name);
    if (!fs.existsSync(target) || lexists(link)) continue;
    try { fs.linkSync(target, link); } catch { try { fs.copyFileSync(target, link); } catch (e) { problems.push(`${name}: ${(e as Error).message}`); } }
  }
  refreshSettings(configDir, home);
  return problems;
}

/** Copy ~/.claude/settings.json into the account when it is newer than the copy. */
export function refreshSettings(configDir: string, home = claudeHome()): void {
  const src = path.join(home, 'settings.json'), dst = path.join(configDir, 'settings.json');
  try {
    const s = fs.statSync(src);
    let d: fs.Stats | null = null; try { d = fs.statSync(dst); } catch { /* none yet */ }
    if (!d || s.mtimeMs > d.mtimeMs) {
      const tmp = `${dst}.${process.pid}.tmp`;
      fs.copyFileSync(src, tmp); fs.renameSync(tmp, dst);
    }
  } catch { /* no settings to share */ }
}

export function createAccount(store: string, label: string, now = Date.now()): StoredAccount {
  const id = newId(store);
  const dir = path.join(accountsDir(store), id);
  const entry: Entry = { version: 1, id, label, createdAt: now, updatedAt: now, configDir: null, source: 'extension', temporary: false, expiresAt: null };
  fs.mkdirSync(path.join(dir, 'claude-config'), { recursive: true });
  writeJsonAtomic(path.join(dir, 'account.json'), entry);
  return { ...entry, dir, resolvedConfigDir: path.join(dir, 'claude-config'), owned: true };
}

/** An entry for a login that lives elsewhere (only the entry is ever deleted). */
export function createLinked(store: string, label: string, configDir: string, now = Date.now()): StoredAccount {
  const id = newId(store);
  const dir = path.join(accountsDir(store), id);
  const abs = path.resolve(configDir);
  const entry: Entry = { version: 1, id, label, createdAt: now, updatedAt: now, configDir: abs, source: 'extension', temporary: false, expiresAt: null };
  writeJsonAtomic(path.join(dir, 'account.json'), entry);
  return { ...entry, dir, resolvedConfigDir: abs, owned: false };
}

/** The entry for the normal sign-in. A fixed id, so two apps adopting it at once make one entry. */
export function createNormal(store: string, label = 'Normal sign-in', now = Date.now()): StoredAccount {
  const dir = path.join(accountsDir(store), NORMAL_ID);
  const entry: Entry = { version: 1, id: NORMAL_ID, label, createdAt: now, updatedAt: now, configDir: null, source: 'extension', temporary: false, expiresAt: null, normal: true };
  if (!fs.existsSync(path.join(dir, 'account.json'))) writeJsonAtomic(path.join(dir, 'account.json'), entry);
  return { ...entry, dir, resolvedConfigDir: normalConfigDir(), owned: false };
}

export function updateEntry(acct: StoredAccount, patch: Partial<Pick<Entry, 'label'>>, now = Date.now()): void {
  const file = path.join(acct.dir, 'account.json');
  const cur = readJson(file);
  if (!cur) return;
  writeJsonAtomic(file, { ...cur, ...patch, updatedAt: now });
}

/** Delete a tree without following links: links go as links. */
export function removeTree(dir: string): void {
  let st: fs.Stats;
  try { st = fs.lstatSync(dir); } catch { return; }
  if (st.isSymbolicLink()) { try { fs.unlinkSync(dir); } catch { fs.rmdirSync(dir); } return; }
  if (!st.isDirectory()) { fs.unlinkSync(dir); return; }
  for (const name of fs.readdirSync(dir)) removeTree(path.join(dir, name));
  fs.rmdirSync(dir);
}

/** Remove an account entry; its claude-config only when the extension owns it. */
export function removeAccount(acct: StoredAccount): void {
  if (acct.owned) { removeTree(acct.dir); return; }
  // Linked: only our entry goes; the folder it points to is someone else's.
  for (const f of ['account.json', 'status.json']) { try { fs.unlinkSync(path.join(acct.dir, f)); } catch { /* gone */ } }
  try { fs.rmdirSync(acct.dir); } catch { /* not empty: leave it */ }
}

export function readStatus(acct: { dir: string }): StatusFile | null {
  const s = readJson(path.join(acct.dir, 'status.json'));
  return s && typeof s.checkedAt === 'number' ? s : null;
}

export function writeStatus(acct: { dir: string }, s: StatusFile): void {
  try { writeJsonAtomic(path.join(acct.dir, 'status.json'), s); } catch { /* read-only store: keep it in memory */ }
}

/** Last usage check (percentages and reset times only; no secrets), shared with other apps. */
export function readUsage(acct: { dir: string }): import('./usage').Usage | null {
  const s = readJson(path.join(acct.dir, 'usage.json'));
  return s && typeof s.checkedAt === 'number' ? s : null;
}

export function writeUsage(acct: { dir: string }, u: import('./usage').Usage): void {
  try { writeJsonAtomic(path.join(acct.dir, 'usage.json'), u); } catch { /* read-only store */ }
}

export const countAccounts = (store: string) => listAccounts(store).length;

// ------------------------------------------------------------------ moving the store (INSTRUCTIONS.md 0.2)

/** Left in the old folder after a move, so apps still pointed there follow. */
export interface MovedFile { movedTo: string; at: number; ids: string[]; leftovers: string[] }
export const movedFile = (store: string) => path.join(store, 'moved.json');

export function readMoved(store: string): MovedFile | null {
  const m = readJson(movedFile(store));
  return m && typeof m.movedTo === 'string' && path.isAbsolute(m.movedTo) ? { ids: [], leftovers: [], at: 0, ...m } : null;
}

const stripLong = (p: string) => p.replace(/^\\\\\?\\/, '');

/** Copy a tree, recreating links as links (same targets) and never following them. */
export function copyTreeNoFollow(src: string, dst: string, skipTop: string[] = []): void {
  const st = fs.lstatSync(src);
  if (st.isSymbolicLink()) {
    const target = stripLong(fs.readlinkSync(src));
    let isDir = true; try { isDir = fs.statSync(src).isDirectory(); } catch { /* dangling */ }
    fs.symlinkSync(target, dst, process.platform === 'win32' ? (isDir ? 'junction' : 'file') : (isDir ? 'dir' : 'file'));
    return;
  }
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const name of fs.readdirSync(src)) {
      if (skipTop.includes(name)) continue;
      copyTreeNoFollow(path.join(src, name), path.join(dst, name));
    }
    return;
  }
  fs.copyFileSync(src, dst);
}

const sleepSync = (ms: number) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no wait */ } };

export interface MoveResult { moved: StoredAccount[]; skipped: { id: string; reason: string }[]; leftovers: string[] }

/**
 * Move every account entry from one store to another. Same disk: a rename
 * (links and hard links stay as they are). Another disk, or a folder in use:
 * copy without following links, then delete the old copy; what can't be
 * deleted yet is a leftover, cleaned up later. Login files move with their
 * folder and are never read. An id already in the new store is left where it is.
 */
export function moveAccounts(from: string, to: string, home = claudeHome(), now = Date.now()): MoveResult {
  const res: MoveResult = { moved: [], skipped: [], leftovers: [] };
  const rel = path.relative(path.resolve(from), path.resolve(to));
  if (!rel) return res;
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    for (const a of listAccounts(from, now)) res.skipped.push({ id: a.id, reason: 'the new folder is inside the old one' });
    return res;
  }
  fs.mkdirSync(accountsDir(to), { recursive: true });
  try { fs.unlinkSync(movedFile(to)); } catch { /* not a moved-from folder */ }
  for (const a of listAccounts(from, now)) {
    const dst = path.join(accountsDir(to), a.id);
    if (fs.existsSync(dst)) { res.skipped.push({ id: a.id, reason: 'an account with the same id is already there' }); continue; }
    let done = false;
    for (let i = 0; i < 3 && !done; i++) {
      try { fs.renameSync(a.dir, dst); done = true; } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'EXDEV') break;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') { res.skipped.push({ id: a.id, reason: (e as Error).message }); break; }
        sleepSync(400);
      }
    }
    if (!done && !res.skipped.find(s => s.id === a.id)) {
      try {
        copyTreeNoFollow(a.dir, dst);
        // Hard links (CLAUDE.md) became copies: make them links again.
        if (a.owned) {
          for (const f of SHARED_FILES) { try { fs.unlinkSync(path.join(dst, 'claude-config', f)); } catch { /* none */ } }
          linkShared(path.join(dst, 'claude-config'), home);
        }
        done = true;
        try { fs.unlinkSync(path.join(a.dir, 'account.json')); } catch { /* listed until removed */ }
        try { removeTree(a.dir); } catch { res.leftovers.push(a.dir); }
      } catch (e) {
        try { removeTree(dst); } catch { /* best effort */ }
        res.skipped.push({ id: a.id, reason: (e as Error).message });
      }
    }
    if (done) {
      const moved = listAccounts(to, now).find(x => x.id === a.id);
      if (moved) res.moved.push(moved);
    }
  }
  if (res.moved.length || res.leftovers.length) {
    const prev = readMoved(from);
    writeJsonAtomic(movedFile(from), {
      movedTo: path.resolve(to), at: now,
      ids: res.moved.map(m => m.id), leftovers: [...(prev?.leftovers || []), ...res.leftovers],
    });
  }
  try { fs.rmdirSync(accountsDir(from)); } catch { /* not empty */ }
  return res;
}

/** Try again to delete what a move couldn't (files that were in use). */
export function cleanupLeftovers(store: string): void {
  const m = readMoved(store);
  if (!m || !m.leftovers.length) return;
  const left = m.leftovers.filter(d => { try { removeTree(d); return fs.existsSync(d); } catch { return true; } });
  if (left.length !== m.leftovers.length) { try { writeJsonAtomic(movedFile(store), { ...m, leftovers: left }); } catch { /* read-only */ } }
}

/** Where a config folder of the old store lives after a move, if it was one. */
export function remapConfigDir(configDir: string, from: string, to: string): string | null {
  const rel = path.relative(path.resolve(accountsDir(from)), path.resolve(configDir));
  const parts = rel.split(/[\\/]/);
  if (parts.length === 2 && parts[1] === 'claude-config' && ID_RE.test(parts[0]) && !rel.startsWith('..')) {
    return path.join(accountsDir(to), parts[0], 'claude-config');
  }
  return null;
}
