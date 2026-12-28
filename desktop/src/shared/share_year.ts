// Your Year's share pictures (renderer share_year.tsx): what a year has to say on its cover, its photos and months, and
// which widgets go on its board and how they fill it. No screen needed, so it's tested on its own.

import type { YearStory } from './explore.ts';
import { count } from './format.ts';

const uniq = <T>(xs: T[]) => [...new Set(xs)];
export const andList = (xs: string[]): string => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '');
const many = (n: number, one: string, more: string) => `${count(n)} ${n === 1 ? one : more}`;
const EARTH_KM = 40075;

// The year's photos, for its cover: each month's best, the months with the most first, then the rest of its best.
export const yearPhotos = (d: YearStory): number[] => uniq([...[...d.photos.months].sort((a, b) => b.count - a.count).map((m) => m.rowid), ...(d.photos.best ?? [])]);

// Its twelve months: the photo for each, or none.
export const twelve = (d: YearStory): (number | null)[] => Array.from({ length: 12 }, (_, i) => d.photos.months.find((m) => Number(m.month.slice(5)) === i + 1)?.rowid ?? null);

// How far it went, said as a distance anyone knows once it's most of the way around the Earth; else in flights.
export function farSaid(t: YearStory['travel']): string {
  const around = t.km / EARTH_KM;
  if (around >= 0.8) return around < 1.2 ? 'About once around the Earth' : `${around.toFixed(1)} times around the Earth`;
  return t.flights ? many(t.flights, 'flight', 'flights') : t.countries.length > 1 ? `Across ${t.countries.length} countries` : 'traveled';
}

// What the cover says: up to three lines, the first the largest, each true of the year: where you went, how far, who
// you played most, and where it doesn't have those, your steps, how many people you talked to, your photos.
export interface CoverLine { id: string; big: string; small: string }
export function coverLines(d: YearStory, most = 3): CoverLine[] {
  const out: CoverLine[] = [];
  const longest = [...d.trips].filter((t) => t.places[0]).sort((a, b) => b.days - a.days);
  const went = uniq(longest.map((t) => t.places[0])).slice(0, 3);
  if (went.length) {
    const inOrder = went.sort((a, b) => longest.find((t) => t.places[0] === a)!.start.localeCompare(longest.find((t) => t.places[0] === b)!.start));
    out.push({ id: 'places', big: andList(inOrder), small: d.trip_count > 1 ? `${count(d.trip_count)} trips away from home` : `${many(longest[0].days, 'day', 'days')} away from home` });
  }
  if (d.travel.km >= 500) out.push({ id: 'km', big: `${count(d.travel.km)} km`, small: farSaid(d.travel) });
  const artist = d.listening?.artist;
  if (artist) out.push({ id: 'artist', big: artist.name, small: `My most played, ${many(artist.plays, 'time', 'times')}` });
  if (d.steps) out.push({ id: 'steps', big: `${count(d.steps.total)} steps`, small: `${count(d.steps.average)} a day` });
  if (d.people.count) out.push({ id: 'people', big: many(d.people.count, 'person', 'people'), small: 'I talked to' });
  if (d.photos.count) out.push({ id: 'photos', big: many(d.photos.count, 'photo', 'photos'), small: 'taken this year' });
  return out.slice(0, most);
}

// How dark the picture under white words has to be made for them to be read: `luma` is how light it is there (0 to 1),
// `to` how light it may be. A dark photo is left almost as it is.
export const scrim = (luma: number, to: number): number => Math.min(0.66, Math.max(0.1, 1 - to / Math.max(0.01, luma)));

// ---------------------------------------------------------------- the board

export type Tile = 'globe' | 'people' | 'trips' | 'line' | 'record' | 'steps' | 'messages' | 'clock' | 'made' | `photo${number}`;
const WIDE = new Set<Tile>(['globe', 'trips', 'line', 'made', 'messages']);
const MOST = 6; // tiles a board has room for, each large enough to be looked at

// The widgets the year has, the ones that make the best pictures first; and photos, one always where there are any, more
// where there's little else. `photos`: how many there are to use; `away`: whether its trips have any of their own, else
// they're drawn on the year's line.
export function boardTiles(d: YearStory, photos: number, away: boolean): Tile[] {
  const has: [Tile, boolean][] = [
    ['globe', d.travel.km > 0 && d.travel.legs.length > 0], ['people', d.people.count > 0], [away ? 'trips' : 'line', d.trips.length > 0], ['record', !!d.counts['songs played'] || !!d.listening?.artist],
    ['steps', !!d.steps], ['clock', !!d.rhythm.hours?.some(Boolean)], ['messages', !!d.messages.months?.some(([a, b]) => a + b > 0)], ['made', d.made.days > 0],
  ];
  const own = has.filter(([, y]) => y).map(([id]) => id);
  const pics = photos ? Math.min(photos, Math.max(1, 5 - own.length)) : 0;
  return [...own.slice(0, MOST - pics), ...Array.from({ length: pics }, (_, i) => `photo${i}` as Tile)];
}

// Whether there's anything of the year to make a picture of.
export const sharesYear = (d: YearStory): boolean => yearPhotos(d).length > 0 || boardTiles(d, 0, false).length > 0;

// The board's rows, top to bottom, each filling the width: a wide widget alone or two small ones side by side, turn about.
// With an odd one over, whichever looks best wide takes a row to itself: a photo if there is one. Three or fewer each
// have a row. And how tall each row is, `h` in all with `gap` between them.
const TALL: Partial<Record<Tile, number>> = { globe: 1.35, trips: 1.12, made: 0.8, line: 0.8, messages: 0.9 };
const LOW: Partial<Record<Tile, number>> = { made: 128, line: 112 }; // no use taller than this, while another row can be
const ALONE = (t: Tile) => (t.startsWith('photo') ? 0 : ['people', 'steps', 'record', 'clock'].indexOf(t) + 1);
export function boardRows(tiles: Tile[], h: number, gap: number): { tiles: Tile[]; h: number }[] {
  const wide = tiles.filter((t) => WIDE.has(t)), small = tiles.filter((t) => !WIDE.has(t));
  if (tiles.length <= 3) wide.push(...small.splice(0));
  if (small.length % 2) wide.push(...small.splice(small.indexOf([...small].sort((a, b) => ALONE(a) - ALONE(b))[0]), 1));
  // A photo beside a widget, rather than two of a kind side by side.
  const pics = small.filter((t) => t.startsWith('photo')), others = small.filter((t) => !t.startsWith('photo'));
  const mixed: Tile[] = [];
  while (pics.length || others.length) mixed.push(...others.splice(0, 1), ...pics.splice(0, 1));
  const pairs: Tile[][] = [];
  while (mixed.length) pairs.push(mixed.splice(0, 2));
  const rows: Tile[][] = [];
  while (wide.length || pairs.length) rows.push(...wide.splice(0, 1).map((t) => [t]), ...pairs.splice(0, 1));
  const room = h - gap * Math.max(0, rows.length - 1), tall = rows.map((r) => (r.length === 1 ? TALL[r[0]] ?? 1 : 1)), sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
  const even = tall.map((t) => (room * t) / sum(tall)), low = rows.map((r, i) => Math.min(even[i], LOW[r[0]] ?? Infinity));
  // What the low ones leave goes to the rest.
  const rest = tall.map((t, i) => (LOW[rows[i][0]] ? 0 : t)), spare = room - sum(low.filter((_, i) => !rest[i]));
  return rows.map((r, i) => ({ tiles: r, h: !sum(rest) ? even[i] : rest[i] ? (spare * rest[i]) / sum(rest) : low[i] }));
}
