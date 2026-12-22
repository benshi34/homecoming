// Core Memories (py/explore.py core): the moments that stand out in your life (trips, big days, good news, birthdays,
// firsts with the people closest to you, and conversations that ran deep), each a glowing orb with its photo inside (a
// conversation's: chat bubbles), colored by the one feeling it most likely held. The rules color them from what the
// photos show and the words in your texts; the assistant picked in AI Settings reads them again when you ask (main
// core_feelings.ts), a feeling and a caption each; and you can recolor any moment yourself, or hide it. Your color comes
// first, then the assistant's, then the rules'.

import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PROVIDER, retentionOk } from '../shared/ask.ts';
import { count } from '../shared/format.ts';
import { aiFor, type CoreFeelings, type CoreKind, type CoreMemories, type CoreMoment, type CoreText, type Feeling, FEELINGS, isError, type Places } from '../shared/explore.ts';
import { bubbleOf, isPhone, phoneName, type SaidRun, saidBlocks } from '../shared/said.ts';
import { api } from './api.ts';
import { RetentionSheet } from './ask.tsx';
import { Avatar, Building, type Ctx, counted, Eyebrow, Num, rangeLabel, Segmented, shortRange, useArtifact, useIsExample, useKept, useSize, useThumbs, word } from './explore.tsx';
import { Glyph } from './icons.tsx';
import { introSeen, markIntroSeen } from './intro.tsx';
import { Banner, Button, reducedMotion, Sheet, Spinner } from './ui.tsx';

export const FEELING_NAME: Record<Feeling, string> = { joy: 'Joy', love: 'Love', calm: 'Calm', nerves: 'Nerves', sadness: 'Sadness', anger: 'Anger' };
const KIND_GLYPH: Record<CoreKind, string> = { trip: 'airplane', day: 'photo', news: 'bubble', birthday: 'sparkle', first: 'heart', talk: 'bubble' };

// A moment as shown: its feeling (yours, else the assistant's while it's for what the moment says now, else the
// rules'), who gave it, and its caption. The ones you hid aren't.
export type Shown = CoreMoment & { shown: Feeling; by: 'you' | 'ai' | 'rules'; caption: string };
export function shownMoments(moments: CoreMoment[], f: CoreFeelings | null): Shown[] {
  const hidden = new Set(f?.hidden ?? []);
  return moments.filter((m) => !hidden.has(m.id)).map((m) => {
    const mine = f?.mine[m.id], ai = aiFor(m, f);
    return { ...m, shown: mine ?? ai?.feeling ?? m.feeling, by: mine ? 'you' : ai ? 'ai' : 'rules', caption: ai?.line || m.line };
  });
}
// The feeling most of them held (the first in FEELINGS on a tie).
export function mostly(ms: Shown[]): Feeling | null {
  const n = new Map<Feeling, number>();
  for (const m of ms) n.set(m.shown, (n.get(m.shown) ?? 0) + 1);
  return FEELINGS.reduce<Feeling | null>((a, f) => ((n.get(f) ?? 0) > (a ? n.get(a) ?? 0 : 0) ? f : a), null);
}

// ---------------------------------------------------------------- the feelings beyond the rules

// What the assistant read and what you recolored (main core_feelings.ts), shared by the tile, the page and its sheet;
// whether a read is going, and how the last one ended. The welcome tour keeps its own, here only.
let feelingsNow: CoreFeelings | null = null;
let exampleFeelings: CoreFeelings = { ai: {}, by: null, at: null, mine: {}, hidden: [] };
let reading = false;
let readError: string | null = null;
const heard = new Set<() => void>();
const tell = () => { for (const l of heard) l(); };

function setFeelings(f: CoreFeelings) {
  feelingsNow = { ai: f.ai, by: f.by, at: f.at, mine: f.mine, hidden: f.hidden ?? [] };
  tell();
}

// A read by the assistant: one at a time (asking while one is going joins it). Its error comes back for the page to
// show, or 'confirm-retention' when the assistant's data settings need confirming first.
async function readCore(): Promise<{ error: string; provider?: string } | null> {
  reading = true;
  readError = null;
  tell();
  const r = await api.explore<CoreFeelings>('core-read', []);
  reading = false;
  if (isError(r)) {
    readError = r.error === 'confirm-retention' ? null : r.error;
    tell();
    return r as { error: string; provider?: string };
  }
  setFeelings(r);
  return null;
}

