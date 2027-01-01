// Claude Switcher for VS Code (standalone, INSTRUCTIONS.md section 0).
// Keeps Claude accounts in a store folder shared by every VS Code-based app,
// signs them in with Claude Code's own sign-in screen, and points the Claude
// extension at one of them through CLAUDE_CONFIG_DIR in
// claudeCode.environmentVariables. Independent of the Claude Switcher app.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Acct, buildAccounts, findAccount, findById, keyOf, keyOfStored, NORMAL_KEY } from './accounts';
import { checkStatus, claudeBinary, logout } from './auth';
import { hostLabel, stateKey } from './host';
import { effective, fetchUsage, pickBest, Usage, usageFresh } from './usage';
import { compareVersions, downloadVsix, latestRelease, Release, RELEASES_PAGE } from './updater';
import { configDirOf, gatewayVars, gatewayVarsInEnv, toArray, withAccount, withoutAccount } from './envsetting';
import {
  accountsDir, cleanupLeftovers, createAccount, createLinked, createNormal, linkShared, normalConfigDir, readUsage, writeUsage, listAccounts, moveAccounts, readMoved, readStatus,
  refreshSettings, remapConfigDir, removeAccount, removeTree, StatusFile, StoredAccount, updateEntry, writeStatus,
} from './store';
import { readPointer, resolveStoreDir, samePath, writePointer } from './storedir';

const CLAUDE_EXT = 'anthropic.claude-code';
const ENV_SECTION = 'claudeCode';
const ENV_KEY = 'environmentVariables';
const POLL_MS = 60000;
const CHECK_EVERY_MS = 30 * 60000;
const USAGE_CURRENT_MS = 5 * 60000;   // the account in use
const USAGE_OTHERS_MS = 30 * 60000;   // the rest
const SIGN_IN_TIMEOUT_MS = 10 * 60000;

let ctx: vscode.ExtensionContext;
let log: vscode.LogOutputChannel;
let status: vscode.StatusBarItem;
let storeDir = '';
let storeSource = '';
let accounts: Acct[] = [];
const statuses = new Map<string, StatusFile>();   // by account key
const usages = new Map<string, Usage>();          // by account key
let usageBusy = false;
const watchers: fs.FSWatcher[] = [];
let watchedKey = '';
let debounce: NodeJS.Timeout | undefined;
let checking = false;
let signingIn = false;
const notified = new Set<string>();
const followed = new Set<string>();

// ------------------------------------------------------------------ settings and helpers

const cfg = () => vscode.workspace.getConfiguration('claudeSwitcher');
/** A remote window where only the local copy is installed: it can't reach the remote side's Claude Code. */
const wrongSide = () => !!vscode.env.remoteName && ctx.extension.extensionKind === vscode.ExtensionKind.UI;
const host = () => hostLabel(vscode.env.remoteName);
const sk = (key: string) => stateKey(key, vscode.env.remoteName);
const openSettingsCommand = () => vscode.env.remoteName ? 'workbench.action.openRemoteSettingsFile' : 'workbench.action.openSettingsJson';
const envValue = (): unknown => vscode.workspace.getConfiguration(ENV_SECTION).get(ENV_KEY);
const envGlobal = (): unknown => vscode.workspace.getConfiguration(ENV_SECTION).inspect(ENV_KEY)?.globalValue;
const binary = () => claudeBinary(vscode.extensions.getExtension(CLAUDE_EXT)?.extensionPath);
const currentAcct = () => findAccount(accounts, configDirOf(envValue()));
const md = (s: string) => s.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');

function when(ms?: number | null): string {
  if (!ms) return '?';
  const d = new Date(ms);
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return ms - Date.now() > 20 * 3600000 ? `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${t}` : t;
}

function inDays(ms: number): string {
  const h = Math.max(0, (ms - Date.now()) / 3600000);
  return h < 24 ? `${Math.max(1, Math.round(h))} h` : `${Math.round(h / 24)} days`;
}

/** The sign-in Claude Code uses without our override (from .claude.json, never the login file). UI only. */
function normalEmail(): string | null {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  const file = dir ? path.join(dir, '.claude.json') : path.join(os.homedir(), '.claude.json');
  try {
    const o = JSON.parse(fs.readFileSync(file, 'utf8')).oauthAccount;
    return (o && typeof o.emailAddress === 'string' && o.emailAddress) || null;
  } catch { return null; }
}

const pctText = (v: number | null) => v === null ? '?' : `${Math.round(v)}%`;

