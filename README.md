# Claude Switcher for VS Code

Keep several Claude accounts signed in and switch which one the Claude Code extension uses, in VS Code and other VS Code-based apps (Cursor, Windsurf, Antigravity, Devin...). It works on its own: no other app needed.

*Not affiliated with Anthropic.*

## Install

1. Download the latest `claude-switcher-vscode-<version>.vsix` from [Releases](https://github.com/ahmadrifat/claude-switcher-extension/releases).
2. In VS Code (or Cursor, Windsurf, Antigravity, Devin...): Extensions view → `...` menu → **Install from VSIX...**, and pick the file.

## Updates

About 30 seconds after the app starts, once a day, the extension checks this repository's releases. When there's a newer version it offers **Update**, **Release notes** and **Skip this version**; **Update** downloads the release's `.vsix` and installs it, then asks you to reload. **Check for updates** in the account list (or the command) checks now. Turn on `claudeSwitcher.autoUpdate` to install updates without asking, or turn off `claudeSwitcher.checkForUpdates` to stop the daily check. Only `.vsix` files attached to releases of this repository are ever installed.

## Use it

- **Status bar**: `✳ <account> · Pro`, the account Claude Code uses now. Yellow when its login expires within 3 days, red when it's signed out. Click it to open the account list.
- **Account list**: every account with its plan and login state; ✓ marks the one in use. Point at an account (or move to it with the arrow keys) to show its buttons on the right: *Sign in again* (when needed), *Rename*, *Remove*. At the bottom: Add account, Use my normal sign-in, Check logins now, Accounts folder…, Remove account….
- **Remove account…** (also a command): tick one or more accounts and remove them. An account's own login is deleted from the PC; conversations and projects stay. Removing the account in use switches Claude Code back to your normal sign-in.
- **Add account**: opens Claude Code's own sign-in screen for a new, empty account. Sign in as usual; the account is ready when the extension sees the login. Cancel puts everything back.
- **Switching** changes only `CLAUDE_CONFIG_DIR` (and a marker, `CLAUDE_SWITCHER_VSCODE`) in your user setting `claudeCode.environmentVariables`. New Claude sessions use the new account at once; sessions already open keep theirs until you close them. No reload needed.

All commands are under **Claude Switcher:** in the Command Palette.

## Your existing login

On its first start, the extension adds the Claude login you already use in Claude Code, so you don't sign in again:
- the folder Claude Code is pointed at (`CLAUDE_CONFIG_DIR` in `claudeCode.environmentVariables`), as a linked account: nothing is copied, and removing it deletes only the entry;
- your normal sign-in (no override), as **Normal sign-in**. Switching to it removes the override; removing it deletes only the entry, and the login stays.

Only logins that Claude Code reports as signed in, and that aren't already in the list, are added. This happens once per app.

## Share accounts between apps

Accounts live in one folder: `~/.claude-switcher-ext` by default. Point every app at the same folder (**Accounts folder…** or the `claudeSwitcher.storeDir` setting) and they share every account, including ones you add later in any of them. A newly installed copy that finds accounts in the folder you chose elsewhere asks: *"Found 2 accounts in … Use them?"*

- **Changing the folder moves your accounts there.** Other apps that used the old folder follow by themselves. On macOS, moved accounts sign in again (you're asked, one at a time).
- Use a local disk, not OneDrive/Dropbox/iCloud or a network folder.
- Each account shares projects, conversations, settings and `CLAUDE.md` with your normal `~/.claude`, so any account can continue any project.
- macOS keeps Claude logins in the Keychain, tied to the folder's path: each app may ask once for Keychain access.
- The `CLAUDE_SWITCHER_EXT_HOME` environment variable overrides the setting.

## WSL, SSH and containers

In a remote window Claude Code runs on the remote machine, so Claude Switcher runs there too. Install it once per machine:

1. Open the WSL (or SSH, container) window.
2. Extensions view → `...` → **Install from VSIX...**, and pick the file. In a remote window this installs it on the remote side. If it's already installed on your PC, you can click **Install in WSL: Ubuntu** on its page instead. The status bar item **Set up Claude accounts** opens that page.
3. Reload the window.

- Each machine has its own accounts folder (`~/.claude-switcher-ext` in that machine's home folder) and its own logins. Accounts from Windows don't appear in WSL: add them there once with **Add account**.
- Switching in a WSL window changes only WSL; your Windows windows keep their account, and the other way round.
- Don't point WSL at the Windows accounts folder (`/mnt/c/...`): its links and paths are Windows ones.
- A container's accounts go when the container is rebuilt, unless its home folder is kept in a volume.

## Usage

The status bar shows the account in use, its plan and its 5-hour limit with the time until it resets: `✳ Work · Pro · 5h 33% (2h 14m)`. It turns yellow at 80% and red at 95%. Hover for the 5-hour and weekly limits and their reset times. The account list shows every account's usage, marks the best one with ★, and offers **Use best account**.

How it works: the extension reads the account's Claude Code token in memory and asks Anthropic (`api.anthropic.com`) for that account's usage. The token goes nowhere else and is never stored, logged or renewed by the extension. The account in use is checked every 5 minutes, the others every 30. An account whose token has expired (no Claude session for a while) shows its usage again after its next Claude session. On macOS the first check may ask for Keychain access.

## Logins

The extension never copies or changes login files (usage checks only read the token, as above). It asks Claude Code (`claude auth status`) whether each account is signed in and when its login expires: at start, every 30 minutes, before switching, and on **Check logins now**. A signed-out account is marked; the account in use going signed out shows a warning with *Sign in again*. Nothing is switched without you.

## Gateways and API keys

While `ANTHROPIC_BASE_URL` (other than `api.anthropic.com`), `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY` or `CLAUDE_CODE_USE_BEDROCK` / `_VERTEX` / `_FOUNDRY` is set (in `claudeCode.environmentVariables` or in the app's environment), switching and signing in are off: Claude Code would use those instead of the account's login, and a gateway could receive the login.

## Links

Other tools can add entries to the accounts folder and ask the extension to switch with `<scheme>://claude-switcher-vscode.claude-switcher-vscode/switch?account=<id>`; see [docs/SWITCHER-INTEGRATION.md](docs/SWITCHER-INTEGRATION.md). The extension itself never reads another app's files or starts another app.

## Requirements

- The Claude Code extension (`anthropic.claude-code`).
- In WSL, SSH and container windows, the extension installed on the remote side too (see above).

## Settings

- `claudeSwitcher.checkForUpdates`: check GitHub for updates once a day (default on).
- `claudeSwitcher.autoUpdate`: install updates without asking (default off).
- `claudeSwitcher.storeDir`: accounts folder (default `~/.claude-switcher-ext`).

## Build

```
npm install
npm test
npm run package
```

## Releasing

Bump `version` in `package.json`, add a CHANGELOG entry, commit, then tag and push: `git tag v0.7.1 && git push origin v0.7.1`. The Release workflow tests, packages and attaches the `.vsix` to a GitHub release, where the update check finds it.

## Licence

MIT © Ahmad Abdullah Rifat
