// Which machine the extension works for (INSTRUCTIONS.md 0.11). In a WSL, SSH or
// container window Claude Code runs on the remote side, so the extension must
// run there too: its paths, `claude` and setting are then that machine's own.
// Pure: unit tested in test/host.test.js.
import * as os from 'os';

/** "WSL: Ubuntu", "SSH: host"... for the UI; null in a local window. */
export function hostLabel(remoteName: string | undefined, env: NodeJS.ProcessEnv = process.env, hostname = os.hostname()): string | null {
  if (!remoteName) return null;
  if (remoteName === 'wsl') return env.WSL_DISTRO_NAME ? `WSL: ${env.WSL_DISTRO_NAME}` : 'WSL';
  if (remoteName === 'ssh-remote') return `SSH: ${hostname}`;
  if (/container/.test(remoteName)) return 'Container';
  return `Remote: ${hostname}`;
}

/**
 * VS Code keeps one globalState per app, shared by local and remote windows.
 * What we remember there (login adopted, last update check, old folders) is
 * about one machine, so remote keys carry the machine and its home folder.
 * Local keys stay as they were before 0.8.0.
 */
export function stateKey(key: string, remoteName: string | undefined, env: NodeJS.ProcessEnv = process.env,
  hostname = os.hostname(), home = os.homedir()): string {
  if (!remoteName) return key;
  return `${key}@${remoteName}:${env.WSL_DISTRO_NAME || hostname}:${home}`;
}