/** "2h 14m" / "14m" until a time. */
function left(ms: number | null): string {
  if (!ms) return '';
  const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

/** Usage to show: null when never checked; reset windows count as 0%. */
/** Why usage is unknown, in words. */
function usageWhy(e: string): string {
  if (e === 'expired') return 'shown after Claude Code next uses this account (its token renews then)';
  if (e === 'signed out') return 'not signed in';
  if (e === 'refused') return 'Anthropic refused the check; sign in again if this stays';
  return e;
}

const shownUsage = (a: Acct): Usage | null => a.usage && !a.usage.error ? effective(a.usage) : null;

function usageShort(a: Acct): string | null {
  const u = shownUsage(a);
  if (!u || u.fiveHour === null) return null;
  return `5h ${pctText(u.fiveHour)}${u.fiveHourResetsAt && u.fiveHourResetsAt > Date.now() ? ` (${left(u.fiveHourResetsAt)})` : ''}`;
}

function usageLevel(a: Acct): number {
  const u = shownUsage(a);
  if (!u) return 0;
  const top = Math.max(u.fiveHour ?? 0, u.sevenDay ?? 0);
  return top >= 95 ? 2 : top >= 80 ? 1 : 0;
}

function loginText(a: Acct): string | null {
  if (a.login === 'signedOut') return 'signed out';
  if (a.login === 'expiring' && a.status?.loginExpiresAt) return `login expires in ${inDays(a.status.loginExpiresAt)}`;
  return null;
}

const kindText = (a: Acct) => a.kind === 'linked' ? 'linked' : a.kind === 'normal' ? 'normal sign-in' : '';
/** What `claude auth status` runs against: null = no override. */
const checkDir = (a: Acct) => a.kind === 'normal' ? null : a.configDir;
const hasNormal = () => accounts.some(a => a.kind === 'normal');

// ------------------------------------------------------------------ gateway check (INSTRUCTIONS.md 9)

interface Gateway { inSetting: string[]; inProcess: string[]; host: string | null }

function gateway(): Gateway | null {
  const inSetting = gatewayVars(envValue());
  const inProcess = gatewayVarsInEnv(process.env).filter(n => !inSetting.includes(n));
  if (!inSetting.length && !inProcess.length) return null;
  let host: string | null = null;
  const base = [...toArray(envValue())].reverse().find((e: any) => e && typeof e.name === 'string' && e.name.toUpperCase() === 'ANTHROPIC_BASE_URL')?.value
    ?? process.env.ANTHROPIC_BASE_URL;
  if (base) { try { host = new URL(String(base)).hostname; } catch { /* not a URL */ } }
  return { inSetting, inProcess, host };
}

function gatewayText(g: Gateway): string {
  const parts: string[] = [];
  if (g.inSetting.length) parts.push(`${g.inSetting.join(', ')} in claudeCode.environmentVariables`);
  if (g.inProcess.length) parts.push(`${g.inProcess.join(', ')} in the environment VS Code was started with`);
  return parts.join(', and ');
}

async function blockedByGateway(): Promise<boolean> {
  const g = gateway();
  if (!g) return false;
  log.warn(`Refused: ${gatewayText(g)}.`);
  const fix = g.inSetting.length
    ? 'Remove them from claudeCode.environmentVariables to use your accounts.'
    : 'Remove them from your environment and restart the app to use your accounts.';
  const pick = await vscode.window.showWarningMessage(
    `Can't use accounts: Claude Code is set to use ${g.host ? `a gateway (${g.host})` : 'a token, API key or other provider'}. ` +
    `With ${gatewayText(g)}, Claude Code ignores the account's login, and the login could be sent to that gateway. ${fix}`,
    ...(g.inSetting.length ? ['Open settings.json'] : []));
  if (pick === 'Open settings.json') await vscode.commands.executeCommand(openSettingsCommand());
  return true;
}

function guard(): boolean {
  if (wrongSide()) {
    void offerRemoteInstall();
    return false;
  }
  return true;
}

/** The extension's own page has VS Code's "Install in WSL: Ubuntu" (or SSH, container) button. */
async function offerRemoteInstall(): Promise<void> {
  const where = vscode.env.remoteName === 'wsl' ? 'WSL' : 'the remote machine';
  const pick = await vscode.window.showInformationMessage(
    `Claude Code runs in ${where} in this window, so Claude Switcher must be installed there too. Open its page and choose the "Install in…" button.`, 'Open its page');
  if (pick) await vscode.commands.executeCommand('extension.open', ctx.extension.id);
}

// ------------------------------------------------------------------ reading state

function refresh(): void {
  if (wrongSide()) { render(); return; }
  const r = resolveStoreDir({ setting: cfg().get<string>('storeDir') || '' });
  storeDir = r.dir; storeSource = r.source;
  let stored: StoredAccount[] = [];
  try { stored = listAccounts(storeDir); } catch (e) { log.error(`Couldn't read the store: ${(e as Error).message}`); }
  if (!stored.length && storeSource !== 'env' && !followed.has(storeDir)) {
    const m = readMoved(storeDir);
    if (m && fs.existsSync(m.movedTo) && !samePath(m.movedTo, storeDir)) { followed.add(storeDir); followMove(storeDir, m.movedTo).catch(() => {}); }
  }
  for (const d of ctx.globalState.get<string[]>(sk('leftoverStores'), [])) cleanupLeftovers(d);
  // Login checks written by other apps sharing the store.
  for (const s of stored) {
    const f = readStatus(s);
    const key = keyOfStored(s);
    const mine = statuses.get(key);
    if (f && (!mine || f.checkedAt > mine.checkedAt)) statuses.set(key, f);
    const uf = readUsage(s);
    const um = usages.get(key);
    if (uf && (!um || uf.checkedAt > um.checkedAt)) usages.set(key, uf);
  }
  accounts = buildAccounts(stored, statuses, Date.now(), process.platform, usages);
  watch();
  render();
  notifyCurrent();
}

function watch(): void {
  const key = storeDir;
  if (key === watchedKey && watchers.length) return;
  while (watchers.length) watchers.pop()!.close();
  watchedKey = key;
  const on = () => { clearTimeout(debounce); debounce = setTimeout(refresh, 500); };
  const add = (dir: string, filter?: RegExp) => {
    try {
      const w = fs.watch(dir, { persistent: false }, (_e, f) => { if (!filter || (f && filter.test(String(f)))) on(); });
      w.on('error', () => { w.close(); watchedKey = ''; });
      watchers.push(w);
    } catch { watchedKey = ''; /* folder missing: the poll tries again */ }
  };
  add(accountsDir(storeDir));
}

async function checkLogins(only?: Acct[]): Promise<void> {
  const bin = binary();
  if (!bin || checking) return;
  checking = true;
  try {
    for (const a of only || accounts) {
      const s = await checkStatus(bin, checkDir(a));
      if (s.error) log.warn(`Login check failed for ${a.markerId}: ${s.error}`);
      statuses.set(a.key, s);
      if (a.stored) writeStatus(a.stored, s);
    }
  } finally { checking = false; }
  refresh();
}

/**
 * Usage checks (INSTRUCTIONS.md 0.9): each account's own token, read in memory
 * for one request to api.anthropic.com. Skipped when another app checked it
 * recently (usage.json is shared) or the login is signed out.
 */
async function checkUsage(only?: Acct[], maxAge = 0): Promise<void> {
  if (usageBusy || wrongSide()) return;
  usageBusy = true;
  try {
    for (const a of only || accounts) {
      if (a.login === 'signedOut') continue;
      const prev = usages.get(a.key);
      if (maxAge && prev && Date.now() - prev.checkedAt < maxAge) continue;
      const u = await fetchUsage(a.kind === 'normal' ? null : a.configDir, normalConfigDir(), !!process.env.CLAUDE_CONFIG_DIR);
      if (u.error) log.warn(`Usage check for ${a.markerId}: ${u.error}`);
      // A failed check keeps the last good numbers on screen; they go stale on their own.
      if (u.error && prev && !prev.error) { usages.set(a.key, { ...prev, error: undefined }); continue; }
      usages.set(a.key, u);
      writeUsage(a.stored, u);
    }
  } finally { usageBusy = false; }
  refresh();
}

/** The account in use every 5 minutes, the others every 30. */
function usageTick(): void {
  const cur = currentAcct();
  const curList = cur ? [cur] : [];
  checkUsage(curList, USAGE_CURRENT_MS - 30000)
    .then(() => checkUsage(accounts.filter(a => !cur || a.key !== cur.key), USAGE_OTHERS_MS - 30000))
    .catch(() => {});
}

// ------------------------------------------------------------------ status bar

function render(): void {
  const tip = new vscode.MarkdownString();
  status.backgroundColor = undefined;
  if (wrongSide()) {
    status.text = '✳ Set up Claude accounts';
    status.tooltip = `Claude Switcher isn't installed in ${vscode.env.remoteName === 'wsl' ? 'WSL' : 'the remote machine'} yet. Click to install it there.`;
    status.show();
    return;
  }
  const dir = configDirOf(envValue());
  const a = currentAcct();
  const gw = gateway();
  let level = 0;
  if (a) {
    const lt = loginText(a);
    const us = usageShort(a);
    status.text = `✳ ${a.label}${lt ? ` · ${lt}` : `${a.plan ? ` · ${a.plan}` : ''}${us ? ` · ${us}` : ''}`}`;
    level = usageLevel(a);
    tip.appendMarkdown(`**${md(a.label)}**${a.email ? ` · ${md(a.email)}` : ''}${kindText(a) ? ` (${kindText(a)})` : ''}\n\n`);
    if (a.plan) tip.appendMarkdown(`Plan: ${md(a.plan)}\n\n`);
    const u = shownUsage(a);
    if (u) {
      tip.appendMarkdown(`5-hour limit: ${pctText(u.fiveHour)} used${u.fiveHourResetsAt ? `, resets ${md(when(u.fiveHourResetsAt))} (in ${left(u.fiveHourResetsAt)})` : ''}\n\n`);
      tip.appendMarkdown(`Weekly limit: ${pctText(u.sevenDay)} used${u.sevenDayResetsAt ? `, resets ${md(when(u.sevenDayResetsAt))}` : ''}\n\n`);
      if (!usageFresh(a.usage)) tip.appendMarkdown(`_Usage last checked ${md(when(a.usage!.checkedAt))}._\n\n`);
    } else if (a.usage?.error) tip.appendMarkdown(`Usage: ${md(usageWhy(a.usage.error))}.\n\n`);
    if (a.login === 'signedOut') { level = 2; tip.appendMarkdown('⚠ Signed out. Open the account list and pick **Sign in again**.\n\n'); }
    else if (a.login === 'expiring') { level = Math.max(level, 1); tip.appendMarkdown(`⚠ Login expires ${md(when(a.status!.loginExpiresAt))}.\n\n`); }
    else if (a.status?.loginExpiresAt) tip.appendMarkdown(`Login valid until ${md(when(a.status.loginExpiresAt))}.\n\n`);
  } else if (!dir) {
    status.text = accounts.length ? '✳ Normal sign-in' : '✳ Add Claude account';
    const e = normalEmail();
    tip.appendMarkdown(`**Normal sign-in**${e ? ` · ${md(e)}` : ''}\n\n`);
  } else {
    status.text = '✳ Custom config folder';
    tip.appendMarkdown(`**Custom config folder**\n\n${md(dir)}\n\n`);
  }
  if (gw) {
    level = Math.max(level, 1);
    if (!a && !dir) status.text = `✳ Gateway${gw.host ? ` · ${gw.host}` : ''}`;
    else status.text = `$(warning) ${status.text}`;
    tip.appendMarkdown(`⚠ **Accounts aren't used:** ${md(gatewayText(gw))}. Claude Code uses that instead of an account's login, so switching is off until they're removed.\n\n`);
  }
  if (process.env.CLAUDE_CONFIG_DIR) tip.appendMarkdown(`This app was started with CLAUDE\\_CONFIG\\_DIR = ${md(process.env.CLAUDE_CONFIG_DIR)}${dir ? '; the setting overrides it' : ''}.\n\n`);
  const h = host();
  tip.appendMarkdown(`Accounts folder: ${md(storeDir)}${h ? ` (${md(h)})` : ''}`);
  status.tooltip = tip;
  status.backgroundColor = level === 2 ? new vscode.ThemeColor('statusBarItem.errorBackground')
    : level === 1 ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  status.show();
}

/** A notification that closes by itself (plain info messages stay until dismissed). */
function toast(msg: string, ms = 4000): void {
  void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: msg, cancellable: false },
    () => new Promise<void>(res => setTimeout(res, ms)));
}

