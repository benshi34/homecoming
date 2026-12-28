// How far along the whole collection is, and the Setup Assistant's pages. Both are
// derived from the per-source views, so they move as soon as anything changes. Pure, for the tests.

import { BY_ID } from './catalog.ts';
import type { FoundService, SourceView } from './types.ts';

const HOUR = 3600_000;

export interface Waiting {
  id: string;
  name: string;
  readyFrom: number; // epoch ms: typical earliest
  readyBy: number; // epoch ms: worst case
  ready: boolean; // past the typical wait already
  state: NonNullable<SourceView['onTheWay']>; // what its page says: an email said it's ready, it's late...
}

export interface Progress {
  collected: number;
  applicable: number;
  percent: number;
  toDo: number; // things that need the person right now
  waiting: Waiting[];
}

// What the percentage is of: everything that applies, and an optional one once you've collected it. One not added yet
// (status.ts later) or set aside for now doesn't count: saying Not now to one never puts you further from done.
const counts = (v: SourceView) => v.section !== 'unavailable' && !v.later && !v.deferred && (!v.optional || v.section === 'done');
export function progress(views: SourceView[], now: Date): Progress {
  // One done with nothing to collect (Messages in iCloud turned on) isn't a source you have, here or in Collected.
  const applicable = views.filter((v) => v.group !== 'setup' && counts(v) && !(v.section === 'done' && v.records <= 0));
  const collected = applicable.filter((v) => v.section === 'done').length;
  // On the way: asked for and not in yet (not one whose download couldn't be used, or that's waiting on you otherwise).
  const waiting: Waiting[] = views
    .filter((v) => v.group === 'web' && counts(v) && v.requestedAt && v.onTheWay)
    .map((v) => {
      const src = BY_ID[v.id];
      const t = Date.parse(v.requestedAt!);
      const [lo, hi] = src.waitHours ?? [24, 24];
      return { id: v.id, name: v.name, readyFrom: t + lo * HOUR, readyBy: t + hi * HOUR, ready: now.getTime() >= t + lo * HOUR, state: v.onTheWay! };
    })
    .sort((a, b) => a.readyFrom - b.readyFrom);
  return {
    collected, applicable: applicable.length,
    percent: applicable.length ? collected / applicable.length : 0,
    toDo: views.filter((v) => v.needsYou && !v.blockedBy && !v.optional).length,
    waiting,
  };
}

// ---------------------------------------------------------------- Setup Assistant

export type StepKind = 'welcome' | 'identity' | 'access' | 'library' | 'iphone' | 'ai' | 'done';

export interface Step {
  id: string;
  kind: StepKind;
  group: string; // the label in the step timeline
  sourceId?: string;
  pending?: boolean; // there only until its checks are in: not drawn among the steps, which would lose one a moment later
}

export const STEP_GROUPS = ['Welcome', 'Access', 'Library', 'iPhone', 'You', 'AI', 'Ready'];

// Where the library lives and whether it fits.
export const LIBRARY_SOURCES = ['corpus_location', 'disk_space', 'python_env'];
// The settings that decide how much future history survives.
export const KEEP_SOURCES = ['retention_messages', 'retention_safari', 'retention_claude', 'retention_codex', 'retention_shell',
  'retention_iphone_messages', 'retention_maps', 'retention_google'];

// The accounts most people have, roughly by how many people use each (monthly users, public figures for 2025).
// Google Photos and Drive sits with Google.
export const POPULARITY = ['google_takeout', 'google_photos_drive', 'facebook', 'instagram', 'other_mail', 'chatgpt', 'spotify', 'x',
  'maps_timeline', 'reddit', 'linkedin', 'discord', 'slack', 'notion', 'zoom', 'claude_ai'];

// The other services most people have that Homecoming reads too (popular in data/services.json, with a mapping of its own),
// by the same measure. Dating apps are left out.
export const BIG_SERVICES = ['amazon-audible', 'netflix', 'tiktok', 'snapchat', 'apple-account-itunes', 'uber'];

