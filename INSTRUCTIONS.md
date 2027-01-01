# Claude Switcher for VS Code: build instructions

A VS Code extension that switches which Claude account the official Claude Code extension for VS Code (`anthropic.claude-code`) uses, by reusing the accounts the **Claude Switcher** tray app already keeps signed in.

The extension is a companion to Claude Switcher (repo: https://github.com/ahmadrifat/claude-switcher, source in `<switcher repo>`). It does not sign in to anything itself and holds no credentials.

> **2026-12-17: the extension became standalone.** Section 0 below is the current design. Where it conflicts with sections 1 to 10 (written for the companion-only v1), section 0 wins. The integration contract for the switcher app is in [docs/SWITCHER-INTEGRATION.md](docs/SWITCHER-INTEGRATION.md).

---

## 0. Standalone design (current)

### 0.1 What changed
The extension keeps its own accounts and can add logins itself, in any VS Code-based app (VS Code, Cursor, Windsurf, Antigravity, Devin...), on Windows, macOS and Linux. **Since 0.4.0 (2026-12-17) it is completely independent of the Claude Switcher app**: it never reads the switcher's data folder and never starts it. Since 0.6.0 it reads plan usage itself (0.9), so usage in the status bar and *Use best account* are back, without the switcher (sections 5 to 7 still don't apply). Other tools, the switcher included, can only add entries to the store and send links (integration doc).

