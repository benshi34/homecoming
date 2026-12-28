// The Explore page's data: py/explore.py builds each artifact from corpus.db (read-only, on this Mac, no model)
// and keeps it until the database changes. One run at a time, so opening several artifacts quickly doesn't start
// several full passes over the corpus at once. While one builds, its "@progress" lines (how far it is) go to the
// window, keyed by "op:args", for the loading screen; a request waiting its turn is told its place in line. One that
// can't be built says so in plain words; what went wrong goes to errors.log (errors.ts).
//
// Explore's home is built ahead (warm): as soon as there's a library, and again each time it changes, so Explore
// opens on what's already built instead of starting then. What's built is kept here too, until the database
// changes, so it comes back at once. Anything asked for goes ahead of what's built ahead, and joins it if it's
// the one being built.

import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ExploreProgress } from '../shared/explore.ts';
import { logError } from './errors.ts';
import { childEnv, type Paths } from './paths.ts';

const OPS = new Set(['summary', 'on-this-day', 'people', 'person', 'places', 'rhythms', 'firsts', 'made', 'groups', 'journeys', 'year',
  'listening', 'movement', 'curiosity', 'watching', 'they-know', 'core',
  'stream', 'stream-find', 'thumbs', 'thread', 'records', 'embed', 'media', 'faces']);
// Quick lookups, never behind an artifact being built.
const QUICK = new Set(['stream-find', 'thumbs', 'thread', 'records', 'embed', 'media', 'faces']);

export type ExploreProgressSink = (key: string, data: Record<string, unknown>) => void;

// What Explore's home asks for, in its order (renderer/explore.tsx Home): what's built ahead. md: today, "MM-DD".
export const homeOps = (md: string): [string, string[]][] => [['on-this-day', [md]], ['people', []], ['places', []], ['core', []], ['rhythms', []],
  ['firsts', []], ['made', []], ['groups', []], ['journeys', []], ['year', []], ['stream', []], ['listening', []], ['movement', []],
  ['curiosity', []], ['watching', []], ['they-know', []]];