/** One notification when the account in use is signed out or about to be. */
async function notifyCurrent(): Promise<void> {
  const a = currentAcct();
  if (!a || signingIn || (a.login !== 'signedOut' && a.login !== 'expiring')) return;
  const tag = `${a.key}|${a.login}`;
  if (notified.has(tag)) return;
  notified.add(tag);
  const msg = a.login === 'signedOut'
    ? `${a.label} is signed out of Claude Code. New Claude sessions can't use it.`
    : `${a.label}'s Claude login expires in ${inDays(a.status!.loginExpiresAt!)}.`;
  const pick = await vscode.window.showWarningMessage(msg, 'Sign in again', ...(a.login === 'signedOut' ? ['Switch account'] : []));
  if (pick === 'Sign in again') await signIn(a);
  else if (pick === 'Switch account') await cmdSwitch();
}

// ------------------------------------------------------------------ switching

async function writeEnv(value: unknown): Promise<boolean> {
  try {
    await vscode.workspace.getConfiguration(ENV_SECTION).update(ENV_KEY, value, vscode.ConfigurationTarget.Global);
    return true;
  } catch (e) {
    log.error(`Couldn't update ${ENV_SECTION}.${ENV_KEY}: ${(e as Error).message}`);
    vscode.window.showErrorMessage(`Couldn't change the Claude Code setting: ${(e as Error).message}`);
    return false;
  }
}

