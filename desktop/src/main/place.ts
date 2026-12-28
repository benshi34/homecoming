// Where this copy was opened from (main.ts wrongPlace). One left on the .dmg goes when that's ejected, and Update only
// replaces the one in Applications.

import { execFileSync, spawn } from 'node:child_process';
import { compareVersions } from '../shared/version.ts';

const INSTALLED = '/Applications/Homecoming.app';

// move: it isn't in Applications. older: an older one is, which this would replace. there: one as new is already.
export type Place = 'fine' | 'move' | 'older' | 'there';

function installedVersion(app = INSTALLED): string | null {
  try {
    return execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', `${app}/Contents/Info.plist`], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null; // not there
  }
}

// `no`: they were asked before, and said Not Now. One built on this Mac (not downloaded) is put there by install_app.mjs.
export function place(o: { downloaded: boolean; inApplications: boolean; no: boolean; version: string }, installed: () => string | null = installedVersion): Place {
  if (!o.downloaded || o.inApplications) return 'fine';
  const there = installed();
  if (there && compareVersions(there, o.version) >= 0) return 'there';
  return o.no ? 'fine' : there ? 'older' : 'move';
}

export function offerMove(where: Exclude<Place, 'fine'>): { message: string; detail: string; buttons: [string, string] } {
  if (where === 'there') return { message: 'Homecoming is already in your Applications folder.', detail: 'Open that one, and it can keep itself up to date.', buttons: ['Open It', 'Not Now'] };
  return { message: 'Move Homecoming to your Applications folder?', detail: `It can keep itself up to date there.${where === 'older' ? ' It takes the place of the older one.' : ''}`, buttons: ['Move to Applications', 'Not Now'] };
}

// Once this one has quit: only one runs at a time.
export function openInstalled(app = INSTALLED) {
  spawn('/bin/sh', ['-c', 'while kill -0 "$1" 2>/dev/null; do sleep 0.1; done; exec /usr/bin/open "$2"', 'sh', String(process.pid), app], { detached: true, stdio: 'ignore' }).unref();
}
