// Core Memories' share pictures (renderer share_core.tsx): which memories a picture starts with and holds, how they
// stand on shelves, and where they float in the sky. No screen needed, so it's tested on its own.

import type { CoreKind, Feeling } from './explore.ts';

// What's needed of a memory to pick it (the page's: its feeling as shown, yours or the assistant's included).
export interface Pickable { id: string; start: string; kind: CoreKind; glow: number; cover: number | null; shown: Feeling }

// The most a picture holds, and still has room for each one's title.
export const CORE_MOST = { shelf: 12, sky: 7 };

// The ones you'd least want to send by accident: conversations, and what was hard. They start left out.
const HARD: Feeling[] = ['nerves', 'sadness', 'anger'];
export const startsOut = (m: Pickable): boolean => m.kind === 'talk' || HARD.includes(m.shown);

// First the ones with a photo, then the ones that stand out most.
const byStandout = (a: Pickable, b: Pickable) => Number(b.cover !== null) - Number(a.cover !== null) || b.glow - a.glow || a.start.localeCompare(b.start) || a.id.localeCompare(b.id);

// What's been picked by hand. `on`: exactly these, since you last clicked one (null: chosen for you). added, left: the
// ones you put in or left out, minded when the years change and they're chosen again.
export interface CorePicks { on: string[] | null; added: string[]; left: string[] }
export const NO_PICKS: CorePicks = { on: null, added: [], left: [] };

// The memories a picture shows, at most `max` of these: what you picked, or the ones that stand out most. `all`: the
// page shows one feeling only, so none of its memories start left out. With nothing else to show, they're shown.
export function pickCore<T extends Pickable>(ms: T[], picks: CorePicks, max: number, all: boolean): T[] {
  const added = new Set(picks.added), left = new Set(picks.left);
  const on = picks.on && new Set(picks.on);
  const chosen = on ? ms.filter((m) => on.has(m.id)) : [];
  const from = chosen.length ? chosen : ms.filter((m) => added.has(m.id) || (!left.has(m.id) && (all || !startsOut(m))));
  const some = from.length ? from : ms.filter((m) => !left.has(m.id)).length ? ms.filter((m) => !left.has(m.id)) : ms;
  return [...some].sort((a, b) => Number(added.has(b.id)) - Number(added.has(a.id)) || byStandout(a, b)).slice(0, max);
}

// One put in or left out by a click, given the ones showing. Null when it can't be: the picture's full, or it's the last.
export function togglePick(showing: string[], picks: CorePicks, id: string, max: number): CorePicks | null {
  const out = showing.includes(id);
  if (out ? showing.length <= 1 : showing.length >= max) return null;
  return out
    ? { on: showing.filter((x) => x !== id), added: picks.added.filter((x) => x !== id), left: [...picks.left, id] }
    : { on: [...showing, id], added: [...picks.added, id], left: picks.left.filter((x) => x !== id) };
}

// How many stand on each shelf, for one to twelve of them: as few to a shelf as three shelves allow, so each is big.
const SHELVES: number[][] = [[], [1], [2], [1, 2], [2, 2], [2, 3], [3, 3], [2, 3, 2], [3, 2, 3], [3, 3, 3], [3, 4, 3], [4, 3, 4], [4, 4, 4]];
export const shelves = (n: number): number[] => SHELVES[Math.min(n, SHELVES.length - 1)];

// Where they float in the sky, for one to seven of them, the one that stands out most first: each orb's middle, how
// wide it is, and how wide its title may be (under it, two lines at most). In points, on a 400 by 711 picture.
export interface SkySlot { x: number; y: number; d: number; w: number }
export const SKY = { w: 400, top: 100, bottom: 664, gap: 9, caption: 43 }; // the sky between the title and the foot; under an orb, its title and year
const slots = (...s: [number, number, number, number][]): SkySlot[] => s.map(([x, y, d, w]) => ({ x, y, d, w }));
const SKIES: SkySlot[][] = [
  [],
  slots([200, 340, 236, 280]),
  slots([146, 236, 184, 200], [262, 498, 148, 200]),
  slots([134, 214, 168, 164], [284, 378, 138, 160], [124, 540, 122, 160]),
  slots([140, 196, 150, 156], [270, 522, 136, 160], [292, 306, 116, 140], [106, 430, 112, 140]),
  slots([204, 350, 150, 164], [300, 164, 112, 124], [302, 544, 112, 136], [98, 546, 104, 136], [98, 178, 100, 116]),
  slots([276, 366, 146, 150], [110, 170, 118, 140], [116, 548, 112, 150], [296, 176, 98, 130], [100, 362, 92, 130], [298, 562, 86, 130]),
  slots([200, 356, 130, 128], [284, 550, 110, 150], [116, 174, 108, 140], [118, 560, 98, 140], [286, 160, 94, 140], [326, 342, 84, 104], [74, 362, 80, 104]),
];
export const skySlots = (n: number): SkySlot[] => SKIES[Math.min(n, SKIES.length - 1)];

// A memory's title where there's little room: a trip's places, without the country after them.
export function shortTitle(m: { kind: CoreKind; title: string; country: string | null }): string {
  const tail = m.country ? `, ${m.country}` : '';
  return m.kind === 'trip' && tail && m.title.endsWith(tail) && m.title.length > tail.length ? m.title.slice(0, -tail.length) : m.title;
}

// The years these cover: "2020–2025".
export function coreYears(ms: { start: string }[]): string[] {
  const ys = ms.map((m) => m.start.slice(0, 4)).sort();
  return ys.length ? [...new Set([ys[0], ys[ys.length - 1]])] : [];
}

// Faint stars for a night sky of this size, the same every time, none where there's words to read (clear).
export interface Box { x: number; y: number; w: number; h: number }
export function starField(n: number, w: number, h: number, clear: Box[]): { x: number; y: number; size: number; o: number }[] {
  const r = (i: number, k: number) => {
    const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  return Array.from({ length: n }, (_, i) => ({ x: r(i, 1) * w, y: r(i, 2) * h, size: 1 + Math.round(r(i, 3) * 1.6), o: 0.25 + r(i, 4) * 0.55 }))
    .filter((s) => clear.every((c) => s.x + s.size < c.x || s.x > c.x + c.w || s.y + s.size < c.y || s.y > c.y + c.h));
}
