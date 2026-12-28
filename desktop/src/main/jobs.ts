// One job at a time: connectors share corpus/manifest.json and corpus.db, so two runs at once would
// overwrite each other. Queued jobs of the same kind merge, so "read everything" plus "read Notes" is one run.

import { CATALOG } from '../shared/catalog.ts';
import type { JobView } from '../shared/types.ts';
import type { BridgeEvent, StreamResult } from './bridge.ts';

export interface JobSpec {
  kind: JobView['kind'];
  label: string;
  sourceIds: string[];
  connectors: string[];
  args?: string[];
  stdin?: string; // e.g. the iPhone backup password: handed to the process, then dropped
  background?: boolean; // started by the app itself (the daily read, an index rebuild): runs at background priority
  asked?: boolean; // the person asked for this read: that it found nothing is said too
  first?: boolean; // this Mac's first read (shared/types.ts)
  last?: boolean; // a run of its own, after everything else that's waiting: nothing is folded into it
}

export interface Job extends JobSpec {
  id: string;
  state: 'queued' | 'running';
  current?: string;
  finished: string[]; // connectors this run has done, in order
  startedAt?: string;
  lastLine?: string;
  plan?: JobView['plan'];
  took: Record<string, number>;
  brought: Record<string, number>;
  currentAt?: string;
  through?: JobView['through'];
  log: string[];
}

// What the window is told of a job.
export const jobView = ({ id, kind, label, sourceIds, connectors, state, current, finished, startedAt, lastLine, plan, took, brought, currentAt, through, first }: Job): JobView =>
  ({ id, kind, label, sourceIds, connectors, state, current, finished: [...finished], startedAt, lastLine, plan, took: { ...took }, brought: { ...brought }, currentAt, through, first });

export type Runner = (job: Job, onEvent: (e: BridgeEvent) => void) => { done: Promise<StreamResult>; kill(): void };

export interface Finished {
  job: Job;
  result: StreamResult;
  cancelled: boolean;
}

const MERGEABLE: JobView['kind'][] = ['connectors', 'import'];
const LOG_LINES = 400;

export class JobQueue {
  private jobs: Job[] = [];
  private running: { job: Job; kill(): void } | null = null;
  private seq = 0;
  private cancelled = new Set<string>();
  private holds = 0; // while something reads the whole library (Export Your Library), nothing new starts
  private changeListeners: ((progress: boolean) => void)[] = [];
  private finishListeners: ((f: Finished) => void)[] = [];
  private lineListeners: ((job: Job, line: string) => void)[] = [];
  private runner: Runner;
  private now: () => Date;

  constructor(runner: Runner, now: () => Date = () => new Date()) {
    this.runner = runner;
    this.now = now;
  }

  // progress: only a line a job printed (it's in the log and lastLine), nothing started, finished or moved.
  onChange(fn: (progress: boolean) => void) {
    this.changeListeners.push(fn);
  }

  onFinish(fn: (f: Finished) => void) {
    this.finishListeners.push(fn);
  }

  onLine(fn: (job: Job, line: string) => void) {
    this.lineListeners.push(fn);
  }

  private changed(progress = false) {
    for (const fn of this.changeListeners) fn(progress);
  }

  add(spec: JobSpec): Job {
    if (MERGEABLE.includes(spec.kind) && !spec.last) {
      const queued = this.waiting(spec.kind);
      if (queued) {
        queued.sourceIds = [...new Set([...queued.sourceIds, ...spec.sourceIds])];
        queued.connectors = [...new Set([...queued.connectors, ...spec.connectors])];
        if (spec.args) queued.args = [...new Set([...(queued.args ?? []), ...spec.args])]; // an import's --reread
        if (!spec.background) delete queued.background; // someone asked for it: not in the background any more
        if (spec.asked) queued.asked = true;
        if (spec.kind === 'connectors') queued.label = labelFor(queued);
        this.changed();
        return queued;
      }
      // Already running with nothing new to add: don't queue a duplicate.
      const run = this.running?.job;
      if (run && run.kind === spec.kind && spec.connectors.every((c) => run.connectors.includes(c))
        && spec.sourceIds.every((s) => run.sourceIds.includes(s)) && spec.kind === 'connectors') {
        if (spec.asked) run.asked = true;
        return run;
      }
    }
    return this.push(spec);
  }

