// What the installed app takes from whoever opened it (env_guard.ts): `open --env … --args …` lets any program choose
// both, and the app has Full Disk Access.

// The environment macOS gives an app opened from the Finder, and a company's proxy. Nothing else: not what tells the
// app, its Python, Node, git or the shell to load or run something. HOME, SHELL and PATH are the account's own (your
// shell's PATH is added later: ask.ts addShellPath).
const KEPT = /^(USER|LOGNAME|TMPDIR|LANG|LC_\w+|TZ|__CF_USER_TEXT_ENCODING|__CFBundleIdentifier|XPC_\w+|COMMAND_MODE|SSH_AUTH_SOCK|(https?|no|all)_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE)$/i;

export function ownEnv(env: NodeJS.ProcessEnv, who: { homedir: string; shell: string | null }): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(Object.entries(env).filter(([k]) => KEPT.test(k))),
    HOME: who.homedir, SHELL: who.shell || '/bin/zsh', PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  };
}

// The switches it was opened with, by name. Chromium has ones that run a program of your choosing (--gpu-launcher) or
// open the window to other programs (--remote-debugging-port). The app itself uses none.
export function switches(argv: string[]): string[] {
  return argv.map((a) => /^--?([^=]+)/.exec(a)?.[1]).filter((x): x is string => !!x);
}
