// The accounts the extension can switch to: the entries of its store, owned
// (login in the store) or linked (login in another folder). Pure: unit tested.
import * as path from 'path';
import { LoginState, loginState } from './auth';
import { StatusFile, StoredAccount } from './store';
import { Usage } from './usage';

export type Kind = 'own' | 'linked' | 'normal';

/** The normal sign-in's key: never equal to a folder's, so an override of ~/.claude stays a folder. */
export const NORMAL_KEY = '<normal>';
export const keyOfStored = (st: StoredAccount, platform = process.platform) => st.normal ? NORMAL_KEY : keyOf(st.resolvedConfigDir, platform);

export interface Acct {
  key: string;                 // normalized config folder: the identity
  configDir: string;
  label: string;
  kind: Kind;
  stored: StoredAccount;
  markerId: string;            // value for CLAUDE_SWITCHER_VSCODE
  email: string | null;        // UI only
  plan: string | null;
  status: StatusFile | null;
  login: LoginState;
  usage: Usage | null;         // last usage check, if any
}

export function keyOf(p: string, platform = process.platform): string {
  const r = (platform === 'win32' ? path.win32 : path.posix).resolve(p).replace(/[\\/]+$/, '');
  return platform === 'win32' || platform === 'darwin' ? r.toLowerCase() : r;
}

export function buildAccounts(stored: StoredAccount[], statuses: Map<string, StatusFile>, now = Date.now(), platform = process.platform, usages: Map<string, Usage> = new Map()): Acct[] {
  const seen = new Set<string>();
  const out: Acct[] = [];
  for (const st of stored) {
    const key = keyOfStored(st, platform);
    if (seen.has(key)) continue; // two entries for one folder: show it once
    seen.add(key);
    const status = statuses.get(key) || null;
    out.push({
      key, configDir: st.resolvedConfigDir, label: st.label, kind: st.normal ? 'normal' : st.owned ? 'own' : 'linked', stored: st, markerId: st.id,
      email: status?.email || null, plan: status?.plan || null, status, login: loginState(status, now), usage: usages.get(key) || null,
    });
  }
  return out;
}

/** The account a CLAUDE_CONFIG_DIR value means; no value means the normal sign-in's entry, if any. */
export function findAccount(list: Acct[], configDir: string | undefined, platform = process.platform): Acct | null {
  if (!configDir) return list.find(a => a.kind === 'normal') || null;
  const k = keyOf(configDir, platform);
  return list.find(a => a.key === k) || null;
}

/** For links: an account by its id in the store. */
export function findById(list: Acct[], id: string): Acct | null {
  const s = id.trim().toLowerCase();
  return list.find(a => a.stored.id === s) || null;
}
