// Home's finds: a few particular things from Explore (a trip, the people of a year, a song you wore out), a different few
// each day, each opening the page it's from. Which ones, and in what places, is worked out here; renderer/home_finds.tsx
// draws them. Only what's good to come across: no searches, nor what companies know about you, nor a hard day.

import type { CoreMemories, FirstItem, Firsts, Journeys, Leg, Listening, Movement, OnThisDay, OnThisDayYear, People, Person, Places, StepDay, Trip, YearStory } from './explore.ts';
import { fillPlaces, momentOf } from './home.ts';

export type FindId = 'on-this-day' | 'trip' | 'year' | 'core' | 'people' | 'listening' | 'movement' | 'journeys' | 'firsts';
// Explore's tile for each: where the find is, on Explore's home.
export const FIND_TILE: Record<FindId, Exclude<FindId, 'trip'> | 'places'> = {
  'on-this-day': 'on-this-day', trip: 'places', year: 'year', core: 'core', people: 'people', listening: 'listening', movement: 'movement', journeys: 'journeys', firsts: 'firsts',
};
// The ones with pictures enough to be the big one; and the rest.
const LEADS: FindId[] = ['on-this-day', 'trip', 'year', 'core'];
const OTHERS: FindId[] = ['people', 'listening', 'movement', 'journeys', 'firsts'];