const today = () => {
  const d = new Date();
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

interface Job { op: string; args: string[]; key: string; ahead: boolean; again?: number; done: Promise<unknown>; resolve: (r: unknown) => void }
const isError = (r: unknown) => !r || typeof r !== 'object' || 'error' in r;

export function exploreRunner(p: Paths, appPath: string, cacheDir: string, onProgress: ExploreProgressSink = () => {}) {
  let world: unknown = null;
  let running = false;
  let stopped = false; // the app is quitting: nothing more is built
  const children = new Set<ChildProcess>();
  const waiting: Job[] = [];
  // Where each artifact is, for the window: in line (its place), or being built (how far).
  // Sent as it changes, and whole when Explore opens (status()): it may open while they're under way.
  const status = new Map<string, Omit<ExploreProgress, 'key'>>();
  const say = (key: string, s: Omit<ExploreProgress, 'key'>) => {
    status.set(key, s);
    onProgress(key, { ...s });
  };
  // The line, in the order it's built in (what was asked for, then what's built ahead): each one's place, when it moved.
  const tellLine = () => {
    [...waiting.filter((j) => !j.ahead), ...waiting.filter((j) => j.ahead)].forEach((j, i) => {
      if (status.get(j.key)?.place !== i + 1) say(j.key, { place: i + 1 });
    });
  };
  const jobs = new Map<string, Job>(); // waiting or being built, by key
  // What's been built, while the database is as it was then; and what couldn't be (an error, out of time), which
  // isn't built ahead again until the database changes (asked for, it's tried again).
  const kept = new Map<string, unknown>();
  const failed = new Map<string, unknown>();
  const db = path.join(p.corpus, 'corpus.db');
  // The database, and the zones this Mac has been in (main/zones.ts): both say when things were.
  const stamp = () => {
    try {
      const st = fs.statSync(db);
      return `${st.mtimeMs}:${st.size}:${childEnv(p, process.env).UMP_ZONES ?? ''}`;
    } catch {
      return '';
    }
  };
  let keptFor = stamp();
  // Half written when the app quit.
  try {
    for (const f of fs.readdirSync(cacheDir)) if (f.endsWith('.tmp')) fs.rmSync(path.join(cacheDir, f), { force: true });
  } catch {
    /* nothing built yet */
  }
  // The database changed: what's kept is out of date, here, in the window (it's told, with key "*") and on disk, where
  // it may hold what was since taken out of the library (the Collected page's own file is main.ts's).
  const fresh = () => {
    const now = stamp();
    if (now === keptFor) return now;
    onProgress('*', { changed: true });
    kept.clear();
    failed.clear();
    keptFor = now;
    try {
      for (const f of fs.readdirSync(cacheDir)) if (f.endsWith('.json') && f !== 'collection.json') fs.rmSync(path.join(cacheDir, f), { force: true });
    } catch {
      /* nothing built yet */
    }
    return now;
  };

  const run = (op: string, args: string[], key: string) => new Promise<unknown>((resolve) => {
    if (!QUICK.has(op)) {
      running = true;
      say(key, { started: true });
    }
    const child = spawn(p.python, ['-u', path.join(path.dirname(p.bridge), 'explore.py'), op, ...args], {
      cwd: p.repo, env: { ...childEnv(p, process.env), UMP_EXPLORE_CACHE: cacheDir }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.add(child);
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 300_000);
    let partial = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      partial += d;
      const lines = partial.split('\n');
      partial = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('@progress ')) {
          err += `${line}\n`;
          continue;
        }
        if (QUICK.has(op)) continue;
        try {
          say(key, { started: true, part: JSON.parse(line.slice(10)).part });
        } catch {
          /* a cut-off line: the next one says the same */
        }
      }
    });
    const ended = () => {
      clearTimeout(timer);
      children.delete(child);
      if (!QUICK.has(op)) running = false;
      status.delete(key);
    };
    const broke = (raw: string) => {
      if (!stopped) logError(`Explore ${op}`, raw);
      resolve({ error: QUICK.has(op) ? 'This couldn’t be opened. Try again.' : 'This couldn’t be made. Try again.' });
    };
    child.on('error', (e) => {
      ended();
      broke(e.message);
    });
    child.on('close', (code, signal) => {
      ended();
      try {
        resolve(JSON.parse(out));
      } catch {
        broke(`${err.trim().slice(-3000)} (ended with ${signal ?? code})`);
      }
    });
  });

  // One at a time: what was asked for first, then what's built ahead.
  const next = () => {
    if (running || stopped) return;
    const i = waiting.findIndex((j) => !j.ahead);
    const job = i >= 0 ? waiting.splice(i, 1)[0] : waiting.shift();
    if (!job) return;
    const at = fresh();
    const r0 = run(job.op, job.args, job.key);
    tellLine(); // the rest move up, behind this one
    void r0.then((r) => {
      // The database changed while it was built: built again, next, from what's there now (not for ever, if it keeps changing).
      const now = fresh();
      if (now !== at && (job.again ?? 0) < 2) {
        job.again = (job.again ?? 0) + 1;
        job.ahead = false;
        waiting.unshift(job);
        next();
        return;
      }
      jobs.delete(job.key);
      if (at && now === at) {
        if (isError(r)) failed.set(job.key, r);
        else {
          kept.set(job.key, r);
          failed.delete(job.key);
        }
      }
      job.resolve(r);
      next();
    });
  };

  const request = (op: string, strs: string[], ahead: boolean): Promise<unknown> => {
    const key = `${op}:${JSON.stringify(strs)}`;
    fresh();
    if (kept.has(key)) return Promise.resolve(kept.get(key));
    if (ahead && failed.has(key)) return Promise.resolve(failed.get(key));
    const had = jobs.get(key);
    if (had) {
      // Asked for now: no longer behind what's built ahead, only behind what's asked for.
      if (!ahead && waiting.includes(had)) {
        had.ahead = false;
        tellLine();
      }
      return had.done;
    }
    let resolve: (r: unknown) => void = () => {};
    const done = new Promise<unknown>((r) => (resolve = r));
    const job = { op, args: strs, key, ahead, done, resolve };
    jobs.set(key, job);
    waiting.push(job);
    next();
    tellLine();
    return done;
  };

  const explore = (op: string, args: unknown[] = []): Promise<unknown> => {
    // The coastlines for the map come with the app.
    if (op === 'world') {
      world ??= JSON.parse(fs.readFileSync(path.join(appPath, 'data/world_land.json'), 'utf8'));
      return Promise.resolve(world);
    }
    if (!OPS.has(op)) return Promise.resolve({ error: `unknown artifact ${op}` });
    const strs = args.map(String);
    if (QUICK.has(op)) return run(op, strs, `${op}:${JSON.stringify(strs)}`);
    return request(op, strs, false);
  };
  // Build Explore's home ahead, if there's a library and it isn't already built for it.
  const warm = () => {
    if (!fresh()) return;
    for (const [op, args] of homeOps(today())) void request(op, args, true);
  };
  // The page you're looking at, while it waits: next in line, right after the one being built now.
  const first = (key: string) => {
    const job = jobs.get(key);
    const i = job ? waiting.indexOf(job) : -1;
    if (i < 0) return;
    waiting.splice(i, 1);
    job!.ahead = false;
    waiting.unshift(job!);
    tellLine();
  };
  // Quitting: what's being built is only kept once it's whole, so it's cut off, not left running without the app.
  const stop = () => {
    stopped = true;
    for (const c of children) c.kill('SIGKILL');
  };
  return Object.assign(explore, { warm, first, stop, status: (): ExploreProgress[] => [...status].map(([key, s]) => ({ key, ...s })) });
}
