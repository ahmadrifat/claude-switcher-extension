# Changelog

## 0.8.0

- Works in WSL, SSH and container windows: the extension now runs on the same side as Claude Code, with that machine's own accounts folder, logins and setting. Install it there once (*Install in WSL* on its page, or Install from VSIX in the remote window).
- A remote window where it's installed only on the PC shows **Set up Claude accounts**, which opens the page with the install button, and leaves every setting and account alone.
- What the extension remembers (login adopted, update checks, old folders) is kept per machine.

## 0.7.0

- Updates from GitHub releases: a daily check 30 seconds after start offers Update / Release notes / Skip this version; Update downloads and installs the release's `.vsix`, then asks to reload.
- Check for updates in the account list and as a command.
- Settings `claudeSwitcher.checkForUpdates` (default on) and `claudeSwitcher.autoUpdate` (default off).
- Source moved to https://github.com/ahmadrifat/claude-switcher-extension.

## 0.6.0

- Plan usage, standalone: status bar `✳ <account> · Pro · 5h 33% (2h 14m)`, yellow at 80% and red at 95%; tooltip with the 5-hour and weekly limits and reset times; usage on every account in the list.
- Use best account is back (list item and command), using the extension's own usage checks.
- Usage comes from Anthropic's usage endpoint with the account's own token, read in memory only; results are shared with other apps through `usage.json`.

## 0.5.0

- On first start (and after updating), the login Claude Code already uses is added to the account list: the folder `CLAUDE_CONFIG_DIR` points at (linked, by reference) and your normal sign-in (a "Normal sign-in" entry that means no override). Only signed-in logins not already listed are added.
- The normal sign-in can be listed, renamed, removed (only the entry goes) and switched to like any account; "Use my normal sign-in" shows when it isn't listed.

## 0.4.1

- Extension icon (the Claude Switcher sunburst).

## 0.4.0

- Independent of the Claude Switcher app: it no longer reads the switcher's data folder or starts the app. Removed: Claude Switcher accounts in the list, usage, Use best account, Open Claude Switcher, and the `useSwitcherAccounts` and `dataDir` settings.
- Remove account… (list item and command): remove one or more accounts at once. Rename and Remove buttons now appear on every account.
- Status bar shows the account and its plan; the list shows how long each login is valid.

## 0.3.0

- The accounts folder setting shows its default, `~/.claude-switcher-ext`.
- Changing the accounts folder moves every account to the new folder (rename on the same disk; copy without following links, then delete, across disks). The account in use keeps working from its new place.
- After a move, every moved login is checked; accounts that need to sign in again (expected on macOS) get *Sign in now*, one after another.
- Apps still pointed at the old folder follow the move by themselves.

## 0.2.0

- Standalone: the extension keeps its own Claude accounts in a folder shared by every VS Code-based app (`~/.claude-switcher-ext` by default, `claudeSwitcher.storeDir`, `CLAUDE_SWITCHER_EXT_HOME`).
- Add account and Sign in again use Claude Code's own sign-in screen (or `claude auth login` in a terminal).
- Login checks with `claude auth status`: expiring and signed-out accounts are marked, with a warning for the account in use.
- Account list buttons: Sign in again, Rename, Remove. New commands: Add account, Check logins now, Choose accounts folder.
- "Found N accounts in … Use them?" when another app already uses a folder.
- Claude Switcher accounts are still listed (with usage); the switcher can add accounts to the folder and switch through a link (docs/SWITCHER-INTEGRATION.md).

## 0.1.2

- *Open Claude Switcher* also finds the "Claude Switcher" Start menu shortcut, so it works with a copy run from source (made by the switcher's `scripts/add-shortcut.ps1`), not only an installed one.

## 0.1.1

- Switching is refused while a gateway, token, API key or other provider is set (ANTHROPIC_BASE_URL other than api.anthropic.com, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_API_KEY, CLAUDE_CODE_USE_BEDROCK/VERTEX/FOUNDRY), in the setting or in VS Code's own environment. The status bar shows the gateway instead.

## 0.1.0

- First version: status bar, Switch account, Use best account, Use my normal sign-in, Open Claude Switcher, Show log.
