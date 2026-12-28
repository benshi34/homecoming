// Videos in the window, and Photos for the rest. A video plays from hc-media://video/<rowid>: main asks explore.py
// which file that record's video is (a file the record points to, or its original in the Photos library), so the window
// can play a record's own video and nothing else, and serves it in pieces as the player asks (Range), so it can seek.
// With "Optimize Mac Storage" most videos are only in iCloud: there's no file, and Photos is the place to play them
// (openInPhotos, by Photos' own id for it, through Photos' scripting).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { protocol } from 'electron';
import { logError } from './errors.ts';
import { fileResponse } from './file_response.ts';

export const MEDIA_SCHEME = 'hc-media';

// Before the app is ready: a scheme a <video> can stream from.
export function registerMediaScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);
}

// Once ready: hc-media://video/<rowid> is that record's video, found by fileOf (explore.py media), or 404.
export function serveMedia(fileOf: (rowid: number) => Promise<string | null>) {
  protocol.handle(MEDIA_SCHEME, async (req) => {
    const u = new URL(req.url);
    const rowid = Number(u.pathname.replace(/^\//, ''));
    if (u.hostname !== 'video' || !Number.isSafeInteger(rowid) || rowid <= 0) return new Response(null, { status: 404 });
    const file = await fileOf(rowid).catch(() => null);
    return file ? fileResponse(file, req.headers.get('range')) : new Response(null, { status: 404 });
  });
}

// Shows a photo or video in Photos, by Photos' id for it ("<id>/L0/001"), Photos fetching it from iCloud if it must.
// The first time, macOS asks whether Homecoming may control Photos. The error, if Photos couldn't.
export function openInPhotos(photosId: string): Promise<string | null> {
  if (!/^[0-9A-F-]{36}\/L0\/001$/.test(photosId)) return Promise.resolve('That isn’t one of your photos.');
  if (process.env.UMP_EXTERNAL_LOG) {
    fs.appendFileSync(process.env.UMP_EXTERNAL_LOG, `photos: ${photosId}\n`);
    return Promise.resolve(null);
  }
  if (process.env.UMP_HIDDEN === '1') return Promise.resolve('running hidden');
  const script = `on run argv
  tell application "Photos"
    activate
    spotlight media item id (item 1 of argv)
  end tell
end run`;
  return new Promise((resolve) => execFile('osascript', ['-e', script, photosId], { timeout: 30_000 }, (e, _o, err) => {
    if (!e) return resolve(null);
    const said = String(err).trim();
    if (/-1743|not allowed|Not authorized/i.test(said)) {
      return resolve('Homecoming isn’t allowed to control Photos. Turn it on in System Settings, Privacy & Security, Automation.');
    }
    if (/-1728|Can’t get|Can't get/i.test(said)) return resolve('Photos doesn’t have it any more.');
    logError('Open in Photos', said || e.message);
    resolve('Photos couldn’t show it. Try again.');
  }));
}
