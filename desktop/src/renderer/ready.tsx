// This Mac's first read, as it happens: the page setting up ends on while it goes on (how far, how long is left, and each
// source as it comes in), and the line Home and Explore have for what's still to come.

import { type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import { BY_ID, CATALOG } from '../shared/catalog.ts';
import { count } from '../shared/format.ts';
import { someOf } from '../shared/home.ts';
import { howFar, type HowFar, LAST, leftText, steady, stillComing } from '../shared/ready.ts';
import type { JobView, Snapshot, SourceView } from '../shared/types.ts';
import { AppIcon } from './access.tsx';
import { Num } from './explore.tsx';
import { SourceIcon } from './icons.tsx';
import { Checkmark, ProgressBar, reducedMotion, Spinner } from './ui.tsx';

const readingNow = (snap: Snapshot): JobView | undefined => snap.jobs.find((j) => j.kind === 'connectors' && j.state === 'running');

// How far the read has come, moving on by itself between what the readers say. whole: across the runs it takes (one stopped
// and started over goes on from there); otherwise each run is its own.
function useHowFar(snap: Snapshot, whole = false): HowFar | null {
  const job = readingNow(snap);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!job) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [job?.id]);
  const shown = useRef<{ id?: string; at: HowFar | null }>({ at: null });
  const was = whole || shown.current.id === job?.id ? shown.current.at : null;
  shown.current = { id: job?.id, at: steady(was, howFar(job, Date.now())) };
  return shown.current.at;
}

interface Coming { id: string; name: string; state: 'waiting' | 'reading' | 'in'; records: number }
function coming(v: SourceView, job: JobView | undefined): Coming {
  const c = BY_ID[v.id]?.connector ?? '';
  const over = v.section !== 'working' || v.stage === 'read' || (!!job?.took && c in job.took);
  return { id: v.id, name: v.name, records: v.ranAt ? v.records : job?.brought?.[c] ?? v.records, state: over ? 'in' : job?.current === c ? 'reading' : 'waiting' };
}

// What's read, on its way home: a small copy of a source's icon, from where it is up into the house, which takes it in.
function fly(root: HTMLElement | null, id: string) {
  const [air, tile, home] = ['.ready-air', `[data-testid="ready-${id}"] > .tile`, '.ready-mark'].map((q) => root?.querySelector<HTMLElement>(q));
  if (!root || !air || !tile || !home || document.hidden || air.childElementCount >= 16) return;
  const [box, a, b] = [root, tile, home].map((e) => e.getBoundingClientRect());
  const mid = (r: DOMRect) => [r.left + r.width / 2 - box.left, r.top + r.height / 2 - box.top];
  const [[x, y], [hx, hy]] = [mid(a), mid(b)];
  const bend = (Math.random() - 0.5) * 150; // no two the same way
  const chip = tile.cloneNode(true) as HTMLElement;
  chip.style.left = `${x - 22}px`;
  chip.style.top = `${y - 22}px`;
  air.append(chip);
  const steps = Array.from({ length: 13 }, (_, i) => {
    const t = i / 12;
    const [dx, dy] = [(hx - x) * t + bend * 4 * t * (1 - t) * 0.5, (hy - y) * t - 26 * 4 * t * (1 - t)];
    return { transform: `translate(${dx}px, ${dy}px) scale(${0.5 - 0.12 * t})`, opacity: t < 0.08 ? 0.4 : 1 };
  });
  const flight = chip.animate(steps, { duration: 950 + Math.random() * 350, easing: 'cubic-bezier(0.45, 0.02, 0.6, 0.95)', fill: 'forwards' });
  flight.onfinish = () => {
    chip.remove();
    home.animate([{ transform: 'none' }, { transform: 'scale(1.07)' }, { transform: 'none' }], { duration: 300, easing: 'ease-out' });
  };
  flight.oncancel = () => chip.remove();
}
// One after another from the source it's on (from all of them, as it's put together), and a few at once from each as it's in.
function useFlights(root: RefObject<HTMLDivElement | null>, all: Coming[], putting: boolean, on: boolean) {
  const now = useRef({ all, putting });
  now.current = { all, putting };
  useEffect(() => {
    if (!on || reducedMotion()) return;
    let turn = 0;
    const t = setInterval(() => {
      const from = now.current.all.filter((s) => (now.current.putting ? s.state === 'in' && s.records : s.state === 'reading'));
      if (from.length) fly(root.current, from[turn++ % from.length].id);
    }, 300);
    return () => clearInterval(t);
  }, [on]);
  const ids = all.filter((s) => s.state === 'in' && s.records).map((s) => s.id);
  const were = useRef<string[] | null>(null);
  useEffect(() => {
    const fresh = were.current && on && !reducedMotion() ? ids.filter((id) => !were.current!.includes(id)) : [];
    were.current = ids;
    fresh.forEach((id, i) => [0, 1, 2].forEach((n) => setTimeout(() => fly(root.current, id), i * 60 + n * 110)));
  }, [ids.join()]);
}

