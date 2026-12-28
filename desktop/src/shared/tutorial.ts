// The tutorial, once setting up is done: what each part of Homecoming is, one account asked for its data (so how every
// account comes home is known), and Sources, where they're followed and added. Until it's done, or skipped, Ask, Query a
// Past You and Explore stay locked. Pure, for the tests.

import type { Nav } from './lists.ts';
import type { Onboarding, SourceView } from './types.ts';

export type Part = 'tour' | 'export' | 'sources';
export interface Tutorial {
  done: Part[];
  pick?: string; // the account asked for, or 'none' when you use none of them
  doneAt?: string;
  skippedAt?: string;
}

export const PARTS: { id: Part; title: string; text: string; minutes: number }[] = [
  { id: 'tour', title: 'Look around', text: 'What each part of Homecoming is for.', minutes: 1 },
  { id: 'export', title: 'Bring an account home', text: 'Add Google, and ask for your data.', minutes: 3 },
  { id: 'sources', title: 'Watch it grow', text: 'Follow it in, and see what to add next.', minutes: 1 },
];
export const isPart = (x: unknown): x is Part => PARTS.some((p) => p.id === x);

export const tutorialOn = (o: Onboarding): boolean => !!o.done && !!o.tutorial && !o.tutorial.doneAt && !o.tutorial.skippedAt;
export const nextPart = (t: Tutorial): Part | null => PARTS.find((p) => !t.done.includes(p.id))?.id ?? null;
export const minutesLeft = (t: Tutorial): number => PARTS.filter((p) => !t.done.includes(p.id)).reduce((n, p) => n + p.minutes, 0);
export const withPart = (t: Tutorial, p: Part): Tutorial => (t.done.includes(p) ? t : { ...t, done: [...t.done, p] });

// What it unlocks: the three things to do with your library.
export const LOCKS: Nav[] = ['ask', 'yourself', 'explore'];
export const locked = (o: Onboarding, nav: Nav): boolean => LOCKS.includes(nav) && tutorialOn(o);

// The accounts to start with: Google, which most people have and has the most; Meta's when they don't use it.
export const FIRST_ACCOUNTS = ['google_takeout', 'instagram', 'facebook'];
// Asked for already, or in: nothing to ask in the tutorial.
export const underWay = (v: SourceView | undefined): boolean => !!v && (v.section === 'done' || !!v.requestedAt || v.status.startsWith('Found'));
// Which one it opens on: the one you picked, else one already under way, else Google (not one set aside).
export function firstAccount(views: SourceView[], pick?: string): string {
  if (pick && FIRST_ACCOUNTS.includes(pick)) return pick;
  const at = (id: string) => views.find((v) => v.id === id);
  return FIRST_ACCOUNTS.find((id) => underWay(at(id))) ?? FIRST_ACCOUNTS.find((id) => at(id)?.section !== 'unavailable') ?? FIRST_ACCOUNTS[0];
}
