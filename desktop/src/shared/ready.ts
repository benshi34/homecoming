// How far this Mac's read has come and how long is left, for the end of setting up and Home. The readers say how long each
// takes on a recent Mac, going by how much there is here (bridge.py how_long); how fast this one turns out to be corrects it
// as they finish. Pure, for the tests.

import type { JobView, SourceView } from './types.ts';

export interface HowFar {
  share: number; // 0..1
  left: number; // seconds
}

const INDEX = 'build_index';
const DOUBT = 8; // seconds of the readers' own word that count beside what's been timed: a first quick one doesn't decide it

// How much of a reader is done after t seconds, of the e it should take: evenly at first, then ever more slowly, since
// one that takes longer than it should isn't done yet.
const through = (t: number, e: number) => (t <= 0.7 * e ? t / e : 1 - 0.3 * Math.exp(-(t - 0.7 * e) / (0.3 * e)));

export function howFar(job: JobView | undefined, now: number): HowFar | null {
  if (!job?.plan || job.state !== 'running') return null;
  const plan: Record<string, number> = { ...Object.fromEntries(job.connectors.map((c) => [c, 1])), [INDEX]: 1, ...job.plan };
  const took = job.took ?? {};
  const over = (c: string) => c in took;
  const total = Object.values(plan).reduce((a, b) => a + b, 0);
  let done = 0, spent = 0;
  for (const [c, s] of Object.entries(plan)) if (over(c)) [done, spent] = [done + s, spent + took[c]];
  const at = job.current && job.current in plan && !over(job.current) ? job.current : undefined;
  const t = at && job.currentAt ? Math.max(0, now - Date.parse(job.currentAt)) / 1000 : 0;
  const counted = at && job.through?.total ? job.through.done / job.through.total : undefined; // it says how far it is
  // This Mac against a recent one: 2 is twice as slow.
  const some = counted ? plan[at!] * counted : 0;
  const pace = Math.min(20, Math.max(0.2, (spent + (counted ? t : 0) + DOUBT) / (done + some + DOUBT)));
  const here = !at ? 0 : counted ?? through(t, Math.max(0.1, plan[at] * pace));
  const share = (done + (at ? plan[at] * here : 0)) / total;
  return { share: Math.min(0.99, share), left: Math.max(0, total * (1 - share) * pace) };
}

// What's shown, from what was: the bar never goes back, and the time left only goes up when it was well out.
export function steady(was: HowFar | null, now: HowFar | null): HowFar | null {
  if (!was || !now) return now ?? was;
  return { share: Math.max(was.share, now.share), left: now.left <= was.left || now.left > was.left * 1.3 + 5 ? now.left : was.left };
}

// On one source for far longer than it should take: it may never finish (a disk that stopped answering), and setting up
// isn't held for it.
const LONG = 10 * 60;
export const stuck = (jobs: JobView[], now: number): boolean => jobs.some((j) => j.first && j.state === 'running' && !!j.currentAt
  && now - Date.parse(j.currentAt) > Math.max(LONG, 8 * (j.plan?.[j.current ?? ''] ?? 0)) * 1000);

export function leftText(seconds: number): string {
  if (seconds > 90) return `About ${Math.round(seconds / 60)} minutes left`;
  if (seconds > 50) return 'About a minute left';
  return seconds > 5 ? `About ${Math.ceil(seconds / 10) * 10} seconds left` : 'Almost done';
}

// Mail is read last, in a run of its own, the first time: it can take longer than all the rest, which is ready to look at
// without it.
export const LAST = 'apple_mail';
// What setting up waits for: this Mac's first read, or that it's about to start (autoRefresh).
export const gettingReady = (views: SourceView[], jobs: JobView[], autoRefresh: boolean): boolean => jobs.some((j) => j.first)
  || (autoRefresh && views.some((v) => v.group === 'mac' && v.section === 'todo' && !v.ranAt && !v.needsYou && !v.blockedBy && v.id !== LAST));
// What's still to come once it's over, each filling in by itself: Mail, and the iPhone's backup.
export function stillComing(views: SourceView[]): string {
  const at = (id: string) => views.some((v) => v.id === id && v.section === 'working' && !v.ranAt && !v.needsYou);
  const [mail, phone] = [at(LAST), at('iphone_backup')];
  return mail && phone ? 'Mail and your iPhone are still being read, and fill in by themselves.'
    : mail || phone ? `${mail ? 'Mail' : 'Your iPhone'} is still being read, and fills in by itself.` : '';
}