async function point(a: Acct): Promise<boolean> {
  if (a.kind === 'normal') return writeEnv(withoutAccount(envGlobal()));
  if (a.kind === 'own') refreshSettings(a.configDir);
  return writeEnv(withAccount(envGlobal(), a.configDir, a.markerId));
}

async function switchTo(a: Acct, quiet = false): Promise<void> {
  if (!guard() || await blockedByGateway()) return;
  // A fresh look at the login before switching to it.
  if (!a.status || Date.now() - a.status.checkedAt > 5 * 60000) {
    await checkLogins([a]);
    a = accounts.find(x => x.key === a.key) || a;
  }
  if (a.login === 'signedOut') {
    const pick = await vscode.window.showWarningMessage(`${a.label} is signed out of Claude Code.`, 'Sign in again');
    if (pick) await signIn(a);
    return;
  }
  const cur = currentAcct();
  if (cur && cur.key === a.key) { if (!quiet) toast(`Claude Code already uses ${a.label}.`); return; }
  if (!(await point(a))) return;
  log.info(`Switched to account ${a.markerId}.`);
  refresh();
  checkUsage([a], USAGE_CURRENT_MS).catch(() => {});
  const msg = `New Claude sessions will use ${a.label}. Sessions already open keep their account until you close them.`;
  if (quiet) vscode.window.setStatusBarMessage(`✳ ${msg}`, 6000); else toast(msg);
}

// ------------------------------------------------------------------ signing in (INSTRUCTIONS.md 0.4)

async function loginPromptAllowed(): Promise<'panel' | 'terminal' | null> {
  if (vscode.workspace.getConfiguration(ENV_SECTION).get<boolean>('disableLoginPrompt') !== true) return 'panel';
  const pick = await vscode.window.showWarningMessage(
    'Claude Code\'s sign-in screen is turned off (claudeCode.disableLoginPrompt). Turn it on to sign in, or sign in from a terminal instead?',
    { modal: true }, 'Turn it on', 'Sign in from a terminal');
  if (pick === 'Turn it on') {
    await vscode.workspace.getConfiguration(ENV_SECTION).update('disableLoginPrompt', undefined, vscode.ConfigurationTarget.Global);
    if (vscode.workspace.getConfiguration(ENV_SECTION).get<boolean>('disableLoginPrompt') === true) {
      await vscode.workspace.getConfiguration(ENV_SECTION).update('disableLoginPrompt', false, vscode.ConfigurationTarget.Global);
    }
    log.info('Turned Claude Code\'s sign-in screen back on.');
    return 'panel';
  }
  return pick === 'Sign in from a terminal' ? 'terminal' : null;
}

/** Sign in an account (a new one when `a` is null) with Claude Code's own sign-in. */
async function signIn(a: Acct | null): Promise<boolean> {
  if (signingIn) { toast('A sign-in is already in progress.'); return false; }
  if (!guard() || await blockedByGateway()) return false;
  const bin = binary();
  if (!bin) {
    const pick = await vscode.window.showWarningMessage('Signing in needs the Claude Code extension (anthropic.claude-code).', 'Show it');
    if (pick) await vscode.commands.executeCommand('workbench.extensions.search', CLAUDE_EXT);
    return false;
  }
  const mode = await loginPromptAllowed();
  if (!mode) return false;

  let created: StoredAccount | null = null;
  let target: { configDir: string | null; key: string; markerId: string; label: string };
  if (a) target = { configDir: checkDir(a), key: a.key, markerId: a.markerId, label: a.label };
  else {
    try {
      const own = listAccounts(storeDir).filter(x => x.owned).length;
      created = createAccount(storeDir, `Account ${own + 1}`);
      const problems = linkShared(created.resolvedConfigDir);
      if (problems.length) log.warn(`Some shared folders couldn't be linked: ${problems.join('; ')}`);
      if (!readPointer()) writePointer(storeDir);
    } catch (e) {
      vscode.window.showErrorMessage(`Couldn't create the account in ${storeDir}: ${(e as Error).message}`);
      return false;
    }
    target = { configDir: created.resolvedConfigDir, key: keyOf(created.resolvedConfigDir), markerId: created.id, label: created.label };
  }

  signingIn = true;
  const before = envGlobal();
  let ok = false;
  let terminal: vscode.Terminal | undefined;
  try {
    const dirFor = target.configDir;
    if (!(await writeEnv(dirFor === null ? withoutAccount(before) : withAccount(before, dirFor, target.markerId)))) return false;
    const termEnv = dirFor === null ? {} : { CLAUDE_CONFIG_DIR: dirFor };
    log.info(`Signing in ${created ? 'a new account' : `account ${target.markerId}`} (${mode}).`);
    if (mode === 'panel') {
      try { await vscode.commands.executeCommand('claude-vscode.editor.open'); }
      catch { terminal = vscode.window.createTerminal({ name: 'Claude sign-in', shellPath: bin, shellArgs: ['auth', 'login'], env: termEnv }); terminal.show(); }
    } else {
      terminal = vscode.window.createTerminal({ name: 'Claude sign-in', shellPath: bin, shellArgs: ['auth', 'login'], env: termEnv });
      terminal.show();
    }
    const where = terminal ? 'in the terminal' : 'in the Claude panel';
    ok = await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification, cancellable: true,
      title: `Sign in to Claude ${where}${a ? ` for ${a.label}` : ''}. Waiting…`,
    }, async (_p, token) => {
      const end = Date.now() + SIGN_IN_TIMEOUT_MS;
      while (!token.isCancellationRequested && Date.now() < end) {
        await new Promise(r => setTimeout(r, 3000));
        if (token.isCancellationRequested) break;
        const s = await checkStatus(bin, target.configDir);
        if (s.loggedIn && !(s.loginExpiresAt && s.loginExpiresAt <= Date.now())) {
          statuses.set(target.key, s);
          const st = created || a?.stored;
          if (st) writeStatus(st, s);
          return true;
        }
      }
      return false;
    });
  } finally {
    signingIn = false;
    terminal?.dispose();
  }
  if (ok) {
    log.info(`Signed in ${target.markerId}.`);
    refresh();
    const now = accounts.find(x => x.key === target.key);
    toast(`Signed in${now?.email ? ` as ${now.email}` : ''}. New Claude sessions use ${target.label}.`);
    return true;
  }
  // Cancelled or timed out: put things back.
  await writeEnv(before);
  if (created) { try { removeTree(created.dir); } catch (e) { log.warn(`Couldn't remove the unused account folder: ${(e as Error).message}`); } }
  log.info('Sign-in cancelled.');
  refresh();
  toast('Sign-in cancelled. Nothing changed.');
  return false;
}

