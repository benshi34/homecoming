// Is there a newer Homecoming? Once a day (unless it's turned off in General), and whenever you choose Check for
// Updates…, one plain GET of the public repository's CHANGELOG.md, whose newest section is the newest version (a copy
// from the .dmg also reads which version its latest release has, since that's the one Update would download). Nothing
// about you or your library is sent: GitHub sees only that this Mac asked. Nothing is installed by itself: Update, in
// the sheet, runs npm run update (scripts/update_app.mjs) from the clone the app was built from, on its own, so it
// carries on while Homecoming quits to be replaced, and opens the new one at the end. A copy from the .dmg has no clone:
// its Update downloads the new app from the repository's latest release with the updater built into Electron
// (Squirrel.Mac), which installs it only if it's signed by the same developer as this one.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AppState, UpdateView } from '../shared/types.ts';
import { compareVersions, parseChangelog, type Release, whatsNewSince } from '../shared/version.ts';
import { longAgo } from './background.ts';
import { logError } from './errors.ts';

export const UPDATE_URL = 'https://raw.githubusercontent.com/benshi34/homecoming/main/CHANGELOG.md';
// What a downloaded copy's Update reads: package_mac.mjs writes it, and it goes on each release beside the .zip it names.
export const FEED_URL = 'https://github.com/benshi34/homecoming/releases/latest/download/Homecoming-update.json';
export const PUBLIC_REPO = /github\.com[:/]benshi34\/homecoming(\.git)?\/?$/i;
export const UPDATE_EVERY = 20 * 3600_000; // once a day, give or take when the Mac is awake
const UPDATE_RETRY = 50 * 60_000;

// Whether it's time to look by itself: a day after the last look that got an answer. One that didn't (the Mac had just
// woken, with no network yet) is tried again at the next hourly check, not a day later.
export function updateDue(u: { at?: string; tried?: string } | undefined, now = Date.now()): boolean {
  if (u?.at && !longAgo(Date.parse(u.at), UPDATE_EVERY, now)) return false;
  return !u?.tried || longAgo(Date.parse(u.tried), UPDATE_RETRY, now);
}

// The newest version in the public CHANGELOG.md, and what's new in each since this one; null if this is the newest. With
// a feed (a downloaded copy), the newest that can be downloaded: the changelog goes up a little before its release does.
export async function lookForUpdate(url: string, current: string, get: typeof fetch = fetch, feed?: string): Promise<{ version: string; releases: Release[] } | null> {
  const fetched = async (u: string) => {
    try {
      return await get(u, { signal: AbortSignal.timeout(15_000), cache: 'no-store', redirect: 'follow' });
    } catch {
      throw new Error('Couldn\'t look for updates. Are you online?');
    }
  };
  const r = await fetched(url);
  const failed = (raw: string) => {
    logError('Looking for updates', raw);
    return new Error('Couldn\'t look for updates. Try again later.');
  };
  if (!r.ok) throw failed(`GitHub didn't send the list of versions (${r.status}).`);
  const all = parseChangelog((await r.text()).slice(0, 1_000_000));
  let latest = all[0]?.version;
  if (!latest) throw failed('GitHub\'s list of versions has none in it.');
  if (feed) {
    const f = await fetched(feed);
    if (f.status === 404) return null; // nothing to download yet
    if (!f.ok) throw failed(`GitHub didn't send what's in the latest release (${f.status}).`);
    try {
      latest = String(JSON.parse((await f.text()).slice(0, 1_000_000)).currentRelease);
    } catch (e) {
      throw failed(`What's in the latest release couldn't be read: ${(e as Error).message}`);
    }
  }
  return compareVersions(latest, current) > 0 ? { version: latest, releases: whatsNewSince(all, latest, current) } : null;
}

// The parts of Electron's autoUpdater used here (the tests stand in for it).
export interface Updater {
  setFeedURL(o: { url: string; serverType: 'json' }): void;
  checkForUpdates(): void;
  quitAndInstall(): void;
  on(event: string, f: (...a: never[]) => void): unknown;
  removeListener(event: string, f: (...a: never[]) => void): unknown;
}

