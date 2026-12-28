// The main window's sections and the rows in each, and what the sidebar badges count.

import { BY_ID, isAccount } from './catalog.ts';
import type { SourceView } from './types.ts';

// train: Train Your Own's pages, opened from AI Settings.
export type Nav = 'home' | 'ask' | 'yourself' | 'explore' | 'ai' | 'train' | 'general' | 'progress' | 'more' | 'done' | 'setup';

// Who you are lives in General (seen and changed there), not among the checks to fix or turn on.
export const IN_GENERAL = new Set(['identity']);

const SETUP_ORDER = ['identity', 'fda', 'python_env', 'corpus_location', 'disk_space', 'retention_messages', 'retention_safari', 'retention_claude',
  'retention_codex', 'retention_shell', 'retention_iphone_messages', 'retention_maps', 'retention_google', 'iphone_notifications'];

// Checks only seen when something's wrong with them: Python, which macOS comes with, has nothing to say when it's fine.
export const quietCheck = (v: SourceView) => v.id === 'python_env' && v.section === 'done' && !v.warnings?.length;

// A section's rows, in groups. Sources has three tabs: Collected; In Progress, your queue: everything you've added that
// isn't in yet, in one list, by the step it's on; and Add More, for what you could add (and every other source, by
// searching its catalog). Add puts a source in the queue. A row that needs you has a dot in any list. Each setup check
// has one home, Setup Checks: one that holds sources up isn't repeated in In Progress, where a source waiting on it has
// its fix as the next step.
export interface ListGroup { title?: string; rows: SourceView[] }

// A row that needs you (its dot): blocked on you, and not waiting on a setup check first. The Dock and the menu bar
// count these, sources and checks.
export const needsYou = (v: SourceView) => !!v.needsYou && !v.blockedBy && !v.optional;

// In your queue (In Progress): what you've added and isn't in your library yet. An account you've added is; a source on this Mac or the iPhone once you've
// added it or it's started; and anything that needs you, is on its way, or waits on a setup check.
export const inQueue = (v: SourceView) => v.group !== 'setup' && !IN_GENERAL.has(v.id) && v.section !== 'done' && v.section !== 'unavailable' && !v.deferred
  && (needsYou(v) || v.section === 'working' || !!v.blockedBy || !!v.queued || !!v.requestedAt || (isAccount(v) && !v.later && !v.optional));

// What waits on a check (Full Disk Access, say), Messages first: it's the one people know they want.
export const waitsOn = (sources: SourceView[], check: string) => sources.filter((v) => v.blockedBy === check && v.group !== 'setup')
  .sort((a, b) => Number(b.id === 'imessage') - Number(a.id === 'imessage'));

// How far a source has come: added, asked for, ready (its export can be downloaded, or is here), read. 1..4 steps done;
// half a step more while it's being read. One on this Mac or the iPhone has no asking: it's added, then read.
export const STEPS = ['Added', 'Asked for', 'Ready', 'Read'] as const;
const READY_ACTIONS = new Set(['open-ready', 'agent-download']); // getting it, as what to do next
// Claude is still asking for it (its turn, or at it): asked for only once that's done.
export const claudeAsking = (v: SourceView) => !v.requestedAt && !!v.actions?.some((a) => a.id === 'agent-stop');
export function stepsDone(v: SourceView, reading = false): number {
  if (v.section === 'done') return 4;
  if (reading) return 3.5;
  if (!isAccount(v)) return v.section === 'working' && !v.waiting && !needsYou(v) ? 3.5 : 1;
  // Found in Downloads, or said to be ready. One on its way offers to look for it early, which doesn't make it ready.
  if (v.actions?.some((a) => a.id === 'import-found' || (a.primary && !v.onTheWay && READY_ACTIONS.has(a.id))) || v.onTheWay === 'ready') return 3;
  // Claude at it, or stopped on the way to asking (a sign-in): not asked for yet.
  if (v.requestedAt || v.onTheWay || (!claudeAsking(v) && !needsYou(v) && (v.waiting || v.section === 'working'))) return 2;
  return 1;
}
export const stepWord = (n: number) => (n > 3 && n < 4 ? 'Reading' : STEPS[Math.floor(n) - 1]);
// In Progress's order: the furthest along first; within a step, what needs you first. reading: being read right now.
export const byStep = (rows: SourceView[], reading: (id: string) => boolean = () => false) => rows
  .map((v, i) => ({ v, i, n: stepsDone(v, reading(v.id)), you: needsYou(v) ? 0 : 1 }))
  .sort((a, b) => b.n - a.n || a.you - b.you || a.i - b.i).map((x) => x.v);

