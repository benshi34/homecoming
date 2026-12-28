// Where the drag panel goes while System Settings is open on Full Disk Access (main access_helper.ts): under the
// window, along the list's side of it, or over its bottom edge when there's no room under it.

export interface Box { x: number; y: number; width: number; height: number }

const SIDEBAR = 215; // System Settings' own sidebar: the list is beside it
const GAP = 10;

// A line of what the watcher says: "x y w h front", or "-" with no such window on screen.
export function readSpot(line: string): (Box & { front: boolean }) | null {
  const n = line.trim().split(' ').map(Number);
  if (n.length !== 5 || n.some((v) => !Number.isFinite(v)) || n[2] <= 0 || n[3] <= 0) return null;
  return { x: n[0], y: n[1], width: n[2], height: n[3], front: n[4] === 1 };
}

export function besideSettings(settings: Box, panel: { width: number; height: number }, screen: Box): Box {
  const list = settings.width > SIDEBAR + panel.width / 2 ? SIDEBAR : 0;
  const x = settings.x + list + (settings.width - list - panel.width) / 2;
  const under = settings.y + settings.height + GAP;
  const y = under + panel.height <= screen.y + screen.height ? under : settings.y + settings.height - panel.height - GAP;
  const within = (v: number, from: number, size: number, room: number) => Math.round(Math.max(from, Math.min(v, from + room - size)));
  return { x: within(x, screen.x, panel.width, screen.width), y: within(y, screen.y, panel.height, screen.height), ...panel };
}