// ------------------------------------------------------------------ moving the accounts folder

/** Point the setting at an account's new place if it was in the old folder. */
async function remapEnv(from: string, to: string): Promise<void> {
  const cur = configDirOf(envGlobal());
  if (!cur) return;
  const next = remapConfigDir(cur, from, to);
  if (!next || !fs.existsSync(next)) return;
  const id = path.basename(path.dirname(next));
  await writeEnv(withAccount(envGlobal(), next, id));
  log.info(`Claude Code now uses account ${id} from the new folder.`);
}

/** The accounts folder setting changed: move every account to the new folder. */
async function onStoreChanged(from: string, fromSource: string): Promise<void> {
  const r = resolveStoreDir({ setting: cfg().get<string>('storeDir') || '' });
  try { fs.mkdirSync(r.dir, { recursive: true }); writePointer(r.dir); } catch (err) { log.warn(`Couldn't use ${r.dir}: ${(err as Error).message}`); }
  log.info(`Accounts folder changed (${r.source}).`);
  if (r.source === 'env' || fromSource === 'env' || !from || samePath(from, r.dir)) { refresh(); checkLogins().catch(() => {}); return; }
  await moveStore(from, r.dir);
}

async function moveStore(from: string, to: string): Promise<void> {
  let n = 0;
  try { n = listAccounts(from).length; } catch { /* old folder unreadable */ }
  if (!n) { refresh(); checkLogins().catch(() => {}); return; }
  // Two windows of one app both see the setting change: only one moves.
  const lock = path.join(from, 'move.lock');
  const take = () => { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); };
  try { take(); } catch {
    let stale = false; try { stale = Date.now() - fs.statSync(lock).mtimeMs > 10 * 60000; } catch { /* gone */ }
    if (!stale) { log.info('Another window is moving the accounts.'); setTimeout(refresh, 3000); return; }
    try { fs.unlinkSync(lock); take(); } catch { setTimeout(refresh, 3000); return; }
  }
  let res: ReturnType<typeof moveAccounts>;
  try {
    res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Moving ${n} Claude account${n === 1 ? '' : 's'} to ${to}…` },
      async () => moveAccounts(from, to));
  } catch (e) {
    vscode.window.showErrorMessage(`Couldn't move the accounts: ${(e as Error).message}`);
    return;
  } finally { try { fs.unlinkSync(lock); } catch { /* gone */ } }
  log.info(`Moved ${res.moved.length} account(s); ${res.skipped.length} stayed; ${res.leftovers.length} old copies still in use.`);
  if (res.leftovers.length) {
    const list = new Set(ctx.globalState.get<string[]>(sk('leftoverStores'), [])); list.add(from);
    await ctx.globalState.update(sk('leftoverStores'), [...list]);
  }
  await remapEnv(from, to);
  refresh();
  for (const s of res.skipped) log.warn(`Account ${s.id} stayed in the old folder: ${s.reason}`);
  if (res.skipped.length) {
    vscode.window.showWarningMessage(`${res.skipped.length} account${res.skipped.length === 1 ? '' : 's'} stayed in ${from}: ${res.skipped.map(s => s.reason).filter((v, i, a) => a.indexOf(v) === i).join('; ')}.`, 'Show log')
      .then(p => { if (p) log.show(); });
  }
  if (!res.moved.length) return;
  // Logins move with their folders on Windows and Linux; macOS ties them to the old path.
  const ids = new Set(res.moved.map(m => m.id));
  await checkLogins(accounts.filter(a => a.stored && ids.has(a.stored.id)));
  const out = accounts.filter(a => a.stored && ids.has(a.stored.id) && a.login === 'signedOut');
  const msg = `Moved ${res.moved.length} Claude account${res.moved.length === 1 ? '' : 's'} to ${to}.` +
    (out.length ? ` ${out.length} need${out.length === 1 ? 's' : ''} to sign in again there${process.platform === 'darwin' ? ' (macOS ties Claude logins to the folder)' : ''}.` : ' All still signed in.') +
    (res.leftovers.length ? ' Some old files were still in use; they\'ll be removed later.' : '');
  if (!out.length) { vscode.window.showInformationMessage(msg); return; }
  const pick = await vscode.window.showWarningMessage(msg, 'Sign in now');
  if (pick) await signInQueue(out);
}

/** Sign in several accounts one after another; stops at the first cancel. */
async function signInQueue(list: Acct[]): Promise<void> {
  for (const a of list) {
    if (!(await signIn(a))) {
      const left = list.length - list.indexOf(a) - 1;
      if (left) vscode.window.showInformationMessage(`${left} more account${left === 1 ? '' : 's'} still need${left === 1 ? 's' : ''} to sign in: use Sign in again in the account list.`);
      return;
    }
  }
}

/** Another app moved the accounts out of the folder this app uses: follow them. */
async function followMove(from: string, to: string): Promise<void> {
  await remapEnv(from, to);
  await cfg().update('storeDir', to, vscode.ConfigurationTarget.Global);
  log.info('Followed a move of the accounts folder made in another app.');
  vscode.window.showInformationMessage(`Your Claude accounts were moved to ${to}. This app uses that folder now.`);
}

// ------------------------------------------------------------------ account actions

async function rename(a: Acct): Promise<void> {
  const label = await vscode.window.showInputBox({ title: 'Rename account', value: a.label, validateInput: v => v.trim() ? null : 'Enter a name' });
  if (!label) return;
  updateEntry(a.stored, { label: label.trim() });
  refresh();
}