  private waiting(kind: JobSpec['kind']): Job | undefined {
    return this.jobs.find((j) => j.state === 'queued' && j.kind === kind && !j.last);
  }

  private push(spec: JobSpec): Job {
    const job: Job = { ...spec, id: `job-${++this.seq}`, state: 'queued', finished: [], took: {}, brought: {}, log: [] };
    const last = spec.last ? -1 : this.jobs.findIndex((j) => j.state === 'queued' && j.last);
    this.jobs.splice(last < 0 ? this.jobs.length : last, 0, job);
    this.changed();
    this.pump();
    return job;
  }

  // A setting some connectors read when their process starts has changed. If the running job still has one of them to
  // do, it's stopped, and what it hadn't finished is queued again with spec's (one it had finished was read under the
  // old setting too). Otherwise spec (when given) is queued as a run of its own, never folded into the running job:
  // that one started under the old setting. Returns the job that will run them, or null.
  restartFor(connectors: string[], spec?: JobSpec): Job | null {
    const run = this.running?.job;
    if (run && run.kind === 'connectors' && connectors.some((c) => run.connectors.includes(c) && !run.finished.includes(c))) {
      const left = [...new Set([...run.connectors.filter((c) => !run.finished.includes(c)), ...(spec?.connectors ?? [])])];
      const again: JobSpec = {
        kind: run.kind, label: '', connectors: left, ...(run.background ? { background: true } : {}), ...(run.asked ? { asked: true } : {}), ...(run.last ? { last: true } : {}), ...(run.first ? { first: true } : {}),
        sourceIds: [...new Set([...run.sourceIds, ...(spec?.sourceIds ?? [])])].filter((id) => {
          const c = CATALOG.find((s) => s.id === id)?.connector;
          return !c || left.includes(c);
        }),
      };
      again.label = labelFor(again);
      this.cancel(run.id);
      return this.after(again);
    }
    return spec ? this.after(spec) : null;
  }

  // A run of its own, once the running job is over: with the one already waiting, if there is one.
  after(spec: JobSpec): Job {
    return this.waiting(spec.kind) && !spec.last ? this.add(spec) : this.push(spec);
  }

  cancel(id: string): boolean {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return false;
    if (job.state === 'queued') {
      this.jobs = this.jobs.filter((j) => j !== job);
      this.changed();
      return true;
    }
    this.cancelled.add(id);
    this.running?.kill();
    return true;
  }

  cancelAll() {
    for (const j of [...this.jobs].reverse()) this.cancel(j.id);
  }

  cancelForSource(sourceId: string): boolean {
    const job = this.jobs.find((j) => j.sourceIds.includes(sourceId));
    return job ? this.cancel(job.id) : false;
  }

  busy(): boolean {
    return this.jobs.length > 0;
  }

  // Whether a job is running now (queued ones wait for it).
  runningNow(): boolean {
    return !!this.running;
  }