// How long what it says stays, once it's all in, before the window opens: as long as the celebration over it.
const OPENS_MS = 2900;

// onOpen: into Homecoming, by itself once this Mac is in; not when something still waits on you (stay).
export function GettingReady({ snap, first, reading, stuck, stay, onOpen }: { snap: Snapshot; first: boolean; reading: boolean; stuck: boolean; stay: boolean; onOpen: () => void }) {
  const job = readingNow(snap);
  const far = useHowFar(snap, true);
  // Each source stays where it is once it's here, also one that had nothing in it.
  const here = useRef(new Set<string>());
  for (const v of snap.sources) if (v.group === 'mac' && v.id !== LAST && (v.section === 'working' || (v.section === 'done' && v.records > 0))) here.current.add(v.id);
  const all = CATALOG.filter((s) => here.current.has(s.id)).map((s) => coming(snap.sources.find((v) => v.id === s.id)!, job));
  const records = all.reduce((n, s) => n + (s.state === 'in' ? s.records : 0), 0);
  const at = all.find((s) => BY_ID[s.id].connector === job?.current)?.name;
  const putting = job?.current === 'build_index';
  const page = useRef<HTMLDivElement>(null);
  useFlights(page, all, putting, reading);
  const says = putting ? 'Putting it together' : !at ? 'Getting started' : `Reading ${at}`;
  const saw = useRef(reading);
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    if (reading) saw.current = true;
    if (reading || !saw.current || stay) return;
    const t = setTimeout(() => open.current(), reducedMotion() ? 1500 : OPENS_MS);
    return () => clearTimeout(t);
  }, [reading, stay]);
  return (
    <div ref={page} className={`ready ${reading ? '' : 'in'} ${putting ? 'putting' : ''}`} data-testid="getting-ready" data-reading={reading ? 'yes' : 'no'}>
      <div className="ready-air" aria-hidden />
      <div className="hero">
        <span className="ready-mark">{reading ? <AppIcon size={72} /> : <Checkmark size={72} />}</span>
        <h1>{reading ? 'Getting things ready' : 'This Mac is in your library'}</h1>
        <p>{stuck ? 'This is taking longer than it should. You can open Homecoming: it carries on meanwhile.' : reading ? 'Homecoming opens by itself when it’s done.'
          : [stillComing(snap.sources), first && 'Next, a quick tutorial.'].filter(Boolean).join(' ') || 'It’s ready to explore.'}</p>
      </div>
      <div className="ready-far">
        <ProgressBar value={reading ? far?.share ?? 0 : 1} />
        <div className="ready-words">
          <span data-testid="ready-at">{!reading ? <><Num value={records} /> records</> : <i key={says}>{says}</i>}</span>
          <span data-testid="ready-left">{!reading ? 'Ready' : far ? leftText(far.left) : ''}</span>
        </div>
      </div>
      <div className="ready-sources">
        {all.map((s, i) => (
          <div key={s.id} className={`ready-source ${s.state}`} style={{ '--i': i } as CSSProperties} data-testid={`ready-${s.id}`} data-state={s.state}>
            <SourceIcon id={s.id} size={44} />
            <b>{s.name}</b>
            <small>{s.state === 'waiting' ? ' ' : s.state === 'reading' ? <span className="ready-dots"><i /><i /><i /></span> : s.records ? <Num value={s.records} /> : 'None'}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

// How long is left of what's being read, when that's known.
export function TimeLeft({ snap }: { snap: Snapshot }) {
  const far = useHowFar(snap);
  return far ? <span className="tnum" data-testid="time-left">{leftText(far.left)}</span> : null;
}

// Home's: what's still being read the first time (Mail, last), how far and how long.
export function ReadingBanner({ snap, reading }: { snap: Snapshot; reading: SourceView[] }) {
  const far = useHowFar(snap);
  const one = reading.length === 1 ? reading[0].name : null;
  return (
    <div className="home-banner" data-testid="home-reading">
      <span className="home-banner-mark"><Spinner size={16} /></span>
      <b>{one ? `Reading ${one}` : 'Reading this Mac'}
        <small className="tnum">{one ? '' : `${someOf(reading.map((v) => v.name))}. `}{far ? leftText(far.left) : 'It can take a while the first time.'}</small></b>
      {far && <span className="home-banner-bar"><ProgressBar value={far.share} small /></span>}
    </div>
  );
}