async function remove(a: Acct, confirmed = false): Promise<void> {
  const detail = a.kind === 'own'
    ? 'Its Claude login is deleted from this PC, for every app that uses this accounts folder. Your conversations and projects stay.'
    : a.kind === 'normal' ? 'Only the entry goes. Your normal sign-in stays signed in, and "Use my normal sign-in" still reaches it.'
    : 'Only the entry goes. The login stays where it is.';
  if (!confirmed) {
    const pick = await vscode.window.showWarningMessage(`Remove ${a.label}?`, { modal: true, detail }, 'Remove');
    if (pick !== 'Remove') return;
  }
  if (a.kind !== 'normal' && currentAcct()?.key === a.key) {
    await writeEnv(withoutAccount(envGlobal()));
    vscode.window.showInformationMessage(`${a.label} was in use: new Claude sessions use your normal sign-in now.`);
  }
  const bin = binary();
  if (a.kind === 'own' && bin) await logout(bin, a.configDir);
  try { removeAccount(a.stored); } catch (e) { vscode.window.showErrorMessage(`Couldn't remove it completely: ${(e as Error).message}`); }
  statuses.delete(a.key);
  log.info(`Removed account ${a.markerId}.`);
  refresh();
}

// ------------------------------------------------------------------ commands

type Item = vscode.QuickPickItem & { acct?: Acct; run?: () => Promise<void> };
const BTN_SIGNIN: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('sign-in'), tooltip: 'Sign in again' };
const BTN_RENAME: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('edit'), tooltip: 'Rename' };
const BTN_REMOVE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('trash'), tooltip: 'Remove' };

function items(): Item[] {
  const cur = currentAcct();
  const best = pickBest(accounts);
  const out: Item[] = [];
  const gw = gateway();
  if (gw) {
    out.push({ label: `$(warning) Switching is off: a gateway is set${gw.host ? ` (${gw.host})` : ''}`, detail: `${gatewayText(gw)}. Pick this to see how to fix it.`, run: async () => { await blockedByGateway(); } });
    out.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
  }
  for (const a of accounts) {
    const isCur = !!cur && cur.key === a.key;
    const icon = a.login === 'signedOut' ? '$(circle-slash) ' : isCur ? '$(check) ' : best && best.key === a.key ? '$(star) ' : '$(account) ';
    const bits: string[] = [];
    if (kindText(a)) bits.push(kindText(a));
    if (a.plan) bits.push(a.plan);
    const su = shownUsage(a);
    if (su && a.login !== 'signedOut') bits.push(`5h ${pctText(su.fiveHour)}${su.fiveHourResetsAt && su.fiveHourResetsAt > Date.now() ? ` (${left(su.fiveHourResetsAt)})` : ''} · week ${pctText(su.sevenDay)}`);
    else if (a.usage?.error === 'expired' && a.login !== 'signedOut') bits.push('usage after next use');
    if (best && best.key === a.key) bits.push('best');
    const lt = loginText(a);
    if (a.login === 'signedOut') bits.push('Signed out: use the sign-in button');
    else {
      if (lt) bits.push(lt);
      else if (a.login === 'ok' && a.status?.loginExpiresAt) bits.push(`login valid until ${when(a.status.loginExpiresAt)}`);
      else if (a.login === 'unknown') bits.push('login not checked yet');
    }
    const buttons: vscode.QuickInputButton[] = [];
    if (a.login !== 'ok') buttons.push(BTN_SIGNIN);
    buttons.push(BTN_RENAME, BTN_REMOVE);
    out.push({ label: `${icon}${a.label}`, description: [a.email, isCur ? '(current)' : ''].filter(Boolean).join(' '), detail: bits.join(' · '), buttons, acct: a });
  }
  if (accounts.length) out.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
  if (best && (!cur || best.key !== cur.key)) out.push({ label: '$(star) Use best account', description: best.label, run: cmdUseBest });
  out.push({ label: '$(add) Add account', description: 'sign in with Claude Code', run: async () => { await signIn(null); } });
  if (!hasNormal()) out.push({ label: `$(home) Use my normal sign-in${!configDirOf(envValue()) ? ' (current)' : ''}`, description: normalEmail() || '', run: cmdUseNormal });
  out.push({ label: '$(refresh) Check logins now', run: cmdCheck });
  out.push({ label: '$(folder) Accounts folder…', description: storeDir, run: cmdChooseFolder });
  if (accounts.length) out.push({ label: '$(trash) Remove account…', description: 'choose accounts to remove', run: cmdRemove });
  out.push({ label: '$(cloud-download) Check for updates', description: `version ${myVersion()}`, run: () => checkForUpdates(true) });
  return out;
}

async function cmdSwitch(): Promise<void> {
  if (!guard()) return;
  refresh();
  const qp = vscode.window.createQuickPick<Item>();
  const h = host();
  qp.title = `Claude account for new Claude Code sessions${h ? ` (${h})` : ''}`;
  qp.matchOnDescription = true; qp.matchOnDetail = true;
  qp.items = items();
  qp.onDidTriggerItemButton(async e => {
    const a = e.item.acct; if (!a) return;
    qp.hide();
    if (e.button === BTN_SIGNIN) await signIn(a);
    else if (e.button === BTN_RENAME) await rename(a);
    else if (e.button === BTN_REMOVE) await remove(a);
  });
  qp.onDidAccept(async () => {
    const it = qp.selectedItems[0];
    qp.hide();
    if (it?.acct) await switchTo(it.acct);
    else if (it?.run) await it.run();
  });
  qp.onDidHide(() => qp.dispose());
  qp.show();
}

/** Pick one or more accounts and remove them. */
async function cmdRemove(): Promise<void> {
  if (!guard()) return;
  refresh();
  if (!accounts.length) { toast('There are no accounts to remove.'); return; }
  const cur = currentAcct();
  const picks = await vscode.window.showQuickPick(accounts.map(a => ({
    label: a.label, description: [a.email, cur?.key === a.key ? '(current)' : ''].filter(Boolean).join(' '),
    detail: a.kind === 'own' ? 'Its login is deleted from this PC.' : a.kind === 'normal' ? 'Only the entry goes; your normal sign-in stays signed in.' : 'Linked: only the entry goes; the login stays where it is.', acct: a,
  })), { title: 'Remove Claude accounts', canPickMany: true, placeHolder: 'Tick the accounts to remove' });
  if (!picks?.length) return;
  if (picks.length === 1) { await remove(picks[0].acct); return; }
  const owned = picks.filter(p => p.acct.kind === 'own').length;
  const pick = await vscode.window.showWarningMessage(`Remove ${picks.length} accounts?`, {
    modal: true,
    detail: (owned ? `The Claude logins of ${owned} of them are deleted from this PC, for every app that uses this accounts folder. ` : '') + 'Your conversations and projects stay.',
  }, 'Remove');
  if (pick !== 'Remove') return;
  for (const p of picks) await remove(p.acct, true);
}