type Hide = (id: string | null, hidden: boolean) => void; // null: show them all again
function useCoreFeelings(): { f: CoreFeelings | null; recolor: (id: string, f: Feeling | null) => void; forget: () => void; hide: Hide } {
  const example = useIsExample();
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    heard.add(l);
    if (!example && !feelingsNow) {
      void api.explore<CoreFeelings>('core-feelings', []).then((r) => {
        if (isError(r)) return;
        setFeelings(r);
        if (r.reading && !reading) void readCore(); // one going since before this window opened: wait for it with it
      });
    }
    return () => void heard.delete(l);
  }, [example]);
  if (example) {
    return {
      f: exampleFeelings,
      recolor: (id, feeling) => {
        const mine = { ...exampleFeelings.mine };
        if (feeling) mine[id] = feeling;
        else delete mine[id];
        exampleFeelings = { ...exampleFeelings, mine };
        tell();
      },
      forget: () => {},
      hide: (id, hidden) => {
        const now = new Set(id === null ? [] : exampleFeelings.hidden);
        if (id !== null) {
          if (hidden) now.add(id);
          else now.delete(id);
        }
        exampleFeelings = { ...exampleFeelings, hidden: [...now] };
        tell();
      },
    };
  }
  return {
    f: feelingsNow,
    recolor: (id, feeling) => void api.explore<CoreFeelings>('core-recolor', [id, feeling]).then((r) => !isError(r) && setFeelings(r)),
    forget: () => void api.explore<CoreFeelings>('core-forget', []).then((r) => !isError(r) && setFeelings(r)),
    hide: (id, hidden) => void api.explore<CoreFeelings>('core-hide', [id, hidden]).then((r) => !isError(r) && setFeelings(r)),
  };
}

// ---------------------------------------------------------------- pieces

// A memory orb: its photo inside a glowing glass ball the color of its feeling. A conversation (or a day of texts with
// no photos): chat bubbles. Otherwise the kind of moment it is. What's inside turns as the orb rolls in (its glass
// doesn't), and stays the one element while a photo loads in place of the glyph.
export function Orb({ m, feeling, d, src }: { m: CoreMoment; feeling: Feeling; d: number; src?: string }) {
  const talk = m.kind === 'talk' || (!src && m.photos === 0 && m.messages > 0);
  return (
    <span className={`core-orb ${talk ? 'talk' : ''}`} data-feeling={feeling} style={{ '--d': `${Math.round(d)}px` } as CSSProperties} aria-hidden>
      <span className="core-orb-in">
        {src ? <img src={src} alt="" draggable={false} />
          : talk ? <span className="core-bubbles"><i /><i className="me" /><i /></span>
            : <Glyph name={KIND_GLYPH[m.kind]} size={Math.round(d * 0.34)} strokeWidth={1.8} />}
      </span>
    </span>
  );
}

export const FeelingDot = ({ f }: { f: Feeling }) => <i className="core-dot" data-feeling={f} aria-hidden />;