// Downloads the newest release and swaps it in: quits, replaces this app, opens the new one. say: where it is, until it
// quits or fails (what the updater said goes to errors.log). quitting: true just before it quits, false if it then
// couldn't. Electron's updater says nothing of how far a download has got.
export function runDownload(updater: Updater, feed: string, version: string, say: (run: NonNullable<UpdateView['run']>) => void, quitting: (yes: boolean) => void) {
  const fail = (message: string, raw?: Error) => {
    stop();
    quitting(false);
    if (raw) logError('Updating Homecoming', raw);
    say({ state: 'failed', message });
  };
  const on: Record<string, (...a: never[]) => void> = {
    'update-available': () => say({ state: 'running', step: `Downloading Homecoming ${version}. It's a few hundred megabytes, so this can take some minutes…` }),
    // The list of versions is ahead of the download: the release is still being put up.
    'update-not-available': () => fail(`Homecoming ${version} isn't ready to download yet. Try again in a little while.`),
    'update-downloaded': () => {
      say({ state: 'running', step: 'Opening the new version…' });
      quitting(true);
      updater.quitAndInstall();
    },
    error: (e: Error) => fail('The update didn\'t work, so you still have the Homecoming you had. Try again, or download the new one yourself from benshi34.github.io/#/homecoming.', e),
  };
  const stop = () => {
    for (const [k, f] of Object.entries(on)) updater.removeListener(k, f);
    updater.removeListener('error', ignore);
    updater.on('error', ignore); // one said later, with nobody listening, would stop the app
  };
  updater.removeListener('error', ignore);
  for (const [k, f] of Object.entries(on)) updater.on(k, f);
  say({ state: 'running', step: 'Getting the new version…' });
  try {
    updater.setFeedURL({ url: feed, serverType: 'json' });
    updater.checkForUpdates();
  } catch (e) {
    fail('The update couldn\'t start, so you still have the Homecoming you had. Try again.', e as Error);
  }
}
const ignore = () => {};

// Where the update stands: what update_app.mjs --status writes as it goes.
export function readRun(statusFile: string): UpdateView['run'] {
  let s: { state?: string; step?: string; message?: string } = {};
  try {
    s = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
  } catch {
    /* not written yet */
  }
  const state = s.state === 'failed' || s.state === 'done' ? s.state : 'running';
  return { state, step: s.step, message: s.message };
}

// Whether an update that was started (its process id) is still going: a pid is given to another program in time.
export function stillUpdating(pid: number): boolean {
  return pid > 0 && !!spawnSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout?.includes('update_app.mjs');
}

// The last lines it printed, for errors.log when it didn't work.
export function lastLines(logFile: string): string {
  try {
    return fs.readFileSync(logFile, 'utf8').split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(-40).join('\n');
  } catch {
    return '';
  }
}

// Runs the update on its own (detached, its output in logFile), so it outlives this app, which it quits and replaces.
// Its process id, to tell whether it's still going.
export function runUpdate(node: string, repo: string, statusFile: string, logFile: string, env: NodeJS.ProcessEnv): number | undefined {
  fs.mkdirSync(path.dirname(statusFile), { recursive: true });
  for (const f of [statusFile, logFile]) fs.rmSync(f, { force: true });
  const out = fs.openSync(logFile, 'w');
  try {
    const p = spawn(node, [path.join(repo, 'desktop/scripts/update_app.mjs'), '--status', statusFile, '--open'], {
      cwd: path.join(repo, 'desktop'), detached: true, stdio: ['ignore', out, out],
      env: { ...env, PATH: [path.dirname(node), env.PATH].filter(Boolean).join(':') },
    });
    p.unref();
    return p.pid;
  } finally {
    fs.closeSync(out);
  }
}

// Node, to run the update with: the one on your shell's PATH, else where its installers put it.
export function findNode(pathEnv = process.env.PATH ?? ''): string | null {
  const dirs = [...pathEnv.split(':'), '/usr/local/bin', '/opt/homebrew/bin'];
  for (const d of dirs) {
    const f = d && path.join(d, 'node');
    try {
      if (f && fs.statSync(f).isFile()) {
        fs.accessSync(f, fs.constants.X_OK);
        return f;
      }
    } catch {
      /* not here */
    }
  }
  return null;
}

// What's kept between launches: when it last looked, and the newer version it found (with what's new in it), until
// this app is that version or newer.
export function keptUpdate(u: AppState['update'], current: string): AppState['update'] {
  if (!u) return u;
  return u.version && compareVersions(u.version, current) > 0 ? u : { at: u.at, notified: u.notified, tried: u.tried };
}
