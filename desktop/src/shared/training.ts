// Train Your Own: a model of you, trained from your library with your own Tinker key (AI Settings, Your model).
// What the window, the main process (main/train.ts) and the pipeline (py/train.py) share. TRAINING.md says how it works.

export type TrainStep = 'gather' | 'pick' | 'write' | 'practice' | 'train' | 'check';
export const TRAIN_STEPS: { id: TrainStep; title: string; where: string; what: string }[] = [
  { id: 'gather', title: 'Gather your messages', where: 'On this Mac', what: 'Copies what it learns from, so changes to your library don\'t disturb it.' },
  { id: 'pick', title: 'Pick moments', where: 'Codex', what: 'Finds replies where you decided something, or said it your way.' },
  { id: 'write', title: 'Write examples', where: 'Codex', what: 'Answers each moment as you, looking things up. Only the ones close to what you really said are kept.' },
  { id: 'practice', title: 'Practice conversations', where: 'Codex', what: 'Plays people you text, and you, for longer conversations.' },
  { id: 'train', title: 'Train', where: 'Tinker', what: 'Your model learns from the examples.' },
  { id: 'check', title: 'Check it', where: 'Codex and Tinker', what: 'Your model and Codex answer moments neither has seen.' },
];

// Which years, who's left out, how much, and how. One model covers every you in between.
export interface TrainSettings {
  from: number | null; // the first year it learns from; null: from the start
  leaveOut: string[]; // people's ids (yourself.py person_id): nothing with them is read, looked up or sent
  size: 'standard' | 'full';
  speed: 'paid' | 'free';
  rank: 8 | 16 | 32 | 64;
  rate: number; // the learning rate
  passes: 1 | 2 | 3;
}
export const TRAIN_DEFAULTS: TrainSettings = { from: null, leaveOut: [], size: 'standard', speed: 'paid', rank: 32, rate: 0.0003, passes: 1 };

// What a size makes. moments: replies answered at most, to keep `decisions` of them; chats: practice conversations;
// check: held-out moments both models answer. The pipeline gets these in its job (py/train.py has no sizes of its own).
export interface TrainTargets { decisions: number; moments: number; chats: number; practice: number; check: number }
export const TRAIN_SIZES: Record<TrainSettings['size'], TrainTargets> = {
  standard: { decisions: 430, moments: 1500, chats: 90, practice: 370, check: 40 },
  full: { decisions: 780, moments: 2700, chats: 150, practice: 620, check: 60 },
};

// Why a run is waiting. 'you': you paused it. 'quit': Homecoming was closed; it carries on by itself when it's open again.
export type TrainPause = 'you' | 'quit' | 'limit' | 'signin' | 'network' | 'ai-off' | 'tinker-key' | 'tinker-balance' | 'space' | 'other';

export interface TrainStepState {
  id: TrainStep;
  status: 'waiting' | 'running' | 'done';
  done: number;
  total: number | null; // null: not known yet
  note?: string; // a few words on what it's doing, in place of the count
}

export interface TrainRun {
  id: string;
  name: string; // whose model it is
  settings: TrainSettings;
  startedAt: string;
  status: 'running' | 'paused' | 'failed' | 'done';
  // until: when it tries again by itself. guess: nobody said when it could, so that's only when it looks again.
  pause?: { why: TrainPause; text: string; until?: string; guess?: boolean };
  error?: string;
  steps: TrainStepState[]; // all six, in order
  curve: { k: number; of: number; loss: number }[]; // the Train step, a point a training step
  cost: number; // US dollars at Tinker so far (0 on the free tier)
  asked: number; // Codex messages so far
  worked: number; // seconds it has been running, pauses left out
  left?: number; // seconds left in the step it's on, from its pace; none until there's a pace to go by
  model?: string; // the trained model's id, once it's done
}

