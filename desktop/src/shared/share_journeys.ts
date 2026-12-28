// Journeys' share pictures (renderer share_journeys.tsx): the parts of what they show that don't need a screen, so they
// can be tested on their own. How far, the routes and lights of the night map, and the lines of the departures board.

import type { JourneyPlace, Leg } from './explore.ts';
import { cityName } from './share_places.ts';

const EARTH = 40075; // km around the equator

// A journey's end as a picture may name it: the city, or its country.
export const legPlace = (p: JourneyPlace): string => cityName(p.place) ?? (p.country?.trim() || 'Somewhere');
export const legKey = (l: Leg): string => `${l.left} ${l.to_rowid}`;

// How far these were together, and how many times around the Earth that is, once it's at least one.
export function howFar(legs: Leg[]): { km: number; laps: number | null } {
  const km = Math.round(legs.reduce((a, l) => a + l.km, 0)), laps = Math.round((km / EARTH) * 10) / 10;
  return { km, laps: km >= EARTH ? laps : null };
}

// The longest first (the newer first of two as long), for choosing one.
export const longestFirst = (legs: Leg[]): Leg[] => [...legs].sort((a, b) => b.km - a.km || (a.arrived < b.arrived ? 1 : -1));

// The night map's routes, each once however often you went it (either way, flown if it ever was), and its lights: the
// places you came to and left, by how often.
export interface Route { from: JourneyPlace; to: JourneyPlace; n: number; flew: boolean }
export interface Light { lat: number; lon: number; n: number; name: string }
export function routesOf(legs: Leg[]): { routes: Route[]; lights: Light[] } {
  const at = (p: JourneyPlace) => `${Math.round(p.lat)},${Math.round(p.lon)}`;
  const routes = new Map<string, Route>(), lights = new Map<string, Light>();
  for (const l of legs) {
    const k = [at(l.from), at(l.to)].sort().join(' ');
    const r = routes.get(k) ?? { from: l.from, to: l.to, n: 0, flew: false };
    routes.set(k, { ...r, n: r.n + 1, flew: r.flew || l.flew });
    for (const p of [l.from, l.to]) {
      const e = lights.get(at(p)) ?? { lat: p.lat, lon: p.lon, n: 0, name: legPlace(p) };
      e.n += 1;
      lights.set(at(p), e);
    }
  }
  return { routes: [...routes.values()], lights: [...lights.values()].sort((a, b) => b.n - a.n) };
}

// A place's name on a board `max` letters wide: whole when it fits, else as many of its words as do, without a small
// word left hanging ("SANTIAGO" of Santiago de Compostela), and a word too long on its own cut short with a period.
const SMALL = /^(a|al|and|da|das|de|del|den|der|di|do|dos|du|el|en|la|las|le|les|los|of|on|the|upon|van|von|y)$/i;
export function boardName(name: string, max: number): string {
  const n = name.trim().replace(/\s+/g, ' ').toLocaleUpperCase();
  if ([...n].length <= max) return n;
  const words = n.split(' ');
  while (words.length > 1 && [...words.join(' ')].length > max) words.pop();
  while (words.length > 1 && SMALL.test(words[words.length - 1])) words.pop();
  const out = words.join(' ');
  return [...out].length <= max ? out : `${[...out].slice(0, max - 1).join('')}.`;
}

// The board's lines, `max` at most, in the order you went: a line a journey, and, when they're of more than one year, a
// line for each year over its own. With more journeys than there's room for, the latest; `left` is how many aren't on it.
export type BoardLine = { year: string } | { key: string; date: string; place: string; km: number; flew: boolean };
export function boardLines(legs: Leg[], max: number): { lines: BoardLine[]; left: number } {
  const late = [...legs].sort((a, b) => (a.arrived < b.arrived ? 1 : a.arrived > b.arrived ? -1 : 0));
  const years = new Set(late.map((l) => l.arrived.slice(0, 4))).size > 1;
  const out: BoardLine[] = []; // the latest first, for now
  let year = '', n = 0;
  for (const l of late) {
    const y = l.arrived.slice(0, 4), fresh = years && y !== year;
    // A year's own line comes with its first journey here, and is kept room for until then.
    if (out.length + 1 + (years ? (fresh && year ? 2 : 1) : 0) > max) break;
    if (fresh && year) out.push({ year });
    year = y;
    out.push({ key: legKey(l), date: l.arrived, place: legPlace(l.to), km: Math.round(l.km), flew: l.flew });
    n += 1;
  }
  if (years && year) out.push({ year });
  return { lines: out.reverse(), left: late.length - n };
}