export function listFor(nav: Nav, all: SourceView[]): ListGroup[] {
  // Setup Checks: what's to do (what holds the rest up first, with a dot, and what's being checked), what's yours to
  // choose (optional, or only for keeping future history), and what's set (or isn't on this Mac).
  if (nav === 'setup') {
    const setup = all.filter((s) => s.group === 'setup' && !IN_GENERAL.has(s.id) && !quietCheck(s)).sort((a, b) => SETUP_ORDER.indexOf(a.id) - SETUP_ORDER.indexOf(b.id));
    const at = (section: SourceView['section'], extra: boolean) => setup.filter((s) => s.section === section && !!(s.optional || s.later) === extra);
    const todo = at('todo', false);
    return [
      { title: 'To do', rows: [...todo.filter(needsYou), ...todo.filter((s) => !needsYou(s)), ...setup.filter((s) => s.section === 'working')] },
      { title: 'Optional', rows: at('todo', true) },
      { title: 'All set', rows: [...setup.filter((s) => s.section === 'done'), ...setup.filter((s) => s.section === 'unavailable')] },
    ];
  }
  if (nav === 'progress') return [{ rows: byStep(all.filter((s) => (needsYou(s) && s.group !== 'setup') || inQueue(s))) }];
  // Add More: what you could add, and the optional ones (add_more.tsx puts them under where they're from). Every other
  // source there is is in its catalog, searched (hub.tsx).
  if (nav === 'more') {
    const could = all.filter((s) => s.section === 'todo' && s.group !== 'setup' && !IN_GENERAL.has(s.id) && !inQueue(s));
    return [{ title: 'Ready to add', rows: could.filter((s) => !s.optional) }, { title: 'Optional', rows: could.filter((s) => s.optional) }];
  }
  if (nav === 'done') {
    // Sources with records first, most first; then what you did by hand (a setting changed, nothing to count).
    const done = all.filter((s) => s.section === 'done' && s.group !== 'setup');
    const byHand = (s: SourceView) => !!BY_ID[s.id]?.manualDone;
    return [{ rows: done.filter((s) => !byHand(s)).sort((a, b) => b.records - a.records) }, { title: 'Done by you', rows: done.filter(byHand) }];
  }
  return [];
}

// The sidebar's badges are one kind: how many things in there aren't finished, in orange.
export interface Badge { n: number; alert: boolean }
const badge = (n: number): Badge => ({ n, alert: n > 0 });
// Sources', and In Progress's: every row In Progress has.
export const todoBadge = (all: SourceView[]): Badge => badge(listFor('progress', all)[0].rows.length);
// The Sources tabs': In Progress has the queue's; Add More has none (what you could add doesn't call for you).
export const tabBadge = (tab: Nav, all: SourceView[]): Badge => (tab === 'progress' ? todoBadge(all) : badge(0));
// Setup Checks': its to-dos (not the ones still being checked).
export const setupBadge = (all: SourceView[]): Badge => badge(listFor('setup', all)[0].rows.filter((v) => v.section === 'todo').length);
// General's: who you are, while there's something new to look at.
export const generalBadge = (all: SourceView[]): Badge => badge(all.filter((v) => IN_GENERAL.has(v.id) && v.section === 'todo' && !v.optional).length);
// The checks that hold the rest up and aren't done: Setup Checks' dots, counted by the Dock with the sources that need you.
export const setupNeeds = (all: SourceView[]) => listFor('setup', all)[0].rows.filter(needsYou).length;

// Where a source lives, for jumping to it: Collected once it's in your library; In Progress while it's in your queue
// (added, needing you, on its way, or waiting on a setup check); Add More until then. A setup check lives in Setup
// Checks, needing you or not; who you are, in General.
export function navOf(v: SourceView): Nav {
  if (IN_GENERAL.has(v.id)) return 'general';
  if (v.group === 'setup') return 'setup';
  if (v.section === 'done') return 'done';
  return needsYou(v) || inQueue(v) ? 'progress' : 'more';
}