// How often a reply was both the same call you made and in your voice, on the check's moments; and each apart.
export interface TrainScore { both: number; call: number; voice: number } // shares, 0 to 1
export interface TrainedModel {
  id: string;
  trainedAt: string;
  path: string; // tinker://…, the weights at Tinker
  settings: TrainSettings;
  examples: { decisions: number; practice: number };
  steps: number;
  cost: number;
  checked: number; // moments it was checked on
  scores?: { yours: TrainScore; codex: TrainScore };
}

// One of the check's moments, for Compare. No names: not the other person's, nor, until one is picked, whose reply is whose.
export type TrainSide = 'yours' | 'codex';
export interface TrainCompare {
  id: string;
  at: string;
  chat: { who: 'me' | 'them'; text: string }[]; // the last few messages before the reply
  real: string;
  yours: string;
  codex: string;
  better?: TrainSide | 'same'; // by the judge
}

// Which reply is A and which is B at a moment: mixed from one to the next, and the same each time a moment is shown.
export function sidesOf(id: string): [TrainSide, TrainSide] {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) & 1 ? ['codex', 'yours'] : ['yours', 'codex'];
}

// What there is to learn from, for the settings page.
export interface TrainSurvey {
  years: { year: number; replies: number }[]; // replies you typed, in one-to-one chats
  people: { id: string; name: string; messages: number; yours: number; practice: boolean }[]; // practice: enough to play them
  updatedAt: string;
}

// In the snapshot. own: what's picked for your model is one you train, not Codex: only then is there anything to train.
// using: the trained model Query a Past You runs on; null: Codex, as until one is trained and picked.
export interface TrainingState { own: boolean; run: TrainRun | null; models: TrainedModel[]; using: string | null; key: boolean }

export type TrainOp =
  | { op: 'survey' } // TrainSurvey
  | { op: 'check-key' } // { ok: true } | { ok: false; text }
  | { op: 'start'; settings: TrainSettings } // the page's consent box is ticked: { ok: true } | { error }
  | { op: 'pause' } | { op: 'resume' }
  | { op: 'discard' } // gives up on the run and deletes what it saved
  | { op: 'own' } // your model is to be one you train
  | { op: 'use'; model: string | null } // null: Codex, which pauses a run going
  | { op: 'delete'; model: string; here?: boolean } // from Tinker and this Mac; here: this Mac only (Tinker couldn't be asked)
  | { op: 'compare'; model: string }; // TrainCompare[]

// Fewer than this and the model wouldn't sound like anyone.
export const TRAIN_LEAST = { replies: 2000, people: 4 };

// ---------------------------------------------------------------- in words, for the window

export const TRAINED_NAME = 'Inkling 2 Mini';
const whole = (n: number) => Math.round(n).toLocaleString('en-US');
const examplesOf = (s: Pick<TrainSettings, 'size'>) => TRAIN_SIZES[s.size].decisions + TRAIN_SIZES[s.size].practice;
// "about 800 examples"
export const sizeWords = (size: TrainSettings['size']) => `about ${whole(examplesOf({ size }))} examples`;