async function cmdUseBest(): Promise<void> {
  if (!guard()) return;
  await checkUsage(undefined, 2 * 60000);
  const best = pickBest(accounts);
  if (!best) { vscode.window.showWarningMessage('No account has room left, or usage isn\'t known yet. Pick one with Switch account.'); return; }
  await switchTo(best);
}

async function cmdUseNormal(): Promise<void> {
  if (!guard()) return;
  if (configDirOf(envGlobal()) === undefined) { toast('Claude Code already uses your normal sign-in.'); return; }
  if (!(await writeEnv(withoutAccount(envGlobal())))) return;
  log.info('Switched to the normal sign-in.');
  refresh();
  const e = normalEmail();
  toast(`New Claude sessions will use your normal sign-in${e ? ` (${e})` : ''}.`);
}

async function cmdCheck(): Promise<void> {
  if (!guard()) return;
  if (!binary()) { vscode.window.showWarningMessage('Checking logins needs the Claude Code extension (anthropic.claude-code).'); return; }
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Checking Claude logins and usage' }, async () => { await checkLogins(); await checkUsage(); });
  const out = accounts.filter(a => a.login === 'signedOut').length;
  vscode.window.setStatusBarMessage(`✳ Checked ${accounts.length} Claude login${accounts.length === 1 ? '' : 's'}${out ? `, ${out} signed out` : ''}.`, 5000);
}

async function cmdChooseFolder(): Promise<void> {
  if (!guard()) return;
  const pick = await vscode.window.showOpenDialog({
    title: 'Folder for Claude accounts (shared by every app that points here)', canSelectFolders: true, canSelectFiles: false,
    canSelectMany: false, defaultUri: vscode.Uri.file(fs.existsSync(storeDir) ? storeDir : os.homedir()), openLabel: 'Use this folder',
  });
  if (!pick?.[0]) return;
  await setStoreDir(pick[0].fsPath);
}

async function setStoreDir(dir: string): Promise<void> {
  await cfg().update('storeDir', dir, vscode.ConfigurationTarget.Global);
  // onDidChangeConfiguration writes the pointer and refreshes.
}

// ------------------------------------------------------------------ adopting existing logins (INSTRUCTIONS.md 0.8)

/**
 * Once per app: add the login Claude Code already uses to the list. That is
 * the folder CLAUDE_CONFIG_DIR points at in the setting (a linked entry, by
 * reference) and the normal sign-in (an entry meaning "no override"). Only
 * logins that `claude auth status` says are signed in, and not already listed.
 */
async function adopt(): Promise<void> {
  if (ctx.globalState.get(sk('adopted.v1'))) return;
  const bin = binary();
  if (!bin) return; // no Claude extension yet: try again next start
  refresh();
  const added: string[] = [];
  const listed = (s: StatusFile) => !!s.email && accounts.some(a => a.email?.toLowerCase() === s.email!.toLowerCase());
  try {
    const cur = configDirOf(envGlobal());
    if (cur && !findAccount(accounts, cur) && fs.existsSync(cur)) {
      const s = await checkStatus(bin, cur);
      if (s.loggedIn && !listed(s)) {
        const st = createLinked(storeDir, `Account ${accounts.length + 1}`, cur);
        writeStatus(st, s); statuses.set(keyOf(st.resolvedConfigDir), s);
        added.push(st.label); refresh();
      }
    }
    if (!hasNormal()) {
      const s = await checkStatus(bin, null);
      if (s.loggedIn && !listed(s)) {
        const st = createNormal(storeDir);
        writeStatus(st, s); statuses.set(NORMAL_KEY, s);
        added.push(st.label); refresh();
      }
    }
  } catch (e) {
    log.warn(`Couldn't add the existing Claude login: ${(e as Error).message}`);
    return; // try again next start
  }
  await ctx.globalState.update(sk('adopted.v1'), true);
  if (!added.length) return;
  if (!readPointer()) { try { writePointer(storeDir); } catch { /* read-only home */ } }
  log.info(`Added ${added.length} existing Claude login(s) to the list.`);
  toast(`Added the Claude login${added.length === 1 ? '' : 's'} you already use: ${added.join(', ')}.`, 6000);
}

/** A fresh install with an empty folder: offer the folder another app uses (INSTRUCTIONS.md 0.2). */
async function offerPointer(): Promise<void> {
  if (storeSource === 'env' || accounts.some(a => a.stored)) return;
  const p = readPointer();
  if (!p || samePath(p, storeDir)) return;
  let n = 0;
  try { n = listAccounts(p).length; } catch { return; }
  if (!n) return;
  const key = `declinedStore:${p.toLowerCase()}`;
  if (ctx.globalState.get(sk(key))) return;
  const pick = await vscode.window.showInformationMessage(`Found ${n} account${n === 1 ? '' : 's'} in ${p}. Use them?`, 'Use them', 'Not now');
  if (pick === 'Use them') await setStoreDir(p);
  else if (pick === 'Not now') await ctx.globalState.update(sk(key), true);
}

// ------------------------------------------------------------------ updates from GitHub (INSTRUCTIONS.md 0.10)

const UPDATE_EVERY_MS = 24 * 3600000;
let updating = false;
const myVersion = () => String(ctx.extension.packageJSON.version || '0.0.0');

