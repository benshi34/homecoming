// Turning on Full Disk Access: macOS only lets the person do it, in System Settings' list. So that's a drag instead of a
// hunt: while the list is open, a small panel under it holds Homecoming, to drag in. Meanwhile it's looked for, so the
// Setup Assistant goes on as soon as it's on.
import { spawn, type ChildProcess } from 'node:child_process';
import { app, BrowserWindow, nativeImage, screen, type WebContents } from 'electron';
import path from 'node:path';
import { besideSettings, readSpot } from '../shared/settings_spot.ts';
import { lineSplitter } from './bridge.ts';

const SIZE = { width: 400, height: 84 };
const LOOK_MS = 1500;
const GIVE_UP_MS = 15 * 60_000;

// Says where System Settings' window is, and whether it's the one in front, each time that changes. Window places need no
// permission. It ends with the app: its parent is then another.
const WATCH = `
ObjC.import('AppKit'); ObjC.import('CoreGraphics'); ObjC.import('unistd');
const out = $.NSFileHandle.fileHandleWithStandardOutput;
function look() {
  const l = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0));
  let front = null, best = null;
  for (let i = 0; i < l.count; i++) {
    const w = l.objectAtIndex(i);
    if (ObjC.unwrap(w.objectForKey('kCGWindowLayer')) !== 0) continue;
    const pid = ObjC.unwrap(w.objectForKey('kCGWindowOwnerPID'));
    if (front === null) front = pid;
    if (ObjC.unwrap($.NSRunningApplication.runningApplicationWithProcessIdentifier(pid).bundleIdentifier) !== 'com.apple.systempreferences') continue;
    const b = ObjC.deepUnwrap(w.objectForKey('kCGWindowBounds'));
    if (!best || b.Width * b.Height > best.b.Width * best.b.Height) best = { b: b, front: pid === front };
  }
  return best ? [best.b.X, best.b.Y, best.b.Width, best.b.Height, best.front ? 1 : 0].join(' ') : '-';
}
const parent = $.getppid();
let was = '';
while ($.getppid() === parent) {
  const now = look();
  if (now !== was) out.writeData($((was = now) + '\\n').dataUsingEncoding(4));
  delay(0.2);
}`;

// Homecoming itself, as it's in Applications (or a development copy, wherever that is).
export function appBundle(): string | null {
  const b = path.resolve(app.getPath('exe'), '..', '..', '..');
  return b.endsWith('.app') ? b : null;
}

// The drag, once the pointer has started one on Homecoming's icon: the app itself is what's dropped.
export function dragApp(from: WebContents): boolean {
  const file = appBundle();
  const icon = nativeImage.createFromPath(path.join(app.getAppPath(), 'data', 'appIcon.png')).resize({ width: 64, height: 64 });
  if (!file || icon.isEmpty()) return false;
  from.startDrag({ file, icon });
  return true;
}

export function accessHelper(o: { page(): string; hidden: boolean; on(): Promise<boolean>; whenOn(): void }) {
  let panel: BrowserWindow | null = null;
  let eyes: ChildProcess | null = null;
  let timer: NodeJS.Timeout | null = null;

  const shut = () => {
    eyes?.kill();
    eyes = null;
    if (panel && !panel.isDestroyed()) panel.destroy();
    panel = null;
  };
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    shut();
  };
  const place = (line: string) => {
    if (!panel || panel.isDestroyed()) return;
    const at = readSpot(line);
    if (!at?.front) return panel.hide(); // closed, or behind something else
    panel.setBounds(besideSettings(at, SIZE, screen.getDisplayMatching(at).workArea));
    if (!panel.isVisible()) panel.showInactive();
  };
  const show = () => {
    if (panel) return;
    // A panel that takes no focus: System Settings stays in front, and the first press on it starts the drag.
    panel = new BrowserWindow({
      ...SIZE, type: 'panel', show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      focusable: false, acceptFirstMouse: true, skipTaskbar: true, alwaysOnTop: true, title: 'Allow Full Disk Access',
      vibrancy: 'popover', visualEffectState: 'active', backgroundColor: '#00000000',
      webPreferences: { preload: path.join(app.getAppPath(), 'dist', 'preload.cjs'), contextIsolation: true, sandbox: true, devTools: false },
    });
    panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    panel.on('closed', () => {
      panel = null; // its own close button: still looked for
      shut();
    });
    void panel.loadFile(o.page(), { search: 'allow-access' });
    if (o.hidden) return;
    eyes = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', WATCH], { stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = lineSplitter(place);
    eyes.stdout!.setEncoding('utf8').on('data', (d: string) => lines.push(d));
    eyes.on('error', () => undefined); // no panel then: the page in Homecoming has the same icon to drag
  };
  return {
    stop,
    open() {
      show();
      if (timer) return;
      const until = Date.now() + GIVE_UP_MS;
      const look = async () => {
        const on = await o.on().catch(() => false);
        if (!timer) return; // stopped meanwhile
        if (on || Date.now() > until) {
          stop();
          if (on) o.whenOn();
        } else timer = setTimeout(() => void look(), LOOK_MS);
      };
      timer = setTimeout(() => void look(), LOOK_MS);
    },
  };
}