// What a run takes, from what its size makes. hours[1] null: a day or more, since that many messages runs into Codex's
// limits on the way. Codex: picking a moment is half a message, and answering one is up to five (its lookups, the reply, the
// rewrite, the grade), but it stops at enough good ones, before the last moment; a practice turn is about three and a held-out
// moment seven. As the pipeline counts them (py/train.py), that's 6,400 to 7,500 messages for the standard size and 11,000 to
// 13,000 for the full one. The hours: six messages at once, each 11 to 23 seconds. Tinker: by the examples it reads, each pass
// again.
export interface TrainEstimate { hours: [number, number | null]; dollars: [number, number]; codex: number }
const ONE_SITTING = 10_000; // Codex messages a person's limits let through without a long wait
export function estimate(s: TrainSettings): TrainEstimate {
  const t = TRAIN_SIZES[s.size];
  const read = examplesOf(s) * s.passes;
  const codex = t.moments * 3.7 + t.practice * 3 + t.check * 7;
  const training = (read / 800) * (s.speed === 'free' ? 1.5 : 0.5); // hours, at the least
  const hours: TrainEstimate['hours'] = codex > ONE_SITTING ? [24, null]
    : [Math.round(codex / 2000 + training), Math.round(codex / 940 + training * 2.5)];
  const cost = s.speed === 'free' ? 0 : read * 0.0061 + t.check * 0.0015;
  return { hours, dollars: [Math.floor(cost), Math.ceil(cost)], codex: Math.round(codex / 1000) * 1000 };
}
export function estimateWords(e: TrainEstimate): string {
  const [lo, hi] = e.hours;
  const [least, most] = e.dollars;
  return [hi === null ? 'A day or more' : `About ${lo}–${hi} hours`, most === 0 ? 'free at Tinker' : `about $${least}–${most} at Tinker`,
    `about ${whole(e.codex)} Codex messages`].join(' · ');
}
// What to know before the longest ones; null: nothing.
export const estimateNote = (e: TrainEstimate) => (e.codex > ONE_SITTING
  ? 'That can use up most of a week of Codex. At a limit it waits, then carries on by itself.' : null);

// Whether there's enough to learn from, with these years and people. practice: enough messages to play them.
export interface TrainEnough { ok: boolean; replies: number; people: number }
export function enough(v: TrainSurvey, s: Pick<TrainSettings, 'from' | 'leaveOut'>): TrainEnough {
  const replies = v.years.filter((y) => s.from === null || y.year >= s.from).reduce((n, y) => n + y.replies, 0);
  const people = v.people.filter((p) => p.practice && !s.leaveOut.includes(p.id)).length;
  return { ok: replies >= TRAIN_LEAST.replies && people >= TRAIN_LEAST.people, replies, people };
}
const persons = (n: number) => `${whole(n)} ${n === 1 ? 'person' : 'people'}`;
export const enoughWords = (e: TrainEnough) => `It takes at least ${whole(TRAIN_LEAST.replies)} replies you typed, and ${persons(TRAIN_LEAST.people)} you text a lot. `
  + `So far there ${e.replies === 1 ? 'is' : 'are'} ${whole(e.replies)} ${e.replies === 1 ? 'reply' : 'replies'}, and ${e.people ? persons(e.people) : 'nobody yet'}.`;

// A run under way or waiting: it has the progress page, and no other can start.
export const goingRun = (r: TrainRun | null): boolean => !!r && (r.status === 'running' || r.status === 'paused');
export const currentStep = (r: Pick<TrainRun, 'steps'>): number => {
  const i = r.steps.findIndex((s) => s.status !== 'done');
  return i < 0 ? r.steps.length - 1 : i;
};
export const freshSteps = (): TrainStepState[] => TRAIN_STEPS.map((s) => ({ id: s.id, status: 'waiting', done: 0, total: null }));
export const stepShare = (s: TrainStepState): number | null => (s.status === 'done' ? 1 : s.total ? Math.min(1, s.done / s.total) : null);
// "Step 3 of 6 · Write examples · 41%"
export function runWords(r: Pick<TrainRun, 'steps'>): string {
  const i = currentStep(r);
  const share = stepShare(r.steps[i]);
  return `Step ${i + 1} of ${r.steps.length} · ${TRAIN_STEPS[i].title}${share !== null && r.steps[i].status === 'running' ? ` · ${Math.floor(share * 100)}%` : ''}`;
}

// "at 3:40 PM", "tomorrow at 9:05 AM", "on Friday at 3:40 PM", "on January 4 at 3:40 PM"
export function whenWords(iso: string, now: Date): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(now)) / 86_400_000);
  if (days <= 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `on ${days < 7 ? d.toLocaleDateString('en-US', { weekday: 'long' }) : d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} at ${time}`;
}

