// Places and Trips' share pictures (renderer share_places.tsx): the parts of what they show that don't need a screen, so
// they can be tested on their own. A trip's postcard and its days, the map of where you've been, and the passport.

import type { PassportStamp, Places, Trip } from './explore.ts';

// A place as a picture may name it: a city, never a street or an address (a place without a city can come as one).
const STREET = /\b(street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|highway|hwy)\.?$/i;
export function cityName(place: string | null | undefined): string | null {
  const p = place?.trim();
  return !p || /\d/.test(p) || STREET.test(p) ? null : p;
}

// ---------------------------------------------------------------- a trip

// What the postcard says in big letters: the trip's places with the most photos (two at most), or else its countries.
export function cardNames(t: Pick<Trip, 'places' | 'countries'>): string[] {
  const cities = t.places.map(cityName).filter((p): p is string => !!p);
  const names = cities.length ? cities : t.countries.filter(Boolean);
  return names.slice(0, 2);
}

// Those names as the card's lines: two places a line each; one place on one line, or on two when it's long and has words
// to part ("San" over "Francisco"), as even as they come.
export function cardLines(t: Pick<Trip, 'places' | 'countries'>): string[] {
  const names = cardNames(t);
  if (names.length !== 1) return names.length ? names : ['Away'];
  const words = names[0].split(/\s+/);
  if (words.length < 2 || names[0].length < 10) return names;
  let best: string[] = names, off = Infinity;
  for (let i = 1; i < words.length; i++) {
    const two = [words.slice(0, i).join(' '), words.slice(i).join(' ')], by = Math.abs(two[0].length - two[1].length);
    if (by < off) [best, off] = [two, by];
  }
  return best;
}

// One day of a trip: its photos, stop by stop (each stop's place, and its photos in order).
export interface TripDayPhotos { n: number; date: string; stops: { place: string | null; ids: number[] }[] }

// The days a picture shows, `max` at most: the first and the last, the first in each new place, and then the ones that
// fall furthest from those already picked, so they spread over the trip.
export function pickDays<T extends TripDayPhotos>(days: T[], max: number): T[] {
  if (days.length <= max) return days;
  const place = (d: T) => d.stops[0]?.place ?? null;
  const at = new Set([0, days.length - 1]);
  for (let i = 1; i < days.length && at.size < max; i++) if (place(days[i]) && place(days[i]) !== place(days[i - 1])) at.add(i);
  while (at.size < max) {
    let best = -1, far = 0;
    days.forEach((d, i) => {
      const gap = Math.min(...[...at].map((j) => Math.abs(days[j].n - d.n)));
      if (gap > far) [best, far] = [i, gap];
    });
    if (best < 0) break;
    at.add(best);
  }
  return [...at].sort((a, b) => a - b).map((i) => days[i]);
}

// A day's photos in the order Another Photo goes through them: from the middle of its longest stop, then spread over
// that stop's others, `most` of them.
export function dayShots(d: TripDayPhotos, most: number): { id: number; place: string | null }[] {
  const s = [...d.stops].sort((a, b) => b.ids.length - a.ids.length)[0];
  if (!s) return [];
  return spreadFrom(s.ids, most).map((id) => ({ id, place: cityName(s.place) }));
}

// The photos for the postcard's lines, `most` at most in each: with two cities on the card and photos from both, each
// line's own city's; otherwise one lot, for the whole name.
export function cardShots(t: Pick<Trip, 'places' | 'countries' | 'sample' | 'photo_ids'>, days: TripDayPhotos[], here: (id: number) => boolean, most: number): number[][] {
  const names = cardNames(t);
  const own = names.length < 2 ? [] : names.map((n) => days.flatMap((d) => d.stops.filter((s) => cityName(s.place) === n).flatMap((s) => s.ids)).filter(here));
  if (own.length === 2 && own.every((ids) => ids.length)) return own.map((ids) => spreadFrom(ids, most));
  const all = (t.photo_ids?.length ? t.photo_ids : t.sample).filter(here);
  return all.length ? [spreadFrom(all, most)] : [];
}

// Up to `most` of these, starting at the middle one and then going on through the rest, evenly spread, round to it.
export function spreadFrom<T>(xs: T[], most: number): T[] {
  const n = Math.min(most, xs.length), mid = Math.floor((xs.length - 1) / 2);
  return Array.from({ length: n }, (_, i) => xs[(mid + Math.floor((i * xs.length) / n)) % xs.length]);
}