const frac = (x: number) => x - Math.floor(x);
// One of a list for the day: spread through it, so one day's isn't the next's and they all come around.
export function ofDay<T>(list: T[], day: number, salt = 0): T | null {
  return list.length ? list[Math.floor(frac(day * 0.6180339887 + salt * 0.7548776662) * list.length)] : null;
}
// A number from 0 to 1 that's the same all day, for each thing being put in order.
function draw(day: number, i: number): number {
  let h = Math.imul(day ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32;
}

// The day's order: the big one (each of its kind in turn), then the rest shuffled, with On This Day always near the top
// (it's about today).
export function dailyOrder(day: number): FindId[] {
  const lead = LEADS[((day % LEADS.length) + LEADS.length) % LEADS.length];
  const rest = [...LEADS, ...OTHERS].filter((id) => id !== lead && id !== 'on-this-day')
    .map((id, i) => [draw(day, i), id] as const).sort((a, b) => a[0] - b[0]).map(([, id]) => id);
  if (lead !== 'on-this-day') rest.splice(draw(day, 99) < 0.5 ? 0 : 1, 0, 'on-this-day');
  return [lead, ...rest];
}

// What each find is, from its page's artifact: undefined while that's on its way, null when there's none.
export interface Library {
  onThisDay?: OnThisDay | null; places?: Places | null; year?: YearStory | null; people?: People | null; listening?: Listening | null;
  movement?: Movement | null; journeys?: Journeys | null; firsts?: Firsts | null;
  core?: Pick<CoreMemories, 'moments'> | null; // as shown: your own feelings in place of the rules', without the ones you hid
}
export interface Finds {
  'on-this-day'?: OnThisDayYear | null;
  trip?: Trip | null;
  year?: YearStory | null;
  core?: CoreMemories['moments'][number] | null;
  people?: { year: string; who: Person[] } | null;
  listening?: { year: string; name: string; plays: number } | null;
  movement?: { year: string; day: StepDay; place: string | null; goal: number } | null;
  journeys?: { year: string; km: number; flights: number; legs: Leg[] } | null;
  firsts?: FirstItem | null;
}

const from = <T, R>(a: T | null | undefined, f: (a: T) => R | null): R | null | undefined => (a ? f(a) : a as null | undefined);
const MOST = 0.4; // of the memories, by how much they stand out: the ones that can come up

export function findsOf(lib: Library, day: number, today: string): Finds {
  const trip = from(lib.places, (d) => {
    const seen = d.trips.filter((t) => t.sample.length > 0 && t.end < today);
    const real = seen.filter((t) => t.days >= 3 && t.photos >= 10);
    return ofDay(real.length ? real : seen, day, 1);
  });
  return {
    'on-this-day': from(lib.onThisDay, momentOf),
    trip,
    year: from(lib.year, (d) => (d.years.length ? d : null)),
    // A warm one with a photo, among those that stand out most; not the trip already here.
    core: from(lib.core, (d) => {
      if (d.moments.length < 3) return null; // its page is still locked
      const warm = d.moments.filter((m) => ['joy', 'love', 'calm'].includes(m.feeling) && m.cover !== null && m.kind !== 'talk' && !(trip && (m.trip === trip.id || (m.start <= trip.end && m.end >= trip.start))));
      const best = [...warm].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
      return ofDay(best.slice(0, Math.max(8, Math.ceil(best.length * MOST))), day, 2);
    }),
    people: from(lib.people, (d) => {
      const years = [...new Set(d.people.flatMap((p) => Object.keys(p.years)))].sort();
      const of = (y: string) => d.people.filter((p) => (p.years[y] ?? 0) >= 20).sort((a, b) => b.years[y] - a.years[y]).slice(0, 5);
      const y = ofDay(years.filter((x) => of(x).length >= 3), day, 3);
      return y ? { year: y, who: of(y) } : null;
    }),
    listening: from(lib.listening, (d) => {
      if (d.plays < 50) return null;
      const y = ofDay(Object.keys(d.years).filter((x) => (d.years[x].top_artists[0]?.plays ?? 0) >= 15).sort(), day, 4);
      return y ? { year: y, name: d.years[y].top_artists[0].name, plays: d.years[y].top_artists[0].plays } : null;
    }),
    movement: from(lib.movement, (d) => {
      if (d.days < 14) return null;
      const y = ofDay(Object.keys(d.years).filter((x) => d.years[x].days >= 30 && d.years[x].best.steps > d.goal).sort(), day, 5);
      if (!y) return null;
      const best = d.years[y].best;
      return { year: y, day: best, place: d.years[y].top_days?.find((t) => t.date === best.date)?.place ?? null, goal: d.goal };
    }),
    journeys: from(lib.journeys, (d) => {
      const y = ofDay(Object.keys(d.by_year).filter((x) => d.by_year[x].km >= 1000 && d.legs.some((l) => l.arrived.startsWith(x))).sort(), day, 6);
      return y ? { year: y, km: d.by_year[y].km, flights: d.by_year[y].flights, legs: d.legs.filter((l) => l.arrived.startsWith(y)) } : null;
    }),
    // A country or a place you'd not been (not the first of all: that's where your photos begin, home most likely), or
    // someone you'd not written to.
    firsts: from(lib.firsts, (d) => {
      if (d.items.length < 3) return null;
      const been = (kind: FirstItem['kind']) => d.items.filter((i) => i.kind === kind && !/^(home|work)$/i.test(i.what)).sort((a, b) => (a.ts < b.ts ? -1 : 1)).slice(1);
      const far = [...been('country'), ...been('place')];
      return ofDay(far.length >= 3 ? far : d.items.filter((i) => i.kind === 'person' || far.includes(i)), day, 7);
    }),
  };
}

// The places on Home, the big one first: the day's order, with what isn't there passed over. One still on its way has its
// place kept, at first ('hold'), then only if there's nothing ready to take it ('spare'), or not at all ('none'). One shown
// stays where it is (was: what's in each place now), and only an empty place is filled, by the next. Six, or else three,
// two or one: what the grid lays out without a gap.
export function placeFinds(was: FindId[], order: FindId[], finds: Finds, coming: 'hold' | 'spare' | 'none' = 'hold'): FindId[] {
  const ready = order.filter((id) => finds[id]), wait = order.filter((id) => finds[id] === undefined);
  const can = coming === 'hold' ? order.filter((id) => finds[id] !== null) : coming === 'spare' ? [...ready, ...wait] : ready;
  if (!can.length) return [];
  const stays = coming === 'hold' ? was : was.map((id) => (finds[id] ? id : '' as FindId)); // '': an empty place
  const lead = can.includes(stays[0]) ? stays[0] : can.find((id) => LEADS.includes(id) && !stays.includes(id)) ?? can.find((id) => LEADS.includes(id)) ?? can[0];
  const all = [lead, ...fillPlaces(stays.slice(1).map((id) => (id === lead ? '' as FindId : id)), can.filter((id) => id !== lead), new Set(), 5)];
  return all.slice(0, all.length >= 6 ? 6 : Math.min(3, all.length));
}
