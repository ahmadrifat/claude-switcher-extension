# Claude Switcher ↔ VS Code extension: integration guide

For whoever works on the **Claude Switcher** desktop app (`<switcher repo>`). It describes how the extension **Claude Switcher for VS Code** (`claude-switcher-vscode.claude-switcher-vscode`, source in https://github.com/ahmadrifat/claude-switcher-extension, version 0.7.0) keeps logins, and how the switcher can give it accounts, ask it to switch, and install it.

Everything here is implemented and tested in the extension unless marked **(proposal)**.

> **Since 0.4.0 the extension is independent of the switcher app.** It no longer reads the switcher's data folder (`accounts.json`, `usage-state.json`, `switch-state.json`), shows no usage and no best account, and never starts the switcher. The switcher reaches it only through the store (sections 2 to 4) and links (section 5). The design behind it is section 0 of `ClaudeSwitcherExt/INSTRUCTIONS.md`.

---

## 1. Ground rules

1. **Share logins by reference, never copy them.** A login is a Claude Code config folder (`CLAUDE_CONFIG_DIR`). Claude Code renews logins by itself; two copies of the same login renew independently and log each other out. So the switcher tells the extension *where* an account's folder is. It never copies `.credentials.json` or `.claude.json` anywhere.
2. **Neither app reads login files.** To learn whether a folder is signed in, run Claude Code: `CLAUDE_CONFIG_DIR=<folder> claude auth status --json` (section 6).
3. **One writer for the editor setting.** Once the extension is installed in an editor, only the extension writes `claudeCode.environmentVariables` there. The switcher asks it to switch (section 5) instead of editing `settings.json`.
4. All JSON files are written atomically: write `<file>.<pid>.<random>.tmp`, then rename over the target.
5. macOS: Claude Code keeps the login in the Keychain, tied to the config folder's **path**, not inside the folder. Moving or renaming an account folder there means signing in again. Unverified on a Mac; treat paths as permanent.

---

## 2. Where the extension keeps accounts (the store)

The store folder is resolved per app in this order:

1. environment variable `CLAUDE_SWITCHER_EXT_HOME`;
2. the editor setting `claudeSwitcher.storeDir` (machine scope, in that editor's user `settings.json`; `~`, `%VAR%`, `$VAR`, `${VAR}` are expanded);
3. default `~/.claude-switcher-ext` (all OSes).

**Pointer file** `~/.claude-switcher-ext.json` = `{ "storeDir": "<absolute path>" }`. The extension writes it whenever a folder is chosen in any editor, and when it creates the first account. A fresh install that finds no accounts in its own folder, while the pointer names a folder that has some, asks *"Found N accounts in <folder>. Use them?"*.

**When the user changes the folder in an editor, the accounts move with it.** Every `accounts/<id>` is moved to the new folder (renamed on the same disk, copied without following links and then deleted across disks). The old folder keeps a `moved.json` = `{ "movedTo": "<new folder>", "at": <ms>, "ids": [...], "leftovers": [...] }`. Editors still pointed at the old folder follow it by themselves. **The switcher should do the same:** if the store it resolves has no accounts but has a `moved.json`, use `movedTo`. Entries the switcher wrote move too: they are linked entries, so only `account.json` moves, and the switcher's own folders are never touched. Re-resolve the store before every write, and never write into a folder that has `moved.json` and no accounts. On macOS, moved accounts the extension owns sign in again in their new place.

**How the switcher should find the store:** `CLAUDE_SWITCHER_EXT_HOME` if set, else the pointer file, else the default. To be exact for one editor, read `claudeSwitcher.storeDir` from that editor's user `settings.json` (`lib/ides.js` already locates those files, portable installs included).

---

## 3. Store layout

```
<store>/
  accounts/<id>/account.json      the entry
  accounts/<id>/claude-config/    CLAUDE_CONFIG_DIR of an account the extension owns
  accounts/<id>/status.json       last login check (any app may write it)
  accounts/<id>/usage.json        last usage check (any app may write it)
  moved.json                      only in a folder the accounts were moved out of (section 2)
  move.lock                       only while a move runs: don't write entries then
```

- `<id>` must match `^[a-z0-9-]{1,64}$` and equal the `id` inside `account.json`; other folders are ignored. The extension uses 8 hex digits. **Entries made by the switcher use `switcher-<switcherAccountId>`.**
- There is no index file: the list is `accounts/*/account.json`. The extension watches `<store>/accounts` (debounced) and polls every 60 s, so a new entry appears in every open editor within seconds.

### `account.json` (version 1)

```json
{
  "version": 1,
  "id": "switcher-1a2b3c4d",
  "label": "Work",
  "createdAt": 1797452000000,
  "updatedAt": 1797452000000,
  "configDir": "C:\\Users\\me\\.claude-switcher\\accounts\\1a2b3c4d\\claude-config",
  "source": "claude-switcher",
  "temporary": false,
  "expiresAt": null
}
```

| Field | Meaning |
|---|---|
| `configDir` | `null`: the login is in `<store>/accounts/<id>/claude-config` and the **extension owns it**. It may log out and delete it when the user removes the account. An **absolute path**: a **linked** account. The login lives there; the extension never deletes or changes that folder, and *Remove* only deletes the entry. |
| `source` | `"extension"` or `"claude-switcher"`. Entries from the switcher use `"claude-switcher"`; their `label` overrides the switcher's own label in the extension's list. |
| `temporary`, `expiresAt` | With `temporary: true` and `expiresAt` (ms epoch) in the past, the extension ignores the entry. |
| `label` | Shown in the editor. The user can rename entries from the editor (this rewrites `label` and `updatedAt`). |

### `status.json`

```json
{ "checkedAt": 1797452000000, "loggedIn": true, "loginExpiresAt": 1799262000000, "plan": "Pro", "email": "me@example.com" }
```
`checkedAt`/`loginExpiresAt` are ms epoch. Written by whichever app checked last; readers keep the newest. `email` is for display only; never log it.

### `usage.json`

```json
{ "checkedAt": 1797700000000, "fiveHour": 33, "fiveHourResetsAt": 1797711600000, "sevenDay": 37.4, "sevenDayResetsAt": 1797930000000 }
```
Percentages used (0 to 100) and ms epoch reset times; `error` is set when the check failed. Readers keep the newest. The switcher may write its own usage here for accounts it knows, which saves the editors a request. No secrets.

### What an account folder the extension owns looks like

The same as the switcher's: `projects, todos, file-history, plans, agents, commands, skills, plugins` are links to `~/.claude/<name>` (junctions on Windows, symlinks elsewhere); `CLAUDE.md` is a hard link; `settings.json` is a copy of `~/.claude/settings.json`, refreshed when that file is newer. Delete such folders only by removing links **as links** (never following them).

---

## 4. Giving the extension your accounts

### 4.1 Permanent (recommended): one linked entry per switcher account

For each switcher account signed in to Claude Code, write
`<store>/accounts/switcher-<id>/account.json` with `configDir` = `<switcherData>/accounts/<id>/claude-config`, `source: "claude-switcher"`, and the label to show. Update `label`/`updatedAt` when the user renames it in the switcher. When the account is removed from the switcher, delete `account.json` and `status.json` in that entry folder, then the folder itself if empty.

These entries are the **only** way switcher accounts appear in editors: the extension doesn't read the switcher's files. Two entries pointing at the same folder are shown once. In the editor they are *linked* accounts: Rename changes only the entry's label, and Remove deletes only the entry, never the switcher's folder.

### 4.2 Temporary

Same entry with `"temporary": true, "expiresAt": <now + 24 h>`. Refresh `expiresAt` while the switcher runs (say hourly) and delete the entry on quit. If the switcher crashes, the extension stops listing the account once `expiresAt` passes. Use this when the user wants editors to see switcher accounts only while the switcher is running.

### 4.3 Same account in both places

The same Claude account can have a login in a switcher folder **and** in an extension-owned folder. Those are two independent logins (two sign-ins); both stay valid and don't interfere. The extension then lists two accounts.

To tell them apart, run `claude auth status --json` in both folders and compare `email` and `storedLoginOrganizationUuid`. Never compare by reading login files.

What the switcher can offer the user **(proposal: switcher-side UI)**:
- **Keep both**: nothing to do.
- **Use the switcher's login everywhere**: write the linked entry (4.1); then, after the user confirms, remove the extension's own copy. Run `claude auth logout` with `CLAUDE_CONFIG_DIR` set to that folder, then delete `<store>/accounts/<ownId>` without following links. If an editor was using it, ask that editor to switch first (section 5).
- **Use the extension's login in the switcher**: the switcher would need to support an account whose config folder is outside its data folder (an `externalConfigDir` on its account). The extension needs nothing for this.
- **Refreshing an expired login** is always a new sign-in through Claude Code in that folder (the switcher's *Sign in to Claude Code*, or the extension's *Sign in again*). Every app pointing at the folder sees the new login at once. Never copy a fresh login over an old one.

---

### 4.4 The normal-sign-in entry

`accounts/normal/account.json` with `"normal": true` and `"configDir": null` stands for "no override" (Claude Code's default login). Don't create other entries with the id `normal`; treat it as read-only. It has no claude-config folder.

## 5. Asking the extension to switch (instead of writing `settings.json`)

The extension registers a URI handler. Open, in the target editor:

```
<scheme>://claude-switcher-vscode.claude-switcher-vscode/switch?account=<id>
<scheme>://claude-switcher-vscode.claude-switcher-vscode/normal
<scheme>://claude-switcher-vscode.claude-switcher-vscode/refresh
```

- `<scheme>` is the editor's `urlProtocol` from its `resources/app/product.json`: `vscode` for VS Code, `vscode-insiders`, `cursor`, `windsurf`, etc. Read it from product.json rather than hard-coding it.
- `account` is the entry id in the store (for switcher entries: `switcher-<id>`).
- `/switch` checks the login first. If it's signed out, the extension offers *Sign in again* instead of switching. Otherwise it writes `CLAUDE_CONFIG_DIR` + `CLAUDE_SWITCHER_VSCODE=<id>` and confirms in its status bar. `/normal` removes both. `/refresh` re-reads the store and re-checks logins.
- Open it with `shell.openExternal(uri)` (Electron), which passes the URI as one value with no shell string. VS Code may ask the user once to allow the extension to open the link. If the editor isn't running, this starts it.
- **Login to IDE today:** when the extension is installed in that editor, use `/switch` instead of editing `settings.json`. If it isn't installed and you still write the setting, always write **both** variables, `CLAUDE_CONFIG_DIR` and `CLAUDE_SWITCHER_VSCODE=<same account id>`. On 2026-12-17 the user's settings had `CLAUDE_CONFIG_DIR` pointing at `1a2b3c4d` while `CLAUDE_SWITCHER_VSCODE` still said `5e6f7a8b`: only one of the two had been updated.

---

## 6. Checking a login without reading it

```
CLAUDE_CONFIG_DIR=<folder>  claude auth status --json
```
Verified with Claude Code 2.1.348 on 2026-12-17. Keys: `loggedIn`, `authMethod`, `apiProvider`, `loginExpiresAt` (ISO string or null), `email`, `orgId`, `orgName`, `subscriptionType`, `planTier`, `storedClaudeAiLogin`, `storedLoginOrganizationUuid`, `projectsDirectory`, `configDirectory`.

Remove `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY` and `CLAUDE_CODE_USE_BEDROCK/VERTEX/FOUNDRY` from the environment first, or it reports the gateway instead of the stored login. The extension uses the `claude` bundled with the Claude extension: `<editor extensions>/anthropic.claude-code-*/resources/native-binary/claude(.exe)`.

It is probably a local check: a login revoked on the server can still read `loggedIn: true` until a request fails.

---

## 7. Installing the extension into editors

- Ship `claude-switcher-vscode-<version>.vsix` in the switcher's `extraResources`.
- Install with the editor's own CLI, passing paths as separate arguments (no shell string): `<editor>/bin/<cli>.cmd --install-extension <vsix> --force`. The CLI name is `applicationName` in that editor's `product.json` (`code`, `cursor`, `windsurf`, ...). A portable editor's CLI installs into its own `data/extensions`.
- Check if it's installed: `<cli> --list-extensions --show-versions` contains `claude-switcher-vscode.claude-switcher-vscode@<version>`.
- An editor that's already open keeps running the old version until its window reloads (or a new window opens). Tell the user.
- The extension needs the Claude Code extension (`anthropic.claude-code`) in the same editor for signing in and login checks; switching works without it.

---

## 8. Quick reference for the switcher

| Switcher wants to... | Do this |
|---|---|
| Show its accounts in every editor | Write `accounts/switcher-<id>/account.json` with `configDir` = its folder (4.1) |
| Show them only while running | Same, with `temporary` + `expiresAt`, refreshed; delete on quit (4.2) |
| Switch an editor to an account | Open `<scheme>://claude-switcher-vscode.claude-switcher-vscode/switch?account=switcher-<id>` (5) |
| Return an editor to the normal sign-in | `.../normal` |
| Make editors re-check logins now | `.../refresh` |
| Know if a folder is signed in | `claude auth status --json` with `CLAUDE_CONFIG_DIR` (6) |
| Find the store | `CLAUDE_SWITCHER_EXT_HOME` → `~/.claude-switcher-ext.json` → `~/.claude-switcher-ext`; an empty folder with `moved.json` → its `movedTo` (2) |
| Install the extension | Editor CLI `--install-extension <vsix> --force` (7) |
| Never | Copy login files, read tokens, delete a folder an entry only links to, or edit `claudeCode.environmentVariables` in an editor where the extension is installed |