// ---------------------------------------------------------------- everywhere

const within = (y: string, years: string[]) => y >= years[0] && y <= years[years.length - 1];

// Every year from the first with a photo somewhere to the last, none skipped.
export function placeYears(d: Pick<Places, 'points'>): string[] {
  const ys = d.points.flatMap((p) => (p.years ? Object.keys(p.years) : [p.first.slice(0, 4), p.last.slice(0, 4)])).sort();
  if (!ys.length) return [];
  return Array.from({ length: +ys[ys.length - 1] - +ys[0] + 1 }, (_, i) => String(+ys[0] + i));
}

// Where you were in these years: each spot with its photos then, the countries (with the date to stamp: the first day
// there, or, for one you'd been to before, the year), and how many trips and places.
export interface Been {
  spots: { lat: number; lon: number; n: number; place: string | null }[];
  stamps: (PassportStamp & { when: string })[];
  trips: number;
  places: number;
}
export function beenIn(d: Pick<Places, 'points' | 'trips'>, stamps: PassportStamp[], years: string[]): Been {
  if (!years.length) return { spots: [], stamps: [], trips: 0, places: 0 };
  const spots = d.points.map((p) => ({
    lat: p.lat, lon: p.lon, place: cityName(p.place),
    n: p.years ? Object.entries(p.years).reduce((n, [y, c]) => n + (within(y, years) ? c : 0), 0)
      : p.first.slice(0, 4) <= years[years.length - 1] && p.last.slice(0, 4) >= years[0] ? p.photos : 0,
  })).filter((p) => p.n > 0).sort((a, b) => b.n - a.n);
  return {
    spots,
    stamps: stamps.map((s) => ({ s, at: s.years.filter((y) => within(y, years)) })).filter(({ s, at }) => at.length || !s.years.length)
      .map(({ s, at }) => ({ ...s, when: !s.first || within(s.first.slice(0, 4), years) ? s.first : at[0] })),
    trips: d.trips.filter((t) => t.start.slice(0, 4) <= years[years.length - 1] && t.end.slice(0, 4) >= years[0]).length,
    places: new Set(spots.map((p) => p.place ?? `${p.lat},${p.lon}`)).size,
  };
}

// The map's pins: spots nearer than `near` points to a bigger one are part of it. The most photos is the biggest pin,
// sized as the page sizes them.
export interface Pin { x: number; y: number; r: number; n: number; name: string | null }
export function mapPins(spots: { x: number; y: number; n: number; name: string | null }[], near: number): Pin[] {
  const out: Pin[] = [];
  for (const s of [...spots].sort((a, b) => b.n - a.n)) {
    const p = out.find((q) => Math.hypot(q.x - s.x, q.y - s.y) < near);
    if (p) {
      p.n += s.n;
      p.name ??= s.name;
    } else out.push({ ...s, r: 0 });
  }
  const most = Math.max(1, ...out.map((p) => p.n));
  for (const p of out) p.r = 3 + 10 * Math.sqrt(p.n / most);
  return out.sort((a, b) => b.n - a.n);
}