// A sky of faint stars, the same every time.
const STARS = Array.from({ length: 64 }, (_, i) => {
  const r = (k: number) => {
    const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  return { left: `${(r(1) * 100).toFixed(2)}%`, top: `${(r(2) * 100).toFixed(2)}%`, size: 1 + Math.round(r(3) * 1.6), o: 0.25 + r(4) * 0.55 };
});
function Stars() {
  return (
    <div className="core-stars" aria-hidden>
      {STARS.map((s, i) => <i key={i} style={{ left: s.left, top: s.top, width: s.size, height: s.size, opacity: s.o, animationDelay: `${(i % 9) * -0.7}s` }} />)}
    </div>
  );
}

const yearOf = (m: CoreMoment) => m.start.slice(0, 4);
const covers = (ms: CoreMoment[]) => ms.map((m) => m.cover).filter((r): r is number => r !== null);

// ---------------------------------------------------------------- the home tile

// The brightest orbs, floating, over how many there are and the feeling most of them held.
export function CoreTile({ d }: { d: CoreMemories }) {
  const { f } = useCoreFeelings();
  const shown = useMemo(() => shownMoments(d.moments, f), [d, f]);
  const byId = new Map(shown.map((m) => [m.id, m]));
  const bright = [...d.brightest.map((id) => byId.get(id)).filter((m): m is Shown => !!m),
    ...[...shown].sort((a, b) => b.glow - a.glow).filter((m) => !d.brightest.includes(m.id))].slice(0, 8);
  // As many as fit in one row, beside the count.
  const [ref, size] = useSize<HTMLDivElement>();
  const fit = size.w ? Math.max(2, Math.floor((size.w + 12) / 108)) : 5;
  const t = useThumbs(covers(bright.slice(0, fit)), 240);
  const most = mostly(shown);
  if (!shown.length) return <div className="tile-note">Core memories come from your photos and messages.</div>;
  return (
    <>
      <Stars />
      <div className="tile-front">
        <div className="tile-num"><b><Num value={shown.length} id="home-core" /></b> <span>{word(shown.length, 'core memory', 'core memories')}</span></div>
        <div className="tile-sub">{most && <>Mostly {FEELING_NAME[most].toLowerCase()}</>}{d.first && <> · since {d.first.slice(0, 4)}</>}</div>
      </div>
      <div ref={ref} className="core-tile-orbs" data-testid="core-tile-orbs">
        {bright.slice(0, fit).map((m, i) => (
          <span key={m.id} className="core-float" style={{ '--delay': `${i * -1.1}s`, '--dur': `${5.5 + (i % 3)}s` } as CSSProperties}>
            <Orb m={m} feeling={m.shown} d={i < 3 ? 96 - i * 6 : 66 + m.glow * 16} src={m.cover !== null ? t.get(m.cover) : undefined} />
          </span>
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- the page

// Where the brightest float in the sky: [left %, top %, size].
const SLOTS: [number, number, number][] = [[50, 46, 132], [28, 36, 104], [72, 34, 104], [10, 56, 80], [90, 54, 80]];

// The roll-in, the first time the page opens and again from Roll In Again: the brightest roll in along a track at the
// foot of the sky, one after another, and rise to their places; each year's roll onto their shelf, a line of them at a
// time, the front one first. Measured as laid out, each orb gets where it starts (--rx, --fy), how far it turns on the
// way (--turn: the distance over its circumference, so it rolls rather than slides) and when it sets off (--at).
// Returns how long it all takes, in seconds.
const TRACK = 12; // the track's height above the foot of the sky, px
function layRoll(root: HTMLElement): number {
  let long = 0;
  const set = (el: HTMLElement, v: Record<string, string>) => {
    for (const [k, x] of Object.entries(v)) el.style.setProperty(k, x);
  };
  const turn = (dx: number, d: number) => `${((Math.abs(dx) / (Math.PI * Math.max(d, 1))) * 360).toFixed(1)}deg`;
  const sky = root.querySelector<HTMLElement>('.core-sky');
  const hero = root.querySelector<HTMLElement>('.core-hero');
  if (sky && hero) {
    const s = sky.getBoundingClientRect();
    const left = hero.getBoundingClientRect().left;
    const floats = [...sky.querySelectorAll<HTMLElement>('.core-float')].map((el) => ({ el, r: el.querySelector('.core-orb')!.getBoundingClientRect() }));
    floats.sort((a, b) => b.r.left - a.r.left); // the one going farthest first, so none rolls past another on the track
    floats.forEach(({ el, r }, k) => {
      const dx = left - 6 - r.right;
      const at = 0.35 + k * 0.32;
      set(el, { '--rx': `${dx.toFixed(1)}px`, '--fy': `${(s.bottom - TRACK - r.bottom).toFixed(1)}px`, '--turn': turn(dx, r.width), '--at': `${at.toFixed(2)}s` });
      long = Math.max(long, at + 2.6);
    });
  }
  root.querySelectorAll<HTMLElement>('.core-year').forEach((year, y) => {
    const edge = year.getBoundingClientRect().left;
    const lines = new Map<number, { el: HTMLElement; r: DOMRect; d: number }[]>();
    for (const el of year.querySelectorAll<HTMLElement>('.core-card')) {
      const r = el.getBoundingClientRect();
      const top = Math.round(r.top);
      lines.set(top, [...(lines.get(top) ?? []), { el, r, d: el.querySelector<HTMLElement>('.core-orb')?.offsetWidth ?? 80 }]);
    }
    [...lines.values()].forEach((line, l) => {
      const dx = edge - 4 - line[line.length - 1].r.right; // the whole line starts off the card's left edge
      line.forEach(({ el, d }, i) => {
        const at = 0.9 + Math.min(y, 4) * 0.22 + Math.min(l, 3) * 0.18 + Math.min(line.length - 1 - i, 8) * 0.05;
        set(el, { '--rx': `${dx.toFixed(1)}px`, '--turn': turn(dx, d), '--at': `${at.toFixed(2)}s` });
        long = Math.max(long, at + 1.9);
      });
    });
  });
  return Math.max(long, 3.5);
}

export function CoreView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<CoreMemories>('core');
  const { f, recolor, forget, hide } = useCoreFeelings();
  const [feeling, setFeeling] = useKept<Feeling | 'all'>('feeling', 'all');
  const [open, setOpen] = useState<string | null>(null);
  const shown = useMemo(() => (data ? shownMoments(data.moments, f) : []), [data, f]);
  // The roll-in (layRoll): the first time there are moments to show (not with Reduce Motion, nor on the example pages,
  // and remembered with the start pages), then each time Roll In Again asks.
  const example = useIsExample();
  const page = useRef<HTMLDivElement>(null);
  const [roll, setRoll] = useState(0);
  const any = shown.length > 0;
  useEffect(() => {
    if (!any || example || !ctx.snap || reducedMotion() || introSeen(ctx.snap, 'core')) return;
    markIntroSeen(ctx.snap, 'core');
    setRoll((n) => n + 1);
  }, [any]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = page.current;
    if (!roll || !el) return;
    const long = layRoll(el);
    el.style.setProperty('--long', `${long.toFixed(2)}s`);
    el.removeAttribute('data-rolling');
    void el.offsetWidth; // so it starts over when played again
    el.setAttribute('data-rolling', '');
    const t = setTimeout(() => el.removeAttribute('data-rolling'), long * 1000 + 150);
    return () => {
      clearTimeout(t);
      el.removeAttribute('data-rolling');
    };
  }, [roll]);
  if (!data) return <Building k={k} what="core" error={error} />;
  const hiddenN = data ? data.moments.length - shown.length : 0;
  const showAgain = hiddenN > 0 && (
    <p className="core-hidden" data-testid="core-hidden">{counted(hiddenN, 'moment')} hidden. <button className="link" data-testid="core-unhide" onClick={() => hide(null, false)}>Show Them Again</button></p>
  );
  if (!shown.length) {
    return (
      <div className="empty" data-testid="explore-core"><h2>No core memories yet</h2>They come from your photos and messages: trips, big days, good news, firsts and conversations that ran deep.{showAgain}</div>
    );
  }
  const n = new Map<Feeling, number>();
  for (const m of shown) n.set(m.shown, (n.get(m.shown) ?? 0) + 1);
  const on = shown.filter((m) => feeling === 'all' || m.shown === feeling);
  const years = [...new Set(on.map(yearOf))].sort().reverse();
  const picked = open ? shown.find((m) => m.id === open) ?? null : null;
  return (
    <div className="stagger" data-testid="explore-core" ref={page}>
      <CoreHero d={data} shown={shown} onOpen={setOpen} onReplay={example || reducedMotion() ? undefined : () => setRoll((n) => n + 1)} />
      <div className="explore-bar">
        <Segmented value={feeling} onChange={setFeeling} items={[
          { id: 'all' as const, label: <>All <span>{count(shown.length)}</span></>, testId: 'core-all' },
          ...FEELINGS.filter((x) => n.get(x) || x === feeling).map((x) => ({ id: x, label: <><FeelingDot f={x} />{FEELING_NAME[x]} <span>{count(n.get(x) ?? 0)}</span></>, testId: `core-${x}` })),
        ]} />
      </div>
      <CoreAi ctx={ctx} f={f} total={shown.length} onForget={forget} />
      <p className="section-note">The moments that stand out: trips, days with many photos or favorites, good news people wrote to you about, birthdays, your first texts with the people closest to you, and conversations that ran deep: arguments, hard or worried talks, long nights, a first “I love you”. The bigger the orb, the more it stands out. Click one to see it.</p>
      {years.map((y) => {
        const ms = on.filter((m) => yearOf(m) === y).reverse(); // in the order they happened
        const most = mostly(ms);
        return <YearRow key={y} y={y} ms={ms} most={most} onOpen={setOpen} />;
      })}
      {years.length === 0 && <div className="empty">None of them felt like {feeling === 'all' ? 'that' : FEELING_NAME[feeling].toLowerCase()}.</div>}
      {showAgain}
      {picked && <CoreSheet m={picked} ctx={ctx} f={f} onClose={() => setOpen(null)} recolor={recolor} onHide={() => {
        hide(picked.id, true);
        setOpen(null);
      }} />}
    </div>
  );
}

function CoreHero({ d, shown, onOpen, onReplay }: { d: CoreMemories; shown: Shown[]; onOpen: (id: string) => void; onReplay?: () => void }) {
  const byId = new Map(shown.map((m) => [m.id, m]));
  const bright = d.brightest.map((id) => byId.get(id)).filter((m): m is Shown => !!m).slice(0, SLOTS.length);
  const t = useThumbs(covers(bright), 360);
  return (
    <section className="explore-hero core-hero" data-testid="core-hero">
      <Stars />
      <div className="core-hero-text">
        <Eyebrow glyph="orb">Core Memories</Eyebrow>
        <div className="hero-num"><b><Num value={shown.length} id="core-count" /></b> <span>{word(shown.length, 'core memory', 'core memories')}</span></div>
        <div className="core-hero-sub">
          <div className="hero-sub">Out of {counted(d.looked.days, 'day')} in your photos and messages{d.first ? `, since ${d.first.slice(0, 4)}` : ''}</div>
          <div className="hero-sub core-hello" aria-hidden>Some moments stay with you. Each keeps the color of how it felt.</div>
        </div>
      </div>
      {onReplay && <button className="core-replay" data-testid="core-replay" onClick={onReplay}><Glyph name="play" size={10} />Roll In Again</button>}
      <div className="core-sky">
        {bright.map((m, i) => {
          const [x, y, size] = SLOTS[i];
          return (
            <button key={m.id} className="core-float" data-testid="core-bright" data-id={m.id} onClick={() => onOpen(m.id)} title={m.title}
              style={{ left: `${x}%`, top: `${y}%`, '--delay': `${i * -1.3}s`, '--dur': `${6 + (i % 3)}s` } as CSSProperties}>
              <Orb m={m} feeling={m.shown} d={size} src={m.cover !== null ? t.get(m.cover) : undefined} />
              <span className="core-float-cap"><b className="truncate">{m.title}</b><em>{m.start.slice(0, 4)}</em></span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function YearRow({ y, ms, most, onOpen }: { y: string; ms: Shown[]; most: Feeling | null; onOpen: (id: string) => void }) {
  const t = useThumbs(covers(ms), 240);
  return (
    <section className="core-year" data-testid="core-year" data-year={y}>
      <header className="core-year-head">
        <b>{y}</b>
        <span>{counted(ms.length, 'core memory', 'core memories')}{most && ms.length > 1 && <> · mostly <FeelingDot f={most} />{FEELING_NAME[most].toLowerCase()}</>}</span>
      </header>
      <div className="core-row">
        {ms.map((m) => (
          <button key={m.id} className="core-card" data-testid="core-orb" data-id={m.id} data-feeling={m.shown} onClick={() => onOpen(m.id)}>
            <span className="core-card-orb"><Orb m={m} feeling={m.shown} d={58 + 42 * m.glow} src={m.cover !== null ? t.get(m.cover) : undefined} /></span>
            <span className="core-card-title">{m.title}</span>
            <span className="core-card-date">{shortRange(m.start, m.end)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

// Who colored them, and reading them with the assistant (AI on only; its data settings confirmed first, as for Ask).
function CoreAi({ ctx, f, total, onForget }: { ctx: Ctx; f: CoreFeelings | null; total: number; onForget: () => void }) {
  const example = useIsExample();
  const [, bump] = useState(0);
  const [retention, setRetention] = useState(false);
  useEffect(() => {
    const l = () => bump((x) => x + 1);
    heard.add(l);
    return () => void heard.delete(l);
  }, []);
  const settings = ctx.snap?.ask.settings;
  const provider = settings?.provider;
  const name = provider ? PROVIDER[provider]?.name ?? 'your assistant' : 'your assistant';
  const aiOn = ctx.snap?.settings.aiOn === true;
  const read = async () => {
    const r = await readCore();
    if (r?.error === 'confirm-retention') setRetention(true);
  };
  const start = () => (settings && provider && !retentionOk(settings, provider) ? setRetention(true) : void read());
  const by = f?.by && Object.keys(f.ai).length ? f.by : null;
  const when = f?.at ? new Date(f.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  return (
    <>
      <div className="core-ai" data-testid="core-ai" data-by={by ? 'ai' : 'rules'}>
        <Glyph name={by ? 'sparkle' : 'orb'} size={15} />
        <span className="core-ai-text">
          {reading ? `${name} is reading ${counted(total, 'moment')}…`
            : by ? `Colors and captions by ${by}${when ? `, ${when}` : ''}. Yours, where you recolored one.`
              : 'Colored by rules, from what your photos show and the words in your texts.'}
          {!example && !aiOn && !reading && <span className="core-ai-sub"> Turn on AI in AI Settings to have {name} read them too.</span>}
        </span>
        {reading ? <Spinner size={14} />
          : !example && aiOn && <Button size="small" ai onClick={start} testAction="core-read">{by ? 'Read Again' : `Read with ${name}`}</Button>}
        {!reading && by && <Button size="small" kind="plain" onClick={onForget} testAction="core-use-rules">Use Rules</Button>}
      </div>
      {readError && !reading && <Banner kind="warning">{readError}</Banner>}
      {retention && provider && (
        <RetentionSheet provider={provider} confirmed={false} onClose={() => setRetention(false)} onConfirm={() => {
          setRetention(false);
          void api.ask({ op: 'confirm-retention', provider }).then(read);
        }} />
      )}
    </>
  );
}

// A moment: its orb, the feeling and why, its photos, who was there, what was said, and where to go from it.
function CoreSheet({ m, ctx, f, onClose, recolor, onHide }: {
  m: Shown; ctx: Ctx; f: CoreFeelings | null; onClose: () => void; recolor: (id: string, f: Feeling | null) => void; onHide: () => void;
}) {
  const big = useThumbs(m.cover !== null ? [m.cover] : [], 480);
  const t = useThumbs(m.sample, 240);
  const places = useArtifact<Places>('places');
  const trip = m.trip ? places.data?.trips.find((x) => x.id === m.trip) ?? null : null;
  const [picking, setPicking] = useState(false);
  const given = aiFor(m, f)?.feeling ?? m.feeling; // what it was before you recolored it
  const why = m.by === 'you' ? 'You colored it' : m.by === 'ai' ? `How ${f?.by ?? 'your assistant'} read it` : m.feeling_why;
  const go = (v: Parameters<Ctx['open']>[0]) => {
    onClose();
    ctx.open(v);
  };
  const pick = (x: Feeling) => {
    recolor(m.id, x === given ? null : x);
    setPicking(false);
  };
  return (
    <Sheet onClose={onClose} testId="core-sheet" width={560}>
      <div className="core-sheet-head" data-feeling={m.shown}>
        <Stars />
        <Orb m={m} feeling={m.shown} d={156} src={m.cover !== null ? big.get(m.cover) : undefined} />
      </div>
      <div className="core-sheet-body">
        <div className="core-feeling" data-testid="core-feeling"><FeelingDot f={m.shown} /><b>{FEELING_NAME[m.shown]}</b><span>· {why}</span></div>
        <h2 className="core-sheet-title">{m.title}</h2>
        <div className="core-date">
          {rangeLabel(m.start, m.end)}{m.days > 1 ? ` · ${counted(m.days, 'day')}` : ''}
          {m.talk && <> · {clockOf(m.talk.from)} to {clockOf(m.talk.to)} · {counted(m.talk.texts, 'text')}</>}
        </div>
        {m.caption && m.caption !== m.title && !(m.talk && m.by !== 'ai') && <p className="core-line" data-testid="core-line">{m.caption}</p>}
        {m.why.length > 0 && <div className="core-why">{m.why.map((w) => <span key={w} className="core-chip">{w}</span>)}</div>}
        {m.people.length > 0 && (
          <div className="core-section">
            <h3>{m.talk ? 'With' : 'Who was there'}</h3>
            <div className="core-people">
              {m.people.map((p) => (
                <button key={p.key ?? p.name} className="core-person" disabled={!p.key} data-testid="core-person" title={p.key ? `Open ${p.name}` : p.name}
                  onClick={() => p.key && go({ id: 'person', key: p.key, name: p.name })}>
                  <Avatar name={p.name} who={p.key ?? p.name} size={40} />
                  <span className="truncate">{p.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {m.sample.length > 0 && (
          <div className="core-section">
            <h3>{counted(m.photos, 'photo')}{m.favorites ? ` · ${counted(m.favorites, 'favorite')}` : ''}</h3>
            <div className="core-photos">
              {m.sample.map((r) => (
                <button key={r} className="core-photo" data-testid="core-photo" onClick={() => ctx.onRecord(r)} title="Open this photo">
                  {t.get(r) ? <img src={t.get(r)} alt="" draggable={false} /> : t.has(r) ? <Glyph name="photo" size={16} /> : null}
                </button>
              ))}
            </div>
          </div>
        )}
        {m.talk && <Exchange talk={m.talk} onOpen={ctx.onConversation} />}
        {m.texts.length > 0 && <Said texts={m.texts} onOpen={ctx.onConversation} />}
        <div className="core-actions">
          {m.talk && <Button onClick={() => ctx.onConversation(m.talk!.rowid)} testAction="core-open-talk">Open the Conversation</Button>}
          {trip && <Button onClick={() => go({ id: 'trip', trip })} testAction="core-open-trip">Open the Trip</Button>}
          <Button onClick={() => go({ id: 'stream', month: m.start.slice(0, 7), day: m.start })} testAction="core-open-day">{m.days > 1 ? 'Its First Day' : 'That Day'} in Your Stream</Button>
          <div className="spacer" />
          <Button kind="plain" onClick={() => setPicking((p) => !p)} testAction="core-not-this">Not This Feeling…</Button>
          <Button kind="plain" onClick={onHide} testAction="core-hide">Hide</Button>
        </div>
        {picking && (
          <div className="core-pick" data-testid="core-pick">
            {FEELINGS.map((x) => (
              <button key={x} data-feeling={x} aria-pressed={x === m.shown} data-testid={`core-pick-${x}`} onClick={() => pick(x)}>
                <FeelingDot f={x} />{FEELING_NAME[x]}
              </button>
            ))}
          </div>
        )}
        {/* Who colored it, when it wasn't the rules: you (with a way back), or the assistant. */}
        {m.by !== 'rules' && (
          <div className="core-by" data-testid="core-by">
            {m.by === 'you' ? <>Colored by you. <button className="link" data-testid="core-undo" onClick={() => recolor(m.id, null)}>Use {FEELING_NAME[given].toLowerCase()} again</button></>
              : `Colored and captioned by ${f?.by ?? 'your assistant'}. Kept on this Mac.`}
          </div>
        )}
      </div>
    </Sheet>
  );
}

// A time there, "YYYY-MM-DDTHH:MM", as a clock shows it: "9:40 PM".
const clockOf = (at: string) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

// What was said those days, as Messages shows a group chat (shared/said.ts lays it out): yours in blue on the right;
// everyone else's gray on the left, their name above and their picture beside, once for texts next to each other. They
// come from different conversations and days, so a small line says the day and time where either changes. Each opens
// its conversation there.
function Said({ texts, onOpen }: { texts: CoreText[]; onOpen: (rowid: number) => void }) {
  const blocks = useMemo(() => saidBlocks(texts), [texts]);
  return (
    <div className="core-section">
      <h3>What was said</h3>
      <div className="core-exchange core-said" data-testid="core-said">
        {blocks.map((b, i) => ('mark' in b
          ? b.mark.at && <div key={i} className="core-exchange-time" data-testid="core-said-mark">{b.mark.day ? dayClockOf(b.mark.at) : clockOf(b.mark.at)}</div>
          : <Run key={i} run={b.run} onOpen={onOpen} />))}
      </div>
    </div>
  );
}

function Run({ run, onOpen }: { run: SaidRun; onOpen: (rowid: number) => void }) {
  const name = phoneName(run.from);
  return (
    <div className={`core-said-run ${run.me ? 'me' : 'them'}`} data-testid="core-said-run" data-me={run.me ? 'yes' : 'no'}>
      {!run.me && <Avatar name={name} who={run.key ?? (isPhone(run.from) ? null : run.from)} size={26} />}
      <div className="core-said-col">
        {!run.me && <div className="msg-author" data-testid="core-said-name">{name}</div>}
        {run.texts.map((x) => (
          <button key={x.rowid} className={`bubble ${x.me ? 'me' : 'them'}${bubbleClass(x.text)}`} data-testid="core-text" data-me={x.me ? 'yes' : 'no'}
            onClick={() => onOpen(x.rowid)} title={x.at ? `${dayClockOf(x.at)}. Open the conversation here` : 'Open the conversation here'}><BubbleText text={x.text} /></button>
        ))}
      </div>
    </div>
  );
}

// A bubble's words (shared/said.ts bubbleOf); a bare link as its site's name (and the place, for a map) rather than
// the whole address; a photo or file sent alone, as Messages names one it can't show.
function BubbleText({ text }: { text: string }) {
  const b = bubbleOf(text);
  if ('text' in b) return <>{b.text}</>;
  if ('attachment' in b) return <><Glyph name={b.attachment === 'Photo' ? 'photo' : b.attachment === 'Video' ? 'video' : 'doc'} size={13} />{b.attachment}</>;
  return (
    <>
      <Glyph name={b.link.map ? 'pin' : 'globe'} size={15} />
      <span className="core-link-text" data-testid="core-link"><b className="truncate">{b.link.site}</b>{b.link.detail && <span className="truncate">{b.link.detail}</span>}</span>
    </>
  );
}
const bubbleClass = (text: string) => {
  const b = bubbleOf(text);
  return 'link' in b ? ' core-link' : 'attachment' in b ? ' attachment' : '';
};

// "Sat, Mar 22 at 9:40 PM", as Messages marks a new day.
const dayClockOf = (at: string) => `${new Date(at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} at ${clockOf(at)}`;

// A conversation's texts, one unbroken stretch of it, as Messages shows them: yours on the right; the time again after
// a pause. Each opens the conversation there, as does a quiet line under it when there were more texts that day.
function Exchange({ talk, onOpen }: { talk: NonNullable<CoreMoment['talk']>; onOpen: (rowid: number) => void }) {
  return (
    <div className="core-section">
      <h3>The conversation</h3>
      <div className="core-exchange" data-testid="core-exchange">
        {talk.lines.map((x, i) => {
          const gap = i === 0 || new Date(x.at).getTime() - new Date(talk.lines[i - 1].at).getTime() >= 15 * 60_000;
          return (
            <div key={x.rowid} className="core-exchange-row">
              {gap && <div className="core-exchange-time">{clockOf(x.at)}</div>}
              <button className={`bubble ${x.me ? 'me' : 'them'}${bubbleClass(x.text)}`} data-testid="core-line-text" data-me={x.me ? 'yes' : 'no'}
                onClick={() => onOpen(x.rowid)} title="Open the conversation here"><BubbleText text={x.text} /></button>
            </div>
          );
        })}
      </div>
      {talk.more > 0 && (
        <button className="link core-exchange-more" data-testid="core-talk-more" onClick={() => onOpen(talk.lines[talk.lines.length - 1].rowid)}
          title="Open the conversation">{counted(talk.more, 'more text')} that day</button>
      )}
    </div>
  );
}