### 0.2 The account store
- One folder holds every login: the **store**. Default `~/.claude-switcher-ext` on every OS (a dot-folder in the home folder, not AppData/Library: on Windows, apps started from inside the Claude desktop app get their AppData writes silently redirected).
- Where it is, in order:
  1. environment variable `CLAUDE_SWITCHER_EXT_HOME`, if set (override for special setups; GUI apps on macOS/Linux often don't see shell variables, so it is never the main mechanism);
  2. the setting `claudeSwitcher.storeDir` in this app (machine scope: never synced between PCs, so a `D:\...` path can't reach a Mac);
  3. the default `~/.claude-switcher-ext`.
  `~`, `%VAR%` and `$VAR`/`${VAR}` in the setting are expanded by the extension.
- **Pointer file** `~/.claude-switcher-ext.json` = `{ "storeDir": "<absolute path>" }`. Written whenever the folder is chosen in any app. A fresh install that finds no accounts in its own folder, while the pointer names another folder that has accounts, asks: **"Found 2 accounts in D:\Claude\claude-switcher-ext. Use them?"** (Use them / Not now). *Use them* sets this app's setting. *Not now* is remembered for that folder.
- Changing the folder needs no window reload. The setting's default value is `~/.claude-switcher-ext` (shown in Settings).
- **Changing the folder moves every account to the new folder** (decided 2026-12-17):
  - same disk: each `accounts/<id>` is renamed (links and hard links stay as they are); another disk, or a folder in use: copied without following links (links recreated with the same targets, `CLAUDE.md` hard-linked again), then the old copy deleted; what can't be deleted yet (files in use) is retried later;
  - an id already in the new folder stays in the old one (reported); a new folder inside the old one is refused;
  - linked entries move as entries; the folder they point to is not touched;
  - if the account in use was in the old folder, `CLAUDE_CONFIG_DIR` is pointed at its new place;
  - every moved login is then checked; accounts that read as signed out (expected on macOS, where the Keychain ties logins to the old path) get *Sign in now*, which signs them in one after another in the new folder;
  - the old folder gets `moved.json` = `{ movedTo, at, ids, leftovers }`; an app still pointed at an empty folder with `moved.json` follows: it sets its own setting to `movedTo` and remaps its account in use. Moving accounts into a folder deletes that folder's own `moved.json`;
  - two windows of one app both see the setting change: `move.lock` (created exclusively, stale after 10 min) lets only one of them move.
- Recommended places: a local disk. Not OneDrive/Dropbox/iCloud/network folders (logins would sync to other machines; sync tools break the links below). Shared history needs links: NTFS on Windows, any normal macOS/Linux disk; not FAT/exFAT.

### 0.3 Layout (one subfolder per account, no shared index)
```
<store>/
  accounts/<id>/account.json      account entry (small, written atomically: temp file + rename)
  accounts/<id>/claude-config/    CLAUDE_CONFIG_DIR of an account the extension owns
  accounts/<id>/status.json       last `claude auth status` result, shared with other apps
  accounts/<id>/usage.json        last usage check (percentages and reset times only), shared with other apps
  moved.json                      only in a folder the accounts were moved out of (0.2)
  move.lock                       only while a move runs
```
- `<id>`: `[a-z0-9-]{1,64}`. The extension uses 8 hex digits; entries added by the switcher use `switcher-<switcherId>`.
- Listing accounts = reading `accounts/*/account.json`. Two apps adding accounts at once each create their own folder, so nothing is overwritten. Every app watches the folder (debounced `fs.watch` + 60 s poll): an account added in one app shows up in the others within seconds.
- `account.json` (version 1):
  ```json
  { "version": 1, "id": "3fa2c1d0", "label": "Work", "createdAt": 0, "updatedAt": 0,
    "configDir": null, "source": "extension", "temporary": false, "expiresAt": null }
  ```
  - `configDir` null = the account's own `claude-config` next to it (owned: the extension may delete it). An absolute path = a **linked** account: the login lives elsewhere (e.g. in the switcher's data) and the extension never deletes or changes that folder.
  - `source`: `"extension"` or `"claude-switcher"`. `temporary` + `expiresAt` (ms): entry ignored after that time.
- A new owned account's `claude-config` gets the same sharing as the switcher's: `projects, todos, file-history, plans, agents, commands, skills, plugins` are links (junctions on Windows, symlinks elsewhere) to `~/.claude/<name>`; `CLAUDE.md` is a hard link; `settings.json` is a copy of `~/.claude/settings.json`, refreshed when that file is newer. So every account sees the same projects, history and settings.
- Removing an owned account: `claude auth logout` in its folder, then delete the folder, removing links as links (never following them).

### 0.4 Logins (same method and screen as the Claude extension)
- The Claude extension has no login command; it shows its own sign-in screen in its panel whenever the config folder in use has no login. **Add account** uses exactly that:
  1. make the account folder; 2. point `CLAUDE_CONFIG_DIR` at it; 3. open the Claude panel (`claude-vscode.editor.open`); 4. Claude shows its sign-in screen (Claude.ai or Console, then the browser); 5. the extension sees the login through `claude auth status` and names the account; 6. on Cancel or after 10 minutes without a login: switch back to the previous account and delete the empty folder.
- If `claudeCode.disableLoginPrompt` is true, that screen is hidden: ask before turning it off; the alternative is `claude auth login` in a terminal (same browser sign-in, as a command).
- **Sign in again** (expired account): the same flow on the account's existing folder.
- macOS: the login is kept in the Keychain, tied to the folder's path, not in the folder. Each editor's `claude` may ask once for Keychain access (Always Allow). Moving the store on a Mac probably means signing in again (unverified on a Mac).
- **Never** copy login files between folders: logins renew themselves and the copies would log each other out.

### 0.5 Checking logins and expiry
- `CLAUDE_CONFIG_DIR=<folder> claude auth status --json`, using the `claude` bundled with the Claude extension (`<ext>/resources/native-binary/claude[.exe]`), with gateway variables (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`) removed from its environment. Verified 2026-12-17 (2.1.348): returns `loggedIn`, `authMethod`, `loginExpiresAt` (ISO), `email`, `subscriptionType`, `planTier`, and more. The extension never opens a login file.
- When: at start, when the store changes, every 30 min, before switching to an account, during sign-in (every 3 s).
- States: **OK**; **expiring** (`loginExpiresAt` within 3 days: warning + Sign in again); **signed out** (`loggedIn` false or expiry passed: marked, skipped by Use best account; picking it offers Sign in again instead of switching); **unknown** (check failed or Claude extension missing).
- The account in use going signed out: status bar red, one notification with *Sign in again* / *Use best account*. Never switch silently.
- Limit: `auth status` is likely a local check; a login revoked on the server can still read as signed in until a request fails. Claude's panel then shows its sign-in screen itself, and the next check catches it.
- Account folders are never deleted on expiry.

### 0.6 Accounts from other tools
- Removed in 0.4.0: the extension no longer lists Claude Switcher's accounts from its data folder, and `claudeSwitcher.useSwitcherAccounts` / `claudeSwitcher.dataDir` / *Open Claude Switcher* / *Use best account* are gone.
- A tool that wants its accounts in the editor writes **linked entries** into the store (`configDir` = its folder). Two entries for one folder are shown once. Removing a linked account deletes only the entry.
- Switching from outside: the URI `<scheme>://claude-switcher-vscode.claude-switcher-vscode/switch?account=<store id>` (also `/normal`, `/refresh`).
- **Remove account…** (list item and command): tick one or more accounts; one confirmation; owned accounts are logged out and their folders deleted (links removed as links); the account in use is switched back to the normal sign-in first.

### 0.8 Adopting the login already in use (0.5.0, 2026-12-17)
- Once per app (globalState `adopted.v1`, set only after a run with the Claude extension present), after the "Found N accounts" offer is answered or closed, the extension adds:
  1. the folder `CLAUDE_CONFIG_DIR` points at in the user setting, if it exists, isn't listed, and `claude auth status` says signed in: a **linked** entry (`configDir` = that folder, label `Account N`);
  2. the **normal sign-in**, if signed in: the entry `accounts/normal/account.json` with `"normal": true`, `configDir: null`. The fixed id means two apps adopting at once make one entry.
- Either is skipped when an account with the same email is already listed (from its last check).
- The normal entry means "no override": switching to it removes `CLAUDE_CONFIG_DIR`/`CLAUDE_SWITCHER_VSCODE` from the setting; its login check runs `claude auth status` with no override (the app's own `CLAUDE_CONFIG_DIR`, if it was started with one, else `~/.claude` + `~/.claude.json`). It is never linked as a folder: the normal sign-in keeps its account data in `~/.claude.json` (outside `~/.claude`), and macOS keys its Keychain login to "no override".
- Its key is `<normal>`, never a folder's, so an override pointing at `~/.claude` stays a separate account.
- Removing it deletes only the entry; it never logs out. "Use my normal sign-in" is shown only when no normal entry exists.
- Logins of the Claude desktop app are **not** adopted: it holds a claude.ai web session, not a Claude Code login, kept in its own encrypted browser storage. Reading it would mean decrypting another app's credentials (forbidden by 0.7), and Claude Code couldn't use it anyway.

### 0.9 Plan usage (0.6.0, 2026-12-20)
- The only standalone way to get usage: Claude Code's CLI has no usage command and caches none; the switcher's way needs claude.ai web sessions.
- `GET https://api.anthropic.com/api/oauth/usage` with `Authorization: Bearer <access token>` and `anthropic-beta: oauth-2025-04-20`. The answer has `five_hour` and `seven_day`, each `{ utilization (percent), resets_at (ISO) }`. Not a published API: it may change.
- The token comes from `<configDir>/.credentials.json` (`claudeAiOauth.accessToken`, `expiresAt`); for the normal sign-in, from the app's own `CLAUDE_CONFIG_DIR` or `~/.claude`. On macOS it comes from the Keychain: `security find-generic-password -s "Claude Code-credentials[-<sha256(configDir) first 8 hex>]" -w` (suffix only with an override; **unverified on a Mac**), falling back to the file.
- Safeguards: read in memory for one request, only to api.anthropic.com; never logged, stored, copied or written back; an expired token is skipped, never renewed (Claude Code renews it on its next run; renewing here would race it and log one of them out).
- Verified 2026-12-20: `claude auth status` doesn't renew an expired token, so an idle account's usage stays unknown until a Claude session uses it ("usage after next use"). The last numbers are kept, and a window whose reset time has passed counts as 0%.
- Cadence: the account in use every 5 minutes, the others every 30; skipped when `usage.json` (shared, written by any app) is newer than that. *Check logins now* checks usage too. A failed check keeps the last good numbers.
- Shown: status bar `✳ <label> · Pro · 5h 33% (2h 14m)`, yellow at 80%, red at 95% (higher of the two limits); tooltip lines for the 5-hour and weekly limits with reset times; usage on every account in the list.
- *Use best account*: signed in, numbers under 30 minutes old, both limits under 100%; the lowest higher limit wins.

### 0.10 Updates from GitHub (0.7.0, 2026-12-20)
- Repository: https://github.com/ahmadrifat/claude-switcher-extension (public: release downloads need no login).
- Check: `GET https://api.github.com/repos/ahmadrifat/claude-switcher-extension/releases/latest` (unauthenticated, 60 requests an hour per IP), 30 s after start, at most once a day (globalState `updateCheckedAt`), unless `claudeSwitcher.checkForUpdates` is off. Drafts and pre-releases are ignored.
- Only a `.vsix` whose download URL starts with `https://github.com/ahmadrifat/claude-switcher-extension/releases/download/` is used; the download must be a zip. It goes to the extension's global storage and is installed with `workbench.extensions.installExtension` (a file Uri), then a reload is offered.
- Asking is the default (Update / Release notes / Skip this version, remembered in globalState `skipVersion`); `claudeSwitcher.autoUpdate` installs without asking. *Check for updates* (list item and command) always asks and says when there's nothing newer.
- Releases: push a tag `vX.Y.Z`; `.github/workflows/release.yml` tests, packages and attaches the `.vsix`.

### 0.7 Rules for the standalone extension (replace section 4 where they differ)
- Writes only: VS Code settings (`claudeCode.environmentVariables` (our two variables), `claudeSwitcher.*`, and `claudeCode.disableLoginPrompt` only after asking), its store, the pointer file, and the `~/.claude` folders it links to when they don't exist yet (`projects`). Claude Code itself writes logins into account folders.
- Never copies, stores or logs login files or tokens, and never writes to them. One exception, decided 2026-12-20: the usage check (0.9) reads an account's access token in memory for a single request to `api.anthropic.com`. Emails only in the UI, never in logs.
- Never deletes a folder it doesn't own (linked and switcher accounts).
- Gateway check (section 9) blocks switching and signing in.
- Remote/WSL windows: 0.11.

### 0.11 Remote windows: WSL, SSH, containers (0.8.0)
- `extensionKind: ["workspace", "ui"]` (replaces section 8): VS Code runs the copy installed on the remote side, next to Claude Code, so the home folder, paths, links and `claude` binary are that machine's own. In a local window nothing changes.
- `claudeCode.environmentVariables` and `claudeSwitcher.storeDir` are machine-scoped, so VS Code reads and writes the remote machine's settings there. Each machine has its own store and logins; never share a store between Windows and WSL (junctions, absolute paths, and two systems renewing one login).
- `globalState` is shared by local and remote windows of an app: remote keys carry the machine and home folder (`host.ts` `stateKey`); local keys are unchanged.
- Installed only on the PC (running as a UI extension in a remote window, `wrongSide()`): it reads and writes nothing, and the status bar offers the remote install.

## 1. Goal and scope

**v1 (build this first)**
- Status bar item showing the account the Claude extension uses now, with its 5-hour and 7-day usage.
- Command and quick pick: **Claude Switcher: Switch account** lists the switcher's accounts (label, plan, usage, signed in or not, best one marked) and switches to the chosen one.
- **Use best account**: picks the account with the most headroom, same rule as the switcher.
- **Use my normal sign-in**: removes the override, so Claude Code uses `~/.claude` again.
- **Open Claude Switcher**: starts or shows the tray app.

**v2 (after v1 works)**
- Limit switching for VS Code sessions: when the switcher says an account must wrap up, offer (or do, per setting) a switch to the best account once the current reply ends. Details in section 7.

**Out of scope**
- Signing in. An account must be signed in to Claude Code from the switcher first (Accounts › *Sign in to Claude Code*). The extension only points to it.
- Swapping or copying credential files. Never touch `.credentials.json` (see section 4).
- Anything for the desktop app.

---

## 2. How accounts are stored (facts from the switcher)

### Data folder of the switcher
Resolved in this order (same rule as `switcher/lib/datadir.js` and the plugin's `common.js`; the extension must use the same rule):
1. Environment variable `CLAUDE_SWITCHER_HOME`, if set.
2. Pointer file `%USERPROFILE%\.claude-switcher.json`: `{ "dataDir": "<path>", "moveTo"?: "<path>" }`. Use `dataDir` (ignore `moveTo`: that move happens at the switcher's next start).
3. Default `%USERPROFILE%\.claude-switcher`.

If the folder or `accounts.json` doesn't exist, show "Claude Switcher isn't set up on this PC" with an Open/Download action (releases page).

### Files used (read only)
| File | What's in it |
|---|---|
| `<data>\accounts.json` | `{ accounts: [{ id, label, email, color, plan, name, signedIn, disabled?, ... }], activeId, ... }` |
| `<data>\accounts\<id>\claude-config\` | That account's **Claude Code config folder** (`CLAUDE_CONFIG_DIR`). |
| `<data>\accounts\<id>\claude-config\.claude.json` | `oauthAccount.emailAddress` = the Claude Code sign-in of this account. Signed in when `.credentials.json` exists there or `oauthAccount` is set. |
| `<data>\usage-state.json` | `{ usage: { <id>: { signedIn, email, plan, fiveHour, sevenDay (0-100), fiveHourResetsAt, sevenDayResetsAt (ms), updatedAt, limited, limitedUntil, samples:[{at,fiveHour,sevenDay}] } } }` written by the switcher about once a minute. |
| `<data>\switch-state.json` | `{ version, updatedAt, accounts: { <id>: { email, wrap, manual, wrapReason, wrapEpoch } }, emails: { <email>: <id> } }`. `wrap: true` = this account must wrap up. |
| `<data>\activity\<id>.json` | Heartbeat from the account-handoff plugin: `{ at, sessionId, cwd, via, switcher }`. |

Watch these files with `fs.watch` (debounced) plus a 60 s poll fallback; never write to them.

### Why each account can continue any project
Each `claude-config` folder holds that account's own login (`.credentials.json`, `.claude.json`) and settings, but its `projects`, `todos`, `file-history`, `plans`, `agents`, `commands`, `skills`, `plugins` folders are **junctions to `~/.claude`**, and `CLAUDE.md` is a hard link. So all accounts share conversations and history; a session started on one account can be resumed on another. The extension needs nothing extra for this.

`~/.claude` itself may be a junction to another drive (the switcher's *Claude project data* move); that's transparent.

---

## 3. The switching mechanism

Claude Code picks its config folder (and so its login) from the environment variable **`CLAUDE_CONFIG_DIR`**. Switching an account = making the Claude extension start its `claude` processes with `CLAUDE_CONFIG_DIR=<data>\accounts\<id>\claude-config`.

### Step 1: verify in the Claude extension (do this first)
The Claude extension isn't installed on the dev PC yet. Install `anthropic.claude-code`, then read its `package.json` (`%USERPROFILE%\.vscode\extensions\anthropic.claude-code-*\package.json`, `contributes.configuration`) and confirm:
- the setting that passes environment variables to the Claude process. Expected: **`claudeCode.environmentVariables`**, an array of `{ "name": "...", "value": "..." }`. Use the real name and shape you find.
- whether it applies to new sessions immediately, or needs the extension restarted (window reload).
- whether it has its own sign-in state outside `CLAUDE_CONFIG_DIR` (e.g. VS Code SecretStorage or `globalState`). If it does, the switch must also clear or bypass that; record what you find in this file.

Write the findings into section 9 before building further.

### Step 2: apply a switch
1. Update the env setting at **user (global) scope** (`ConfigurationTarget.Global`), merging: keep every other variable the user has there, replace only ours:
   - `CLAUDE_CONFIG_DIR` = the account's `claude-config` path.
   - `CLAUDE_SWITCHER_VSCODE` = the account id (marks sessions as started through this extension; see section 7).
2. If a workspace or folder setting overrides the user one, warn and offer to update that scope too (otherwise the switch silently doesn't apply).
3. Sessions already open keep their account. Tell the user, and offer **Reload window** (`workbench.action.reloadWindow`) so new sessions use the new account. Never reload without asking while a Claude reply may be running.
4. Confirm: after the next session starts, the account's `activity\<id>.json` heartbeat (if the plugin is installed) or `.claude.json` should show it. The status bar shows the account the setting points to.

**Use my normal sign-in** removes our two variables (and the whole setting if it becomes empty).

### Which account is in use now
Read the effective env setting: if `CLAUDE_CONFIG_DIR` points into `<data>\accounts\<id>\claude-config`, that's account `<id>`; if unset, it's the normal sign-in in `~/.claude` (show its email from `~/.claude.json` › `oauthAccount.emailAddress` if present, labelled "Normal sign-in"); any other path, show "Custom config folder".

Also honour a `CLAUDE_CONFIG_DIR` set in the VS Code process environment itself (`process.env`): show it, and note the setting overrides it.

---

## 4. Rules (do not break)

- **Never write** to: the switcher's files, any `claude-config` folder, `~/.claude`, `~/.claude.json`, or the desktop app's profile `%LOCALAPPDATA%\Claude-Data` (and `%APPDATA%\Claude`).
- **Never copy, move, read out or log** `.credentials.json` or tokens. Only test for the file's existence.
- **No emails or tokens in logs or telemetry.** Emails may be shown in the UI only. No telemetry at all.
- The only thing the extension changes is the Claude extension's env setting in VS Code settings.
- Don't kill processes. Restarting is the user's choice (Reload window).
- Windows paths may contain spaces; always pass paths as values, never through a shell string.

---

## 5. Choosing the best account

Port the rule from `switcher/lib/picker.js` (pure functions, unit tested in `switcher/test/picker.test.js`). Copy the file rather than re-deriving it. Main points:
- Defaults: `wrapAt 95`, `wrapMinutesLeft 10`, `excludeAt 90`, `minDwellMin 30`, `failCooldownMin 15`, `staleMin 20`.
- Plan weights: free 0.2, pro 1, max/max5 5, max20 20, team 1.25, enterprise 2.
- Skip accounts that are disabled, not signed in to Claude Code, `limited`, or at/above `excludeAt` in either window; usage older than `staleMin` counts as unknown.
- Score by headroom in both windows weighted by plan, and burn rate (minutes to limit from `samples`).

If `usage-state.json` is missing or stale, still allow manual switching; mark usage "unknown".

---

## 6. UI

- **Status bar** (right side): `✳ <label> · 5h 14% · 7d 63%`, coloured warning at ≥ 80, error at ≥ 95 or `wrap: true`. Click opens the quick pick. Tooltip: email, plan, reset times, "best account: X".
- **Quick pick** items: label and email; detail line with plan, both usage numbers, reset time; `$(star)` on the best; `$(check)` on the current; disabled entries (not signed in) explain why and offer *Open Claude Switcher*.
- **Commands** (prefix `Claude Switcher:`): Switch account, Use best account, Use my normal sign-in, Open Claude Switcher, Show log.
- **Settings** (`claudeSwitcher.*`):
  - `switchOnLimit`: `"ask"` (default) | `"auto"` | `"off"` (v2).
  - `dataDir`: optional override of the data folder (empty = same rule as the switcher).
- Keep text short and plain, in the switcher's tone ("Nothing is running on X, so there's nothing to hand off").

**Open Claude Switcher**: if installed, the Start menu app is "Claude Switcher" (per-user NSIS install, default `%LOCALAPPDATA%\Programs\Claude Switcher\Claude Switcher.exe`; check the uninstall registry key under `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall` for `InstallLocation`). Launch it with `child_process.spawn(exe, [], { detached: true })`; the switcher is single-instance, so a second start just shows the window.

---

## 7. v2: limit switching

How it works in the switcher today:
- The switcher polls usage and sets `switch-state.json › accounts.<id>.wrap = true` when an account nears its limit (or `manual: true` when the user clicks *Wrap up*).
- The **account-handoff** Claude Code plugin (installed at user scope, shipped in `switcher/plugin-marketplace/account-handoff`, v0.5.0) runs hooks inside every Claude Code session:
  - `PostToolUse` / `UserPromptSubmit` / `Stop` → `wrapup.js`: writes the heartbeat, and when its account has `wrap: true` tells Claude to write `HANDOFF.md` and stop. This only acts when `CLAUDE_SWITCHER_WINDOW` or `CLAUDE_SWITCHER_TASK` is set in the session's environment (sessions the switcher started).
  - `SessionStart` → `resume.js`: picks up `HANDOFF.md` on the next account.
- It knows the session's account from `CLAUDE_CONFIG_DIR` (its `multi-account.json` has `accountId`).

For VS Code:
1. The plugin must also act for sessions started with `CLAUDE_SWITCHER_VSCODE` set. That's a change in the **plugin** (in the switcher repo, bump to 0.6.0): treat `CLAUDE_SWITCHER_VSCODE` like `CLAUDE_SWITCHER_WINDOW` for the wrap-up instruction (Stop hook block), but not for blocking prompts. Ask before changing the switcher repo; it's a separate project.
2. The extension watches `switch-state.json`. When the current account gets `wrap: true`:
   - `ask`: notification "X is near its limit. Switch to Y (best)?" with *Switch and reload* / *Later*.
   - `auto`: wait until the account's heartbeat is quiet (no `activity` update for ~60 s, i.e. the reply finished and HANDOFF.md is written), then switch and reload.
3. After reload the user opens the same project and starts a session; the plugin's SessionStart hook resumes from `HANDOFF.md`.

---

## 8. Project setup

- TypeScript, `yo code` layout, `engines.vscode` ^1.90, no runtime dependencies if possible (Node `fs`, `path`, `os`, `child_process`).
- `extensionKind: ["workspace", "ui"]` since 0.8.0 (0.11).
- Activation: `onStartupFinished`.
- Publisher/name: `claude-switcher-vscode`, display name "Claude Switcher for VS Code". Author Ahmad Abdullah Rifat, MIT licence, "Not affiliated with Anthropic" in the README, same as the switcher.
- Package with `@vscode/vsce` (`vsce package`) into a `.vsix`; GitHub Actions like the switcher's (`ci.yml` tests on push, `release.yml` on tag `v*` builds and uploads the `.vsix` with `softprops/action-gh-release@v2`). Run `vsce package` with nothing that auto-publishes.
- Tests (`@vscode/test-electron` or plain node tests for the pure parts):
  - data-folder resolution (env, pointer, default),
  - reading accounts/usage (missing files, stale usage),
  - current-account detection from the env setting,
  - merging the env setting (keeps other variables; removes cleanly),
  - picker (copy the switcher's picker tests).

**Dev environment notes (this PC)**
- Processes started from inside the Claude desktop app run in its MSIX package: their writes to `%APPDATA%`/`%LOCALAPPDATA%` are redirected to `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\...`. Reads/writes via `\\localhost\C$\...` bypass that. Files in the home folder (`~/.claude-switcher`, `~/.vscode`) are not redirected.
- `gh` isn't installed; use git and the public GitHub API.

---

## 9. Findings to fill in (from section 3, step 1)

- Claude extension version checked: `anthropic.claude-code` 2.1.348 (win32-x64), engines `vscode ^1.94.0`. Checked 2026-12-16. The VS Code in use is **portable**: `D:\Tools\VSCode` (1.151.0), user data in `...\VSCode\data` (settings `data\user-data\User\settings.json`, extensions `data\extensions`); its copy of the Claude extension is byte-identical to the one checked.
- **Gateway in the user's settings (found 2026-12-16):** `claudeCode.environmentVariables` already holds `ANTHROPIC_BASE_URL` (a third-party gateway), `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_MODEL`, with `claudeCode.disableLoginPrompt: true`. An auth token in the env is used instead of the config folder's login, so switching `CLAUDE_CONFIG_DIR` alone does not change the account while these are set; and a custom base URL would send an account's login to that gateway. **Decided 2026-12-16:** switching is refused while any of these is set (in the setting or in VS Code's `process.env`): `ANTHROPIC_BASE_URL` not pointing to `api.anthropic.com`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`/`_VERTEX`/`_FOUNDRY`. The extension never removes or stores them (it holds no credentials); the user removes them. *Use my normal sign-in* stays allowed. Status bar shows `✳ Gateway · <host>` with a warning colour.
- Env setting name and shape: **`claudeCode.environmentVariables`**, array of `{ "name": string, "value": string }`, default `[]`, **`"scope": "machine"`**: it can only be set in user (global) settings (or remote machine settings), never per workspace/folder, so the "workspace overrides it" case in section 3 step 2.2 can't happen locally. Its reader also accepts an object map `{ NAME: value }`, so the extension must read both shapes but writes the array shape. On Windows `CLAUDE_CONFIG_DIR` is matched case-insensitively and is only used when its value is an absolute path; the last matching entry wins.
- Applies without reload? **Yes for new sessions.** The env is built fresh each time a `claude` process starts (`lo()` reads the setting), and the extension watches `claudeCode.environmentVariables`: when `CLAUDE_CONFIG_DIR` in it changes it logs "CLAUDE_CONFIG_DIR changed in the claudeCode.environmentVariables setting" and refreshes every webview (account, usage, config cache). Sessions that are already running keep their process and so their account until closed. A reload is therefore optional: offer it, don't require it. Its terminal mode (`useTerminal`) also passes `CLAUDE_CONFIG_DIR` from the setting, but ignores it when VS Code's own `process.env.CLAUDE_CONFIG_DIR` is set to a different folder.
- Own sign-in state outside `CLAUDE_CONFIG_DIR`? **No.** It uses no `SecretStorage` (`context.secrets` unused); `globalState` holds UI state only (session groups, filters, permission mode, notices). The login comes from the config folder alone, so nothing else needs clearing.

## 10. Done when

- With two signed-in switcher accounts, picking B in the quick pick, reloading, and starting a new Claude session in VS Code runs on B (check the email shown by `/status` in the Claude panel, or the heartbeat), and the same project's earlier conversations are still listed and resumable.
- *Use my normal sign-in* returns to the `~/.claude` login.
- Other env variables the user had in the setting are untouched.
- Nothing was written outside VS Code settings.