// Names beside the pins, the most photos first, each once: right of the pin, or left, under, over or off a corner of it,
// wherever it covers no pin and no other name and stays inside the frame. One with no such spot goes without. `width`: how wide a
// name is written. `lines`: points along lines drawn on the map, which a name keeps off when it has a choice.
export interface PinName { name: string; x: number; y: number; anchor: 'start' | 'middle' | 'end' }
export function pinNames(pins: Pin[], frame: { x0: number; y0: number; x1: number; y1: number }, width: (s: string) => number, most: number, size = 11, lines: { x: number; y: number }[] = []): PinName[] {
  const out: PinName[] = [], boxes: { x0: number; y0: number; x1: number; y1: number }[] = [], seen = new Set<string>();
  for (const p of pins) {
    if (out.length >= most) break;
    if (!p.name || seen.has(p.name)) continue;
    const w = width(p.name), g = p.r + 4;
    const ways: PinName[] = [
      { name: p.name, x: p.x + g, y: p.y + size * 0.35, anchor: 'start' }, { name: p.name, x: p.x - g, y: p.y + size * 0.35, anchor: 'end' },
      { name: p.name, x: p.x, y: p.y + g + size * 0.8, anchor: 'middle' }, { name: p.name, x: p.x, y: p.y - g, anchor: 'middle' },
      ...([[1, -1], [1, 1], [-1, -1], [-1, 1]] as const).map(([sx, sy]): PinName => ({ name: p.name!, x: p.x + sx * (p.r * 0.7 + 3), y: p.y + sy * (p.r * 0.7 + 2) + (sy > 0 ? size * 0.8 : 0), anchor: sx > 0 ? 'start' : 'end' })),
    ];
    let best: { l: PinName; b: (typeof boxes)[number]; on: number } | null = null;
    for (const l of ways) {
      const x0 = l.anchor === 'start' ? l.x : l.anchor === 'end' ? l.x - w : l.x - w / 2;
      const b = { x0: x0 - 4, x1: x0 + w + 4, y0: l.y - size * 0.95, y1: l.y + size * 0.4 };
      if (b.x0 < frame.x0 || b.x1 > frame.x1 || b.y0 < frame.y0 || b.y1 > frame.y1) continue;
      if (pins.some((q) => q !== p && q.x + q.r > b.x0 && q.x - q.r < b.x1 && q.y + q.r > b.y0 && q.y - q.r < b.y1)) continue;
      if (boxes.some((c) => c.x1 > b.x0 && c.x0 < b.x1 && c.y1 > b.y0 && c.y0 < b.y1)) continue;
      const on = lines.filter((q) => q.x > b.x0 && q.x < b.x1 && q.y > b.y0 && q.y < b.y1).length;
      if (!best || on < best.on) best = { l, b, on };
      if (!on) break;
    }
    if (best) {
      out.push(best.l);
      boxes.push(best.b);
      seen.add(p.name);
    }
  }
  return out;
}

// The passport's stamps on a page `w` by `h`: rows as even as they come, each stamp in a cell of its own, as big as its
// row lets it be (so a row of two is bigger than a row of three, as stamps are all sizes), turned a little and off center,
// so none covers another or runs off the page. As many rows as fill the page the most, the smallest stamps counting
// double. `ratio`: a stamp's width over its height. Centers, the stamp's width, and its turn in degrees; `rand` 0 to 1
// for a stamp and a purpose.
export interface Stamped { x: number; y: number; w: number; turn: number }
export function layStamps(n: number, w: number, h: number, ratio: number, biggest: number, rand: (i: number, what: number) => number): Stamped[] {
  if (!n) return [];
  const spare = 0.91; // of its cell, so there's room to turn and to be off center
  const rowsOf = (rows: number) => {
    const at = Array.from({ length: rows }, (_, r) => ({ from: Math.floor((r * n) / rows), to: Math.floor(((r + 1) * n) / rows) }));
    const least = w / Math.max(...at.map((r) => r.to - r.from));
    const sizes = at.map((r) => Math.min((w / (r.to - r.from)) * spare, least * spare * 1.4, biggest));
    const tall = sizes.reduce((a, s) => a + s / ratio / spare, 0), k = Math.min(1, h / tall);
    return { at, sizes: sizes.map((s) => s * k), good: at.reduce((a, r, i) => a + (r.to - r.from) * (sizes[i] * k) ** 2, 0) * Math.min(...sizes) * k, left: Math.max(0, h - tall) / rows };
  };
  let best = rowsOf(1);
  for (let r = 2; r <= n; r++) {
    const o = rowsOf(r);
    if (o.good > best.good * 1.0001) best = o;
  }
  const out: Stamped[] = [];
  let top = 0;
  best.at.forEach(({ from, to }, r) => {
    const size = best.sizes[r], cw = w / (to - from), ch = size / ratio / spare + best.left;
    for (let i = from; i < to; i++) {
      // Turned as far as its cell lets it, 9 degrees at most.
      let turn = (rand(i, 0) * 2 - 1) * 9;
      const wide = (t: number) => { const a = (Math.abs(t) * Math.PI) / 180; return [size * Math.cos(a) + (size / ratio) * Math.sin(a), (size / ratio) * Math.cos(a) + size * Math.sin(a)]; };
      while (Math.abs(turn) > 0.5 && (wide(turn)[0] > cw || wide(turn)[1] > ch)) turn *= 0.8;
      const [bw, bh] = wide(turn);
      const dx = Math.min(Math.max(0, cw - bw) / 2, size * 0.3), dy = Math.min(Math.max(0, ch - bh) / 2, size * 0.2);
      out.push({ x: (i - from + 0.5) * cw + (rand(i, 1) * 2 - 1) * dx, y: top + ch / 2 + (rand(i, 2) * 2 - 1) * dy, w: size, turn });
    }
    top += ch;
  });
  return out;
}

