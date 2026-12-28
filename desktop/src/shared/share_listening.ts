// Listening's share pictures (renderer share_listening.tsx): what they show, and their typesetting, worked out without a
// screen so it can be tested. How wide text is comes in as `Measure` (a canvas, in the app).

import type { Listening, TrackPlays } from './explore.ts';

// Listening's name for whoever made a song that doesn't say (explore.py NO_ARTIST).
const NO_ARTIST = 'Unknown artist';

// ---------------------------------------------------------------- what a picture shows

export interface Heard {
  title: string; // "2025", or "2020–2026"
  years: string[]; // for the file's name
  artists: { name: string; plays: number }[]; tracks: TrackPlays[]; // the most played first
  artistCount: number; hours: number;
}
// A year's listening, or everything ('all').
export function heardIn(d: Pick<Listening, 'years' | 'top_artists' | 'top_tracks' | 'artists' | 'minutes'>, year: string): Heard {
  const all = Object.keys(d.years).sort();
  const y = d.years[year];
  const years = y ? [year] : all;
  const from = y ?? d;
  return {
    title: years.length > 1 ? `${years[0]}–${years[years.length - 1]}` : years[0] ?? '', years,
    artists: from.top_artists.filter((a) => a.name.trim() && a.plays > 0), tracks: from.top_tracks.filter((t) => t.title.trim() && t.plays > 0),
    artistCount: from.artists, hours: Math.round(from.minutes / 60),
  };
}
export const byWhom = (t: { artist: string }) => (t.artist === NO_ARTIST ? '' : t.artist);

// An album's two sides: the first half on A (the odd one out too), the rest on B; four or fewer are one side.
export function sides<T>(tracks: T[], most = 10): T[][] {
  const xs = tracks.slice(0, most);
  if (xs.length < 5) return xs.length ? [xs] : [];
  const half = Math.ceil(xs.length / 2);
  return [xs.slice(0, half), xs.slice(half)];
}

// ---------------------------------------------------------------- type

// A line of text at a size (and a width of the font: 'condensed'…): how wide it's set, how far its ink goes over and under
// the line it sits on, and the bare edge left before its first letter's ink and after its last's.
export interface Measured { w: number; up: number; down: number; before: number; after: number }
export type Measure = (text: string, size: number, stretch?: string) => Measured;

