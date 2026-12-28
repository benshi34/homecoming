// Home (renderer/home.tsx), the window's first page: a moment from your past, a way into each thing Homecoming does, and
// a few things to try. What it shows is worked out here from what the window already has, so it can be tested.

import { BY_ID } from './catalog.ts';
import { collected } from './collection.ts';
import { EXPLORE_FROM, type OnThisDay, type OnThisDayYear } from './explore.ts';
import { strongFind, usedALot } from './hub.ts';
import { inQueue, listFor } from './lists.ts';
import { BIG_SERVICES, POPULARITY, recommended } from './progress.ts';
import type { FoundService, Snapshot, SourceView } from './types.ts';
import { NOW } from './yourself.ts';

// "Good morning" until noon, "Good afternoon" until five, then "Good evening"; with your first name when General has it.
export function greeting(now: Date, names: string[] | undefined): string {
  const h = now.getHours();
  const part = h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
  const first = names?.find((n) => n.trim())?.trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

// The day, as a number that goes up by one at midnight here.
export const dayNumber = (now: Date) => Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);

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
  const day = dayNumber(now);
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

// This Mac's sources on their first read: what Home, Explore and Query a Past You say is on its way, rather than that
// there's nothing. Not one read again (the daily read), whatever it found before.
export const firstRead = (views: SourceView[]) => views.filter((v) => v.group === 'mac' && v.section === 'working' && !v.needsYou && !v.ranAt);
// "Messages, Photos and 5 more"
export function someOf(names: string[], n = 2): string {
  if (names.length <= n + 1) return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${names.slice(0, n).join(', ')} and ${names.length - n} more`;
}

// Things to try, each ticked once it's been done (Settings.tried, kept by main as it's done; the iPhone by its source).
// asked: Ask has a conversation, from before this list was kept.
export type TryId = 'ask' | 'yourself' | 'people' | 'share' | 'day' | 'iphone';
export const TRY_IDS: TryId[] = ['ask', 'yourself', 'people', 'share', 'day', 'iphone'];
export interface Try { id: TryId; label: string; done: boolean }
const TRY_LABEL: Record<TryId, string> = {
  ask: 'Ask a Question', yourself: 'Text a Past You', people: 'See Your People', share: 'Share a Picture', day: 'Look Back on a Day', iphone: 'Add Your iPhone',
};
const CHATS = ['imessage', 'iphone_backup', 'instagram', 'facebook', 'discord', 'whatsapp', 'whatsapp_chats'];
// iphone: suggested already, as a source to add, or added and on its way in: it isn't said twice.
export function thingsToTry(snap: Pick<Snapshot, 'settings' | 'sources'>, asked = false, suggested = false): Try[] {
  const tried = new Set(snap.settings.tried ?? []);
  const phone = snap.sources.find((v) => v.id === 'iphone_backup');
  const iphone = phone?.section === 'todo' && (suggested || phone.queued || phone.deferred) ? undefined : phone;
  // A picture to share is of your people: it waits for some chats.
  const chats = snap.sources.some((v) => CHATS.includes(v.id) && v.section === 'done' && v.records > 0);
  return TRY_IDS.filter((id) => (id !== 'iphone' || (iphone && iphone.section !== 'unavailable')) && (id !== 'share' || chats || tried.has(id)))
    .map((id) => ({ id, label: TRY_LABEL[id], done: id === 'iphone' ? iphone!.section === 'done' : tried.has(id) || (id === 'ask' && asked) }));
}

// ---------------------------------------------------------------- what to add next

// A source to add next: one of the app's, or a service found in your data that isn't in the app yet (slug). why: the
// one thing it would do for you, when there's one that's true.
export interface Suggestion {
  id: string; // "found:<slug>" for a service not in the app yet
  slug?: string;
  name: string;
  group: string;
  why?: { opens: OpenedPage } | { app: string } | { visits: number } | { signedIn: true } | { here: true };
}
export const SUGGESTED = 3; // shown at once

// Explore's pages a source could open, the ones fewest sources bring first. A page can also be open from sources it
// doesn't name (more chat apps; Google's and Spotify's ad data; posts and AI chats): with one of those in, nothing's
// said. Nor when a source that would open it is on its way.
const OPENS = ['movement', 'listening', 'places', 'curiosity', 'watching', 'they-know', 'made', 'people'] as const;
export type OpenedPage = (typeof OPENS)[number];
const ALSO_FROM: Partial<Record<OpenedPage, string[]>> = { people: CHATS, 'they-know': ['google_takeout', 'spotify'],
  made: ['editor_history', 'notion_local', 'notion', 'chatgpt', 'claude_ai', 'x', 'reddit'] };
// Google has your listening only if you use YouTube Music: it isn't promised.
const opens = (id: string, p: OpenedPage) => EXPLORE_FROM[p].includes(id) && !(p === 'listening' && id === 'google_takeout');

// That you use it, by what your data says: its app on your iPhone or Mac, or how often you've been to its site.
function used(fs: FoundService[] = []): { app: string } | { visits: number } | undefined {
  const app = fs.flatMap((f) => f.apps)[0];
  const visits = Math.max(0, ...fs.filter(usedALot).map((f) => f.visits));
  return app ? { app: / on your (iPhone|Mac)$/.exec(app)?.[1] ?? 'Mac' } : visits ? { visits } : undefined;
}

// One worth suggesting: this Mac's and your iPhone's, and the accounts and services most people have. Using another a lot
// (a restaurant's app is on your iPhone) doesn't make it one: it's in Add More.
const big = (slug?: string) => !!slug && BIG_SERVICES.includes(slug);
const important = (v: SourceView) => v.group === 'iphone' || v.group === 'mac' || POPULARITY.includes(v.id) || big(BY_ID[v.id]?.slug);

// What Add More offers that's important, best first: your iPhone; what you use, and what would open a page of Explore;
// the rest by how many people use them. Never one you've set aside, and an optional one only when you use it.
export function suggestions(snap: Pick<Snapshot, 'sources' | 'discovery'>): Suggestion[] {
  const all = snap.sources;
  const have = new Set(collected(all).map((v) => v.id));
  const queued = all.filter(inQueue);
  const closed = OPENS.filter((p) => ![...EXPLORE_FROM[p], ...(ALSO_FROM[p] ?? [])].some((id) => have.has(id)) && !queued.some((v) => opens(v.id, p)));
  const uses = (v: SourceView) => used(snap.discovery?.accounts?.[v.id]) ?? (v.signIn?.state === 'in' ? { signedIn: true as const } : undefined);
  const rank = (v: SourceView) => (v.group === 'iphone' ? 0 : v.group === 'mac' ? 1 : 2 + (POPULARITY.indexOf(v.id) + 1 || POPULARITY.length + 1));
  const from = listFor('more', all).flatMap((g) => g.rows)
    .filter((v) => important(v) && !v.deferred && !BY_ID[v.id]?.manualDone && (!v.optional || !!uses(v)))
    .map((v) => ({ v, score: (v.group === 'iphone' ? 50 : v.group === 'mac' || uses(v) ? 20 : 0)
      + (closed.some((p) => opens(v.id, p)) ? 10 : 0) - (v.unpicked ? 5 : 0) - (v.optional ? 8 : 0) }));
  const found = recommended((snap.discovery?.found ?? []).filter((f) => strongFind(f) && big(f.slug)));
  const ranked = [
    ...from.sort((a, b) => b.score - a.score || rank(a.v) - rank(b.v)).map(({ v, score }) => ({ v, score, f: undefined })),
    ...found.map((f) => ({ v: undefined, score: 20, f })),
  ].sort((a, b) => b.score - a.score);
  // Each page is said of one source, the first that would open it.
  const said = new Set<OpenedPage>();
  const why = (v: SourceView): Suggestion['why'] => {
    const page = closed.find((p) => !said.has(p) && opens(v.id, p));
    if (page) {
      said.add(page);
      return { opens: page };
    }
    return uses(v) ?? (v.group === 'mac' ? { here: true } : undefined);
  };
  return ranked.map(({ v, f }) => (v ? { id: v.id, name: v.name, group: v.group, why: why(v) }
    : { id: `found:${f!.slug}`, slug: f!.slug, name: f!.name, group: 'web', why: used([f!]) }));
}

// The ones shown: each stays where it is until it's added (kept: just added, shown as that for a moment), and then the
// next takes its place.
export function fillPlaces<T extends string>(was: T[], ranked: T[], kept: ReadonlySet<T> = new Set(), n = SUGGESTED): T[] {
  const next = ranked.filter((id) => !was.includes(id));
  return Array.from({ length: n }, (_, i) => (was[i] && (kept.has(was[i]) || ranked.includes(was[i])) ? was[i] : next.shift())).filter((id): id is T => !!id);
}