// Which way to write the dates, one way for the whole page: the fullest that as many stamps have room for as any other
// way (`shown`: for each way, fullest first, which stamps have room for it).
export function dateForm(shown: boolean[][]): number {
  const n = shown.map((f) => f.filter(Boolean).length);
  return Math.max(0, n.indexOf(Math.max(...n)));
}

// What a stamp says, laid out in its middle: how you came, the flag, the country on one line or parted into two or
// three, and the date. Whatever a small stamp has no room for goes, the flag last,
// so what's left is easy to read and never reaches the stamp's edge. `width`: how wide some text is at a size and width.
export interface StampShape { shape: string; w: number; h: number; inset: number }
export interface StampText { top: string | null; flag: number; lines: { text: string; wdth: number }[]; date: string | null; px: number; small: number }
export function stampText(at: StampShape, k: number, words: string, top: string | null, date: string,
  width: (s: string, px: number, weight: number, wdth: number, spacing: number) => number): StampText {
  const px = Math.max(9, Math.min(17, 11.5 * k)), small = Math.max(9, 9.2 * k), biggest = Math.max(12.5, (at.shape === 'rect' ? 27 : 24) * k);
  const a = at.w / 2 - at.inset, b = at.h / 2 - at.inset;
  const round = at.shape !== 'rect';
  // How wide the inside is, `y` off its middle.
  const room = (y: number) => (round ? 2 * a * Math.sqrt(Math.max(0, 1 - (y / b) ** 2)) : 2 * a - 2);
  const tall = 2 * b * (round ? 0.9 : 0.98);
  const over = top ? small * 1.15 : 0, line = px * 1.1, foot = k > 0.62 && date ? small * 1.2 : 0;
  const ws = words.split(/\s+/);
  const parted = (n: number, of = ws): string[] => { // the split into n lines whose longest is shortest
    if (n === 1) return [of.join(' ')];
    let best: string[] = [], len = Infinity;
    for (let i = 1; i <= of.length - n + 1; i++) {
      const o = [of.slice(0, i).join(' '), ...parted(n - 1, of.slice(i))], l = Math.max(...o.map((x) => x.length));
      if (l < len) [best, len] = [o, l];
    }
    return best;
  };
  let best: StampText | null = null, most = -Infinity;
  for (let n = 1; n <= Math.min(3, ws.length); n++) {
    for (const [t, d, f] of [[over, foot, true], [0, foot, true], [0, 0, true], [0, 0, false]] as [number, number, boolean][]) {
      const flag = f ? Math.min(biggest, (tall - t - d - n * line) / 1.2) : 0;
      if (tall - t - d - n * line < 0 || (f && flag < 12)) continue;
      const all = t + flag * 1.2 + n * line + d;
      const lines = parted(n).map((text, i) => {
        const y0 = -all / 2 + t + flag * 1.2 + i * line, inside = room(Math.max(Math.abs(y0 + px * 0.2), Math.abs(y0 + line - px * 0.2)));
        return { text, wdth: [100, 92, 84, 76, 68, 60, 52, 45, 38, 32].find((x) => width(text, px, 800, x, k < 0.66 ? 0 : 0.03) <= inside) ?? 0 };
      });
      const wdth = Math.min(...lines.map((l) => l.wdth));
      if (!wdth) continue;
      const dated = d && width(date, small, 700, 88, 0.02) <= room(all / 2 - small * 0.2) ? date : null;
      // The easiest to read wins: letters as wide as usual, and then on fewer lines and with more said.
      const good = Math.min(wdth, 84) - (n - 1) * 9 - (f ? 0 : 60) - (t < over ? 8 : 0) - (dated || !foot ? 0 : 12) + (flag / biggest) * 10;
      if (good > most) [best, most] = [{ top: t ? top : null, flag, lines, date: dated, px, small }, good];
    }
  }
  return best ?? { top: null, flag: Math.min(biggest, tall / 1.2), lines: [], date: null, px, small }; // no room for even its name: its flag
}