/** `manual`: from the menu or command; says when there is nothing new and ignores "skip". */
async function checkForUpdates(manual: boolean): Promise<void> {
  if (updating) { if (manual) toast('Already checking for updates.'); return; }
  updating = true;
  try {
    let rel: Release | null;
    try {
      rel = manual
        ? await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Checking for Claude Switcher updates…' }, () => latestRelease())
        : await latestRelease();
    } catch (e) {
      log.warn(`Update check failed: ${(e as Error).message}`);
      if (manual) vscode.window.showWarningMessage(`Couldn't check for updates: ${(e as Error).message}`);
      return;
    }
    await ctx.globalState.update(sk('updateCheckedAt'), Date.now());
    if (!rel || compareVersions(rel.version, myVersion()) <= 0) {
      log.info(`Update check: ${rel ? `latest is ${rel.version}` : 'no release yet'}; this is ${myVersion()}.`);
      if (manual) toast(`You have the latest version (${myVersion()}).`);
      return;
    }
    log.info(`Update available: ${rel.version} (this is ${myVersion()}).`);
    if (!manual && ctx.globalState.get(sk('skipVersion')) === rel.version) return;
    if (!manual && cfg().get<boolean>('autoUpdate', false)) { await installUpdate(rel); return; }
    const pick = await vscode.window.showInformationMessage(`Claude Switcher ${rel.version} is available (you have ${myVersion()}).`,
      'Update', 'Release notes', ...(manual ? [] : ['Skip this version']));
    if (pick === 'Update') await installUpdate(rel);
    else if (pick === 'Release notes') await vscode.env.openExternal(vscode.Uri.parse(rel.notesUrl));
    else if (pick === 'Skip this version') await ctx.globalState.update(sk('skipVersion'), rel.version);
  } finally { updating = false; }
}

async function installUpdate(rel: Release): Promise<void> {
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Updating Claude Switcher to ${rel.version}…` }, async () => {
      const file = await downloadVsix(rel, path.join(ctx.globalStorageUri.fsPath, 'updates'));
      await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file));
    });
  } catch (e) {
    log.error(`Update to ${rel.version} failed: ${(e as Error).message}`);
    const pick = await vscode.window.showErrorMessage(`Couldn't update Claude Switcher: ${(e as Error).message}`, 'Open releases');
    if (pick) await vscode.env.openExternal(vscode.Uri.parse(RELEASES_PAGE));
    return;
  }
  log.info(`Installed ${rel.version}; it runs after a reload.`);
  const pick = await vscode.window.showInformationMessage(`Claude Switcher ${rel.version} is installed. Reload to use it.`, 'Reload now');
  if (pick) await vscode.commands.executeCommand('workbench.action.reloadWindow');
}

/** At start: once a day at most, unless turned off. */
function scheduleUpdateCheck(): NodeJS.Timeout {
  return setTimeout(() => {
    if (wrongSide() || !cfg().get<boolean>('checkForUpdates', true)) return;
    const last = ctx.globalState.get<number>(sk('updateCheckedAt'), 0);
    if (Date.now() - last < UPDATE_EVERY_MS) return;
    checkForUpdates(false).catch(() => {});
  }, 30000);
}

// ------------------------------------------------------------------ links (<scheme>://claude-switcher-vscode.claude-switcher-vscode/...)

const uriHandler: vscode.UriHandler = {
  async handleUri(uri: vscode.Uri) {
    const q = new URLSearchParams(uri.query);
    const route = uri.path.replace(/^\/+/, '');
    log.info(`Link: /${route}`);
    if (!guard()) return;
    if (route === 'refresh') { refresh(); await checkLogins(); return; }
    if (route === 'switch') {
      refresh();
      const id = q.get('account') || '';
      const a = findById(accounts, id);
      if (!a) { vscode.window.showWarningMessage(`A link asked to switch to an account this app doesn't know (${id}).`); return; }
      await switchTo(a, true);
      return;
    }
    if (route === 'normal') { await cmdUseNormal(); return; }
    vscode.window.showWarningMessage(`Unknown Claude account link: /${route}`);
  },
};

// ------------------------------------------------------------------ lifecycle

export function activate(context: vscode.ExtensionContext): void {
  ctx = context;
  log = vscode.window.createOutputChannel('Claude Switcher', { log: true });
  status = vscode.window.createStatusBarItem('claudeSwitcher.status', vscode.StatusBarAlignment.Right, 100);
  status.name = 'Claude Switcher';
  status.command = 'claudeSwitcher.switchAccount';
  const poll = setInterval(refresh, POLL_MS);
  const checks = setInterval(() => { checkLogins().catch(() => {}); }, CHECK_EVERY_MS);
  const usageTimer = setInterval(usageTick, 60000);
  const updateTimer = scheduleUpdateCheck();
  context.subscriptions.push(
    log, status,
    { dispose: () => { clearInterval(poll); clearInterval(checks); clearInterval(usageTimer); clearTimeout(updateTimer); clearTimeout(debounce); while (watchers.length) watchers.pop()!.close(); } },
    vscode.commands.registerCommand('claudeSwitcher.switchAccount', cmdSwitch),
    vscode.commands.registerCommand('claudeSwitcher.addAccount', () => signIn(null)),
    vscode.commands.registerCommand('claudeSwitcher.removeAccount', cmdRemove),
    vscode.commands.registerCommand('claudeSwitcher.useBest', cmdUseBest),
    vscode.commands.registerCommand('claudeSwitcher.checkForUpdates', async () => { if (guard()) await checkForUpdates(true); }),
    vscode.commands.registerCommand('claudeSwitcher.useNormal', cmdUseNormal),
    vscode.commands.registerCommand('claudeSwitcher.checkLogins', cmdCheck),
    vscode.commands.registerCommand('claudeSwitcher.chooseFolder', cmdChooseFolder),
    vscode.commands.registerCommand('claudeSwitcher.showLog', () => log.show()),
    vscode.window.registerUriHandler(uriHandler),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (wrongSide()) return; // these settings are the remote side's
      if (e.affectsConfiguration('claudeSwitcher.storeDir')) {
        onStoreChanged(storeDir, storeSource).catch(err => log.error(`Moving accounts failed: ${(err as Error).message}`));
        return;
      }
      if (e.affectsConfiguration(`${ENV_SECTION}.${ENV_KEY}`) || e.affectsConfiguration('claudeSwitcher')) refresh();
    }),
  );
  refresh();
  if (wrongSide()) { log.info('Remote window, but installed only on this PC: accounts are off until it is installed on the remote side.'); return; }
  log.info(`${host() || 'Local'} (${process.platform}). Accounts folder source: ${storeSource}. ${accounts.length} account(s).`);
  // The folder offer first: adopting into this folder would hide it. A closed offer counts as answered.
  setTimeout(() => { offerPointer().catch(() => {}).then(adopt).catch(() => {}).then(() => checkLogins()).then(usageTick).catch(() => {}); }, 4000);
}

export function deactivate(): void { /* disposed through subscriptions */ }