  // Keeps queued jobs from starting until the returned release() is called; one running already carries on.
  hold(): () => void {
    this.holds++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds--;
      this.pump();
    };
  }

  list(): JobView[] {
    return this.jobs.map(jobView);
  }

  get(id: string): Job | undefined {
    return this.jobs.find((j) => j.id === id);
  }

  private pump() {
    if (this.running || this.holds) return;
    const job = this.jobs.find((j) => j.state === 'queued');
    if (!job) return;
    job.state = 'running';
    job.startedAt = this.now().toISOString();
    const handle = this.runner(job, (e) => {
      if (e.type === 'plan') job.plan = e.seconds;
      if (e.type === 'start') Object.assign(job, { current: e.connector, currentAt: this.now().toISOString(), through: undefined });
      if (e.type === 'progress') job.through = { done: e.done, total: e.total };
      if (e.type === 'done' && !job.finished.includes(e.connector)) job.finished.push(e.connector);
      if (e.type === 'done' && e.seconds !== undefined) job.took[e.connector] = e.seconds;
      if (e.type === 'error' && e.connector === job.current && job.currentAt) job.took[e.connector] = (this.now().getTime() - Date.parse(job.currentAt)) / 1000; // it's over, though not read
      if (e.type === 'done' && e.records !== undefined) job.brought[e.connector] = e.records;
      const line = e.type === 'log' ? e.line : e.type === 'raw' ? e.line : e.type === 'error' ? `${e.connector}: ${e.error}` : null;
      if (line) {
        job.lastLine = line;
        job.log.push(line);
        if (job.log.length > LOG_LINES) job.log.splice(0, job.log.length - LOG_LINES);
        for (const fn of this.lineListeners) fn(job, line);
      }
      this.changed(e.type === 'log' || e.type === 'raw' || e.type === 'progress');
    });
    delete job.stdin; // the runner has written it to the process; don't keep it around
    this.running = { job, kill: handle.kill };
    this.changed();
    handle.done.then((result) => {
      const cancelled = this.cancelled.delete(job.id);
      this.running = null;
      this.jobs = this.jobs.filter((j) => j !== job);
      for (const fn of this.finishListeners) fn({ job, result, cancelled });
      this.changed();
      this.pump();
    });
  }
}

export function labelFor(job: Pick<JobSpec, 'kind' | 'connectors'>): string {
  if (job.kind === 'iphone') return 'Reading the iPhone backup';
  if (job.kind === 'import') return 'Importing downloaded exports';
  if (job.kind === 'index') return 'Updating your library';
  if (job.connectors.length > 1) return `Reading ${job.connectors.length} sources on this Mac`;
  // By its name, not the connector's ("Reading Calendar", not "Reading calendar_events").
  const c = job.connectors[0];
  return c ? `Reading ${CATALOG.find((s) => s.connector === c)?.name ?? 'this Mac'}` : 'Reading this Mac';
}

// Which sources a finished job's errors belong to, as the reader said them (their pages say them in plain words,
// shared/status.ts whyFailed). A connector error lands on the source that connector reads. An import parser's error
// ("imports:<parser>") lands on that parser's sources: the ones this job was for, else the ones that have files
// waiting in corpus/imports/. Anything else lands on every source the job was for.
export function errorsBySource(job: Job, result: StreamResult, connectorToSource: Record<string, string>,
  importParsers: Record<string, string[]> = {}, hasFiles: (sourceId: string) => boolean = () => false): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [connector, msg] of Object.entries(result.errors)) {
    const parser = connector.startsWith('imports:') ? connector.slice(8) : null;
    if (parser && importParsers[parser]) {
      const cands = importParsers[parser];
      const inJob = cands.filter((c) => job.sourceIds.includes(c));
      const withFiles = cands.filter(hasFiles);
      for (const s of inJob.length ? inJob : withFiles.length ? withFiles : cands) out[s] ??= msg;
      continue;
    }
    const src = connectorToSource[connector];
    // The iPhone's says which parts weren't read; that the disk was too full for one is in what it printed.
    const full = job.kind === 'iphone' ? job.log.filter((l) => /\bGB free\b/.test(l)).at(-1) : undefined;
    if (src && job.sourceIds.includes(src)) out[src] = full ? `${msg} ${full}` : msg;
    else for (const s of job.sourceIds) out[s] ??= msg;
  }
  if (!Object.keys(result.errors).length && result.code !== 0 && result.code !== null) {
    for (const s of job.sourceIds) out[s] = 'It stopped before it finished.';
  }
  return out;
}
