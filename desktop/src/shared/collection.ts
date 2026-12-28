// Your collection, for the Sources page's Collected tab: what py/collection.py says about every collected source, and
// the achievements worked out from it and from where your sources stand. Every achievement is about your own library:
// nothing compares you with other people.

import { count, toCome } from './format.ts';
import { inQueue } from './lists.ts';
import type { SourceView } from './types.ts';

export interface SourceStats {
  total: number;
  count: number; // of its main kind, when it's most of them; else total
  unit: [string, string]; // "message", "messages"; or "record", "records"
  years: Record<string, number>; // "2019" -> records
  months?: Record<string, number>; // "2026-03" -> records, when it covers a year or two
  first: string | null; // ISO day
  last: string | null;
  fact: { label: string; value: string; detail?: string | null } | null;
}

export interface CollectionStats {
  sources: Record<string, SourceStats>;
  records: number; // what you did (glance.py's count: not Health's raw samples, contacts, ads...)
  messages: number;
  photos: number;
  emails?: number; // kept from before emails were counted: none
  mine: { messages: number; hours: number[]; streak: [number, string | null, string | null] };
  first: string | null;
  last: string | null;
  stale?: boolean; // kept from before the library last changed: the new one is on its way
}

// Achievements (Collected's): a medal for each kind of thing you've brought home, climbing six tiers, and one-offs.
export const TIERS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Diamond+'] as const;

export interface Track {
  id: string;
  title: string;
  glyph: string; // icons.tsx
  tier: number; // -1: not yet Bronze; 0 Bronze ... 5 Diamond+
  steps: number[]; // what each tier takes, Bronze first
  takes: string[]; // the same in words: "10 sources"
  detail: string; // where you are: "19 sources"
  goal?: string; // the tier after: "Diamond at 25 sources"
  progress?: number; // 0..1 of the way from this tier to the next
}

export interface OneOff {
  id: string;
  title: string;
  glyph: string;
  earned: boolean;
  detail: string; // earned: what it says about you; not yet: what it takes
  next?: Next; // not yet: where to go for it
}

// Where a one-off not yet earned takes you: the one source it's about, or, when any of several would do, the tab they're
// in (never the first of them, which you didn't ask for).
export type Next = { source: string } | { tab: 'progress' | 'more' };