// A name's parts a line can end after: its words; for writing without spaces (Japanese, Chinese, Thai), those words.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
export function parts(text: string): { text: string; glue: string }[] {
  return text.trim().split(/\s+/).filter(Boolean).flatMap((w, i) => {
    const glue = i ? ' ' : '';
    if (!UNSPACED.test(w)) return [{ text: w, glue }];
    return [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(w)].map((s, j) => ({ text: s.segment, glue: j ? '' : glue }));
  });
}
const graphemes = (s: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map((x) => x.segment);

// Text set as big as it goes in a box: its size and its lines. Lines end between words; a word too long for the box even
// at the smallest size is cut where the box ends, and what doesn't fit then ends in "…".
export function fitText(text: string, box: { w: number; h: number; max: number; min: number; lead: number; lines: number }, measure: Measure): { size: number; lines: string[] } {
  const ps = parts(text);
  const width = (s: string, size: number) => measure(s, size).w;
  const wrap = (size: number, cut: boolean): string[] | null => {
    const lines: string[] = [];
    let line = '';
    for (const p of ps) {
      const next = line ? line + p.glue + p.text : p.text;
      if (width(next, size) <= box.w) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = p.text;
      if (width(line, size) <= box.w) continue;
      if (!cut) return null;
      let rest = '';
      for (const g of graphemes(line)) {
        if (rest && width(rest + g, size) > box.w) {
          lines.push(rest);
          rest = '';
        }
        rest += g;
      }
      line = rest;
    }
    if (line) lines.push(line);
    return lines;
  };
  for (let size = box.max; size >= box.min; size--) {
    const lines = wrap(size, false);
    if (lines && lines.length <= box.lines && lines.length * box.lead * size <= box.h) return { size, lines };
  }
  const lines = wrap(box.min, true) ?? [];
  const room = Math.max(1, Math.min(box.lines, Math.floor(box.h / (box.lead * box.min))));
  if (lines.length <= room) return { size: box.min, lines };
  return { size: box.min, lines: [...lines.slice(0, room - 1), cutTo(`${lines[room - 1]} `, box.w, (s) => width(s, box.min))] };
}

// Text cut to a width, ending in "…".
function cutTo(text: string, w: number, width: (s: string) => number): string {
  if (width(text) <= w && text === text.trimEnd()) return text;
  let end = graphemes(text.trimEnd());
  while (end.length > 1 && width(`${end.join('').trimEnd()}…`) > w) end = end.slice(0, -1);
  return `${end.join('').trimEnd()}…`;
}

// ---------------------------------------------------------------- a festival's lineup

// A line of the poster: its names and where each starts, the dots between them, the size and width it's set in, and the
// line it sits on (from the lineup's top).
export interface LineupLine { names: { text: string; x: number }[]; dots: number[]; size: number; stretch: string; y: number; head: boolean }
interface Row { names: string[]; size: number; stretch: string }
const NARROW = 'extra-condensed';
const HEAD_WIDTHS = ['ultra-condensed', 'extra-condensed', 'condensed', 'semi-condensed', 'normal', 'semi-expanded', 'expanded'];
export const DOT = 0.17; // a dot between names, across, in ems
const AROUND = 0.27; // and the room either side of it

// A line's names, measured: how wide their ink is with `each` around the dots, and how far it goes over and under.
function set(l: Row, measure: Measure) {
  const ms = l.names.map((n) => measure(n, l.size, l.stretch));
  const ink = ms.reduce((a, m) => a + m.w, 0) - ms[0].before - ms[ms.length - 1].after;
  return { ms, ink, up: Math.max(...ms.map((m) => m.up)), down: Math.max(0, ...ms.map((m) => m.down)) };
}
// How big a line of these names is set to fill the width, edge to edge.
function fill(names: string[], w: number, measure: Measure, stretch = NARROW): number {
  let size = 40;
  for (let i = 0; i < 3; i++) size *= w / Math.max(1, set({ names, size, stretch }, measure).ink + (names.length - 1) * (DOT + 2 * AROUND) * size);
  return size;
}
// How far down from one line's foot the next one sits: its capitals' height and the gap; an accent goes into the gap.
function drop(l: Row, gap: number, measure: Measure): number {
  return gap + Math.max(measure('H', l.size, l.stretch).up, set(l, measure).up - gap * 0.62);
}

// The headliner: one to three lines, each filling the width, as tall as fits in `h`: a short name set wide, a long one
// narrow or on more lines. No letter is bigger than `most`.
function headline(name: string, w: number, h: number, most: number, gap: number, measure: Measure): Row[] {
  const ps = parts(name), n = ps.length;
  const join = (a: number, b: number) => ps.slice(a, b).map((p, i) => (i ? p.glue : '') + p.text).join('');
  const splits = [[join(0, n)]];
  for (let i = 1; i < n; i++) {
    splits.push([join(0, i), join(i, n)]);
    for (let j = i + 1; j < n; j++) splits.push([join(0, i), join(i, j), join(j, n)]);
  }
  let best: Row[] = [], score = -Infinity;
  for (const lines of splits) {
    for (const stretch of HEAD_WIDTHS) {
      // A line too short to fill the width at that size is set wider.
      const rows = lines.map((text) => {
        const at = HEAD_WIDTHS.slice(HEAD_WIDTHS.indexOf(stretch)).find((s) => fill([text], w, measure, s) <= most) ?? HEAD_WIDTHS[HEAD_WIDTHS.length - 1];
        return { names: [text], size: Math.min(most, fill([text], w, measure, at)), stretch: at };
      });
      const tall = rows.reduce((a, l, i) => a + drop(l, i ? gap : 0, measure), 0);
      if (tall > h) continue;
      // The taller the better, with its lines near one size and none short of the width.
      const sizes = rows.map((l) => l.size);
      const short = rows.reduce((a, l) => a + Math.max(0, 1 - set(l, measure).ink / w), 0);
      const s = tall * (1 - 0.35 * (Math.max(...sizes) / Math.min(...sizes) - 1)) - 160 * short - 6 * (lines.length - 1);
      if (s > score) {
        score = s;
        best = rows;
      }
    }
  }
  return best.length ? best : [{ names: [name], size: Math.min(most, fill([name], w, measure, HEAD_WIDTHS[0])), stretch: HEAD_WIDTHS[0] }];
}

// The names after the headliner, as lines that fill the width, each line about `ratio` the size of the one over it,
// from `first`: as many names on a line as brings it nearest that size. A name too long for a big line waits for a
// smaller one. The last few, too few to fill a line that small, are left off when there are plenty.
function rows(names: string[], w: number, first: number, ratio: number, min: number, measure: Measure): Row[] {
  const left = [...names];
  const out: Row[] = [];
  let aim = first, prev = Infinity;
  while (left.length) {
    const line: string[] = [];
    let size = Infinity;
    for (let i = 0; i < left.length;) {
      const next = fill([...line, left[i]], w, measure);
      if (!line.length && next < aim * 0.72 && left.length > i + 1 && aim > min * 1.3) {
        i++;
        continue;
      }
      if (line.length && (next < min * 0.92 || (size <= prev * 1.02 && Math.abs(Math.log(next / aim)) > Math.abs(Math.log(size / aim))))) break;
      line.push(...left.splice(i, 1));
      size = next;
      if (size <= aim && size <= prev) break;
    }
    if (!line.length) line.push(left.shift()!);
    size = fill(line, w, measure);
    if (!left.length && size > Math.min(prev, aim * 1.25) * 1.08) {
      if (names.length - line.length >= 12) return out;
      size = Math.min(prev, aim * 1.25);
    } else size = Math.min(size, prev * 1.08);
    out.push({ names: line, size, stretch: NARROW });
    prev = Math.min(prev, size);
    aim = Math.max(min, Math.min(aim, size) * ratio);
  }
  return out;
}

// The whole lineup, the most played first: at most `most` names, none smaller than `min`, in a box `w` by at most `h`.
export function lineup(all: string[], box: { w: number; h: number; most: number; min: number; gap: number; head: number }, measure: Measure): { lines: LineupLine[]; h: number } {
  if (!all.length) return { lines: [], h: 0 };
  const names = [all[0], ...all.slice(1, box.most).map((n) => cutTo(n, box.w, (s) => measure(s, box.min, NARROW).w))];
  const lines: LineupLine[] = [];
  let y = 0;
  // A row's names placed: what's left of the width goes around the dots, so both edges line up; a short one is centered.
  const put = (l: Row, gap: number, head: boolean) => {
    const { ms, ink, down } = set(l, measure);
    const n = l.names.length, dot = DOT * l.size;
    const each = n > 1 ? Math.min((box.w - ink - (n - 1) * dot) / (2 * (n - 1)), AROUND * l.size * 2.6) : 0;
    let x = (box.w - ink - (n - 1) * (dot + 2 * each)) / 2 - ms[0].before;
    const line: LineupLine = { names: [], dots: [], size: l.size, stretch: l.stretch, y: y + drop(l, gap, measure), head };
    l.names.forEach((text, i) => {
      line.names.push({ text, x });
      x += ms[i].w;
      if (i === n - 1) return;
      line.dots.push(x + each + dot / 2);
      x += 2 * each + dot;
    });
    lines.push(line);
    y = line.y + Math.max(0, down - l.size * 0.03);
  };
  const head = headline(names[0], box.w, names.length > 1 ? box.h * 0.46 : box.h, box.head, box.gap, measure);
  head.forEach((l, i) => put(l, i ? box.gap : 0, true));
  // The rest: of the sizes they could start and fall by, what fills the room with about two dozen names.
  const gapOf = (l: Row, i: number) => (i ? Math.max(5, Math.min(box.gap, l.size * 0.34)) : box.gap * 1.3);
  const room = box.h - y;
  let best: Row[] = [], score = -Infinity;
  for (let first = Math.min(64, Math.min(...head.map((l) => l.size)) * 0.62); names.length > 1 && first >= box.min; first *= 0.93) {
    for (const ratio of [0.92, 0.86, 0.8, 0.74, 0.68, 0.62]) {
      const fits: Row[] = [];
      let tall = 0;
      for (const l of rows(names.slice(1), box.w, first, ratio, box.min, measure)) {
        const t = tall + drop(l, gapOf(l, fits.length), measure) + Math.max(0, set(l, measure).down - l.size * 0.03);
        if (t > room) break;
        tall = t;
        fits.push(l);
      }
      const shown = fits.reduce((a, l) => a + l.names.length, 0);
      const s = Math.min(shown, 23) * 8 + Math.max(0, shown - 23) * 2 + tall * 0.8 + (fits[0]?.size ?? 0) * 0.5;
      if (s > score) {
        score = s;
        best = fits;
      }
    }
  }
  best.forEach((l, i) => put(l, gapOf(l, i), false));
  return { lines, h: y };
}