// Why it's waiting, and what carries it on, in a line.
export function pauseWords(p: NonNullable<TrainRun['pause']>, now: Date): string {
  const again = p.until ? `It ${p.guess ? 'tries again' : 'carries on'} ${whenWords(p.until, now)}.` : 'It tries again by itself.';
  switch (p.why) {
    case 'you': return 'Paused. Nothing it made is lost.';
    case 'quit': return 'Paused while Homecoming was closed. It carries on by itself.';
    case 'limit': return `Codex’s limit is used up. ${again}`;
    case 'signin': return 'Codex isn’t signed in. It carries on once you sign in.';
    case 'network': return 'It can’t get online. It tries again by itself.';
    case 'ai-off': return p.text || 'AI is off. It carries on once you turn it on.';
    case 'tinker-key': return p.text || 'Tinker didn’t take your key. It carries on once you add one that works.';
    case 'tinker-balance': return 'Your Tinker balance is used up. Add to it, then resume.';
    case 'space': return `${p.text || 'This Mac is out of space.'} Free some up, then resume.`;
    case 'other': return `${p.text || 'Something got in the way.'} ${again}`;
  }
}

// "About 40 minutes left in this step"; nothing without a pace.
export function leftWords(seconds: number | undefined): string | null {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null;
  const m = seconds / 60;
  if (m < 2) return 'Almost done with this step';
  if (m < 55) return `About ${m < 10 ? Math.round(m) : Math.round(m / 5) * 5} minutes left in this step`;
  const h = Math.max(1, Math.round(m / 60));
  return `About ${h === 1 ? 'an hour' : `${whole(h)} hours`} left in this step`;
}
// "Less than a minute", "12 minutes", "3 hours 12 minutes": it starts its line.
export function workedWords(seconds: number): string {
  const m = Math.floor(seconds / 60);
  if (m < 1) return 'Less than a minute';
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  return [Math.floor(m / 60) && say(Math.floor(m / 60), 'hour'), m % 60 && say(m % 60, 'minute')].filter(Boolean).join(' ');
}
export const dollars = (n: number) => `$${n.toFixed(2)}`;

// A training step added to the curve. One done again after a restart takes the place of what was there from it on. Kept
// to `most` points: past that, every other one goes.
export function addPoint(curve: TrainRun['curve'], p: TrainRun['curve'][number], most = 300): TrainRun['curve'] {
  const kept = curve.length && curve[curve.length - 1].k >= p.k ? curve.filter((x) => x.k < p.k) : curve;
  const all = [...kept, p];
  return all.length > most ? all.filter((_, i) => i % 2 === 0 || i === all.length - 1) : all;
}

// Which did better, in a sentence, or that they're about even: a gap has to be more than a check this small could show
// by luck (one and a half times what it would vary by) before it's called one.
export function verdict(s: { yours: TrainScore; codex: TrainScore }, checked: number): string {
  const [a, b] = [s.yours.both, s.codex.both];
  const of = (x: number) => Math.round(x * checked);
  const luck = Math.sqrt((a * (1 - a) + b * (1 - b)) / Math.max(1, checked));
  if (Math.abs(a - b) <= Math.max(0.05, 1.5 * luck)) {
    return of(a) === of(b) ? `They did the same: ${of(a)} of ${checked} replies made your call in your voice.`
      : `They’re about even: ${of(a)} of ${checked} replies for yours, ${of(b)} for Codex. A gap that small can be luck.`;
  }
  const [who, other] = a > b ? ['Yours', 'Codex'] : ['Codex', 'Yours'];
  return `${who} did better: ${of(Math.max(a, b))} of ${checked} replies made your call in your voice. ${other} did that ${of(Math.min(a, b))} times.`;
}
export const trainedOn = (m: Pick<TrainedModel, 'trainedAt'>, long = false) =>
  new Date(m.trainedAt).toLocaleDateString('en-US', long ? { month: 'long', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