export interface Achievements {
  tracks: Track[];
  oneOffs: OneOff[];
  earned: number; // tiers reached across the tracks, and one-offs earned
  of: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const years = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (365.25 * 864e5);

// Collected: in your library, not a setup check, and not just a setting you changed by hand (it has records).
export const collected = (all: SourceView[]) => all.filter((v) => v.section === 'done' && v.group !== 'setup' && v.records > 0);

// Which library the collection is of: it changes with any source's records.
export const collectionKey = (all: SourceView[]) => collected(all).map((v) => `${v.id}:${v.records}`).sort().join(',');

// The way to a full library, marked at 50, 100 and 200 sources. Each stretch is a third of the bar, so the first is as far
// along as the last, though it's fewer.
export const SOURCE_STOPS = [50, 100, 200];
export function towardStop(n: number): { share: number; next: number | null; left: number; reached: number } {
  const reached = SOURCE_STOPS.filter((s) => n >= s).length;
  const next = SOURCE_STOPS[reached] ?? null;
  const from = reached ? SOURCE_STOPS[reached - 1] : 0;
  return { reached, next, left: next === null ? 0 : next - n, share: next === null ? 1 : (reached + (n - from) / (next - from)) / SOURCE_STOPS.length };
}

// Each track's tiers, Bronze to Diamond+: Bronze comes with the first good look, Diamond+ is a lifetime's worth.
// Sources: this Mac and an iPhone have about 30, and the top three are the bar's stops (SOURCE_STOPS).
export const STEPS = {
  sources: [1, 10, 25, ...SOURCE_STOPS],
  records: [1e3, 1e4, 1e5, 5e5, 1e6, 5e6],
  years: [1, 3, 5, 10, 15, 20],
  messages: [1e3, 1e4, 5e4, 1e5, 2.5e5, 5e5],
  photos: [100, 1e3, 5e3, 1e4, 5e4, 1e5],
  emails: [100, 1e3, 1e4, 5e4, 1e5, 2.5e5],
  streak: [7, 30, 100, 365, 730, 1000], // days in a row you wrote to someone
};

export function achievements(all: SourceView[], stats: CollectionStats | null, records: number): Achievements {
  const have = collected(all);
  // What would earn a one-off: those not collected that can be (not skipped or missing from this Mac).
  const toGet = (pred: (v: SourceView) => boolean): Next | undefined => {
    const left = all.filter((v) => pred(v) && v.group !== 'setup' && (v.section === 'todo' || v.section === 'working'));
    return left.length === 1 ? { source: left[0].id } : left.length ? { tab: left.some(inQueue) ? 'progress' : 'more' } : undefined;
  };
  const tracks: Track[] = [];
  const track = (id: keyof typeof STEPS, title: string, glyph: string, n: number, one: string, tail = '') => {
    const say = (x: number) => `${plural(x, one)}${tail}`;
    const steps = STEPS[id];
    const tier = steps.filter((x) => n >= x).length - 1;
    const after = steps[tier + 1];
    const from = tier >= 0 ? steps[tier] : 0;
    tracks.push({ id, title, glyph, tier, steps, takes: steps.map(say), detail: say(n),
      ...(after !== undefined ? { goal: `${TIERS[tier + 1]} at ${say(after)}`, progress: Math.max(0, Math.min(1, (n - from) / (after - from))) } : {}) });
  };
  track('sources', 'Sources', 'layers', have.length, 'source');
  track('records', 'Records', 'sparkle', records, 'record');
  const oneOffs: OneOff[] = [];
  const one = (id: string, title: string, glyph: string, earned: boolean, earnedSay: string, takes: string, next?: Next) =>
    oneOffs.push({ id, title, glyph, earned, detail: earned ? earnedSay : takes, ...(earned ? {} : { next }) });
  if (stats) {
    // To today at the latest: a calendar can hold days still to come.
    const today = new Date().toISOString().slice(0, 10);
    const span = stats.first && stats.last ? Math.floor(years(stats.first, stats.last < today ? stats.last : today) + 0.01) : 0;
    track('years', 'Years Back', 'hourglass', Math.max(0, span), 'year');
    tracks.at(-1)!.detail = !stats.first ? 'Nothing dated yet' : toCome(stats.first, new Date()) ? 'All still to come' : `Back to ${stats.first.slice(0, 4)}, ${plural(span, 'year')}`;
    track('messages', 'Messages', 'bubbles', stats.messages, 'message');
    track('photos', 'Photos', 'camera', stats.photos, 'photo');
    track('emails', 'Emails', 'envelope', stats.emails ?? 0, 'email');
    if (stats.mine.messages) track('streak', 'Writing Streak', 'compose', stats.mine.streak[0], 'day', ' in a row');
  }
  const mac = all.filter((v) => v.group === 'mac' && v.section !== 'unavailable');
  if (mac.length) {
    const left = mac.filter((v) => v.section !== 'done');
    const done = mac.length - left.length;
    one('mac', 'Every Mac Source', 'laptop', !left.length, `All ${count(mac.length)} from this Mac`, `${count(done)} of ${count(mac.length)} from this Mac`, toGet((v) => v.group === 'mac'));
  }
  const phone = all.filter((v) => v.group === 'iphone' && v.section !== 'unavailable');
  if (phone.length) one('iphone', 'Your iPhone Too', 'iphone', phone.some((v) => v.section === 'done'), 'Your iPhone\'s backup is in', 'Back up your iPhone to this Mac', toGet((v) => v.group === 'iphone'));
  const web = have.filter((v) => v.group === 'web' || v.group === 'guided').length;
  one('account', 'From Your Accounts', 'globe', web > 0, plural(web, 'account export'), 'Add your first account export', toGet((v) => v.group === 'web' || v.group === 'guided'));
  // When you write: a trait, shown once it's yours (it isn't something to collect toward).
  if (stats) {
    const sent = stats.mine.hours.reduce((a, b) => a + b, 0);
    if (sent >= 200) {
      const share = (hs: number[]) => hs.reduce((a, h) => a + stats.mine.hours[h], 0) / sent;
      const night = share([23, 0, 1, 2, 3]);
      const morning = share([5, 6, 7]);
      const oneIn = (x: number) => (x >= 0.5 ? `${Math.round(x * 100)}%` : `1 in ${Math.round(1 / x)}`);
      if (night >= 0.2) one('night', 'Night Owl', 'moon', true, `${oneIn(night)} of your messages after 11 pm`, '');
      if (morning >= 0.15) one('early', 'Early Bird', 'sun', true, `${oneIn(morning)} of your messages before 8 am`, '');
    }
  }
  return { tracks, oneOffs: [...oneOffs.filter((o) => o.earned), ...oneOffs.filter((o) => !o.earned)],
    earned: tracks.reduce((a, t) => a + t.tier + 1, 0) + oneOffs.filter((o) => o.earned).length, of: tracks.length * TIERS.length + oneOffs.length };
}

export const METALS = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'diamondplus'];

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m: string) => `${MONTH[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

// A Collected card's bars (collected.tsx): a bar a year (the last 15), or a bar a month when it covers a year or two; and the span they cover.
export function cardBars(s?: SourceStats): { bars: { key: string; label: string; n: number }[]; span: string } {
  if (!s?.first) return { bars: [], span: ' ' };
  const ms = s.months ? Object.keys(s.months) : [];
  if (ms.length) {
    const bars: { key: string; label: string; n: number }[] = [];
    for (let y = Number(ms[0].slice(0, 4)), m = Number(ms[0].slice(5, 7)); ; m === 12 ? (y++, m = 1) : m++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      bars.push({ key, label: monthName(key), n: s.months![key] ?? 0 });
      if (key >= ms[ms.length - 1] || bars.length >= 24) break;
    }
    const [a, b] = [ms[0], ms[ms.length - 1]];
    const span = a === b ? monthName(a) : a.slice(0, 4) === b.slice(0, 4) ? `${MONTH[Number(a.slice(5, 7)) - 1]}–${monthName(b)}` : `${monthName(a)}–${monthName(b)}`;
    return { bars, span };
  }
  const ys = Object.keys(s.years);
  if (!ys.length) return { bars: [], span: ' ' };
  const last = Number(ys[ys.length - 1]);
  const from = Math.max(Number(ys[0]), last - 14);
  const bars = Array.from({ length: last - from + 1 }, (_, k) => String(from + k)).map((y) => ({ key: y, label: y, n: s.years[y] ?? 0 }));
  return { bars, span: s.first.slice(0, 4) === s.last?.slice(0, 4) ? s.first.slice(0, 4) : `${s.first.slice(0, 4)}–${s.last!.slice(0, 4)}` };
}
