// Home (renderer/home.tsx), the window's first page: a moment from your past, a way into each thing Homecoming does, and
// a few things to try. What it shows is worked out here from what the window already has, so it can be tested.

import type { OnThisDay, OnThisDayYear } from './explore.ts';
import type { Snapshot } from './types.ts';
import { NOW } from './yourself.ts';

// "Good morning" until noon, "Good afternoon" until five, then "Good evening"; with your first name when General has it.
export function greeting(now: Date, names: string[] | undefined): string {
  const h = now.getHours();
  const part = h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
  const first = names?.find((n) => n.trim())?.trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

// One thing to ask, a different one each day: the same few for everyone, about anyone's library.
export const ASK_IDEAS = [
  'Where was I last New Year\'s?',
  'Who did I talk to most this year?',
  'What was I up to five years ago today?',
  'What did I listen to most last summer?',
  'When did I first meet my closest friend?',
  'What trips did I take last year?',
  'What was I curious about last month?',
];
export function askIdea(now: Date): string {
  const day = Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);
  return ASK_IDEAS[((day % ASK_IDEAS.length) + ASK_IDEAS.length) % ASK_IDEAS.length];
}

// The year to show from On This Day: the one with the most photos (the most recent of those tied); with no photos that
// day, the one with the most messages. null when the day has nothing.
export function momentOf(d: OnThisDay | null): OnThisDayYear | null {
  if (!d?.years.length) return null;
  const by = (f: (y: OnThisDayYear) => number) => [...d.years].filter((y) => f(y) > 0).sort((a, b) => f(b) - f(a) || b.year - a.year)[0] ?? null;
  return by((y) => y.photos.count) ?? by((y) => y.messages.count);
}
export const agoText = (y: OnThisDayYear) => (y.ago === 1 ? 'A year ago today' : `${y.ago} years ago today`);

// The yous Query a Past You's card shows (versions: newest first, as the app keeps them, you now first): the oldest,
// the one nearest five years back, and you now, oldest first; and the one its button texts (nearest five years back).
export function pastYous(versions: string[], now: Date): { shown: string[]; pick: string | null } {
  const past = versions.filter((v) => v !== NOW && /^\d{4}$/.test(v)).map(Number).sort((a, b) => a - b);
  if (!past.length) return { shown: versions.includes(NOW) ? [NOW] : [], pick: null };
  const want = now.getFullYear() - 5;
  const pick = past.reduce((best, y) => (Math.abs(y - want) < Math.abs(best - want) || (Math.abs(y - want) === Math.abs(best - want) && y < best) ? y : best));
  const shown = [...new Set([past[0], pick])].map(String);
  return { shown: versions.includes(NOW) ? [...shown, NOW] : shown, pick: String(pick) };
}

// Things to try, each ticked once it's been done (Settings.tried, kept by main as it's done; the iPhone by its source).
// asked: Ask has a conversation, from before this list was kept.
export type TryId = 'ask' | 'yourself' | 'people' | 'share' | 'day' | 'iphone';
export const TRY_IDS: TryId[] = ['ask', 'yourself', 'people', 'share', 'day', 'iphone'];
export interface Try { id: TryId; label: string; done: boolean }
const TRY_LABEL: Record<TryId, string> = {
  ask: 'Ask a Question', yourself: 'Text a Past You', people: 'See Your People', share: 'Share a Picture', day: 'Look Back on a Day', iphone: 'Add Your iPhone',
};
export function thingsToTry(snap: Pick<Snapshot, 'settings' | 'sources'>, asked = false): Try[] {
  const tried = new Set(snap.settings.tried ?? []);
  const iphone = snap.sources.find((v) => v.id === 'iphone_backup');
  return TRY_IDS.filter((id) => id !== 'iphone' || (iphone && iphone.section !== 'unavailable'))
    .map((id) => ({ id, label: TRY_LABEL[id], done: id === 'iphone' ? iphone!.section === 'done' : tried.has(id) || (id === 'ask' && asked) }));
}