// Services found in your data, the ones you seem to use most first. An app you have counts most (you open it), then
// visits to its site; mail counts for less the more there is, since a big pile from one sender is mostly marketing (on a
// real Mac, plain counts put shops' newsletters above Airbnb and Venmo).
export function recommended(found: FoundService[]): FoundService[] {
  const weight = (f: FoundService) => (f.apps.length ? 1000 : 0) + 3 * f.visits + 10 * Math.sqrt(f.emails);
  return [...found].sort((a, b) => weight(b) - weight(a) || Number(!!b.export?.url) - Number(!!a.export?.url) || a.name.localeCompare(b.name));
}

// Setting up is the least there is to do: this Mac read, your iPhone (its contacts put names on everything), then who you
// are and whether to use AI. Your accounts come after, with the tutorial (tutorial.ts) and in Sources.
export function assistantSteps(views: SourceView[]): Step[] {
  const lib = views.filter((v) => LIBRARY_SOURCES.includes(v.id));
  return [
    { id: 'welcome', kind: 'welcome', group: 'Welcome' },
    { id: 'access', kind: 'access', group: 'Access' },
    // Keep pending checks until their result is known, so resuming here cannot skip an unseen problem.
    // A healthy library disappears automatically; collection needs no page of its own.
    ...(lib.some((v) => v.section === 'todo' || v.section === 'working' || v.needsYou)
      ? [{ id: 'library', kind: 'library' as const, group: 'Library', ...(lib.some((v) => v.section === 'todo' || v.needsYou) ? {} : { pending: true }) }] : []),
    { id: 'iphone', kind: 'iphone', group: 'iPhone' },
    // Once this Mac is being read, so there's data to look at: recognizing yourself in a list beats remembering
    // every address.
    { id: 'identity', kind: 'identity', group: 'You' },
    { id: 'ai', kind: 'ai', group: 'AI' },
    { id: 'done', kind: 'done', group: 'Ready' },
  ];
}

// The pages for accounts, their exports and what came after them, up to 0.6: past everything here now.
const GONE = /^(accounts|notifications|exports|export:.*|keep|added|mail|extras)$/;

// Where a saved step id lands when the step list has changed since.
export function stepIndex(steps: Step[], id: string | undefined): number {
  if (!id) return 0;
  const i = steps.findIndex((s) => s.id === id);
  if (i >= 0) return i;
  if (GONE.test(id)) return steps.length - 1;
  if (id === 'library' || id === 'mac' || id === 'history') {
    // Resume older setups, or a library problem that has just been fixed, at the next decision.
    const library = steps.findIndex((s) => s.id === 'library');
    return library >= 0 && id !== 'mac' ? library : Math.max(0, steps.findIndex((s) => s.id === 'iphone'));
  }
  return 0;
}

export function readyIn(w: Waiting, now: Date): string {
  if (w.state === 'ready') return 'ready: it said so';
  if (w.state === 'expired') return 'its link has probably expired';
  if (w.ready) return now.getTime() > w.readyBy ? 'should have arrived by now' : 'should be ready now';
  const h = (w.readyFrom - now.getTime()) / HOUR;
  if (h < 1) return 'could be ready within the hour';
  if (h < 36) return `could be ready in about ${Math.round(h)} h`;
  return `could be ready in about ${Math.round(h / 24)} days`;
}

// The tag on an "On the way" row, from what its page says: only "Ready" when the service said so.
export function wayTag(w: Waiting): { text: string; color: 'green' | 'orange' | 'secondary' } | null {
  if (w.state === 'ready') return { text: 'Ready', color: 'green' };
  if (w.state === 'due') return { text: 'Due', color: 'secondary' };
  if (w.state === 'late') return { text: 'Late', color: 'orange' };
  if (w.state === 'expired') return { text: 'Link may have expired', color: 'orange' };
  return null;
}
