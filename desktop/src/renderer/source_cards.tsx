// Collected's Your Sources: a card for each of your sources, the most first. Each card has one of its records, picked
// at random: a message as it was sent, a photo, a song, a note, a day on the calendar; under it, the source's name and
// how much there is. Two ways to see them: a carousel, one row going slowly by, round and round (the cards nearest the
// middle a little bigger; still while the pointer's on it, and not at all with Reduce Motion), or a grid that stays
// put. Shuffle picks other records. A card's record opens (a message in its conversation); its name opens the source's
// page.

import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SourceStats } from '../shared/collection.ts';
import { count } from '../shared/format.ts';
import type { SampleRecord, SourceView } from '../shared/types.ts';
import { api } from './api.ts';
import { Segmented, useThumbs } from './explore.tsx';
import { edgeFades } from './edge_fades.ts';
import { Glyph, SourceIcon } from './icons.tsx';
import { describe, GLYPH, useOpener } from './samples.tsx';
import { reducedMotion } from './ui.tsx';

type Cards = Record<string, SampleRecord[]>;

// Kept while the app's open, so the cards are the same each time you come back; Shuffle picks new ones.
let kept: Cards | null = null;

function useCards(ids: string[]): [Cards | null, () => void] {
  const [cards, setCards] = useState<Cards | null>(kept);
  const [turn, setTurn] = useState(0);
  const done = useRef(0);
  const key = ids.join(',');
  const missing = ids.some((id) => !kept || !(id in kept));
  useEffect(() => {
    const shuffle = turn !== done.current;
    if (!shuffle && !missing) return;
    done.current = turn;
    let live = true;
    void api.action('*', 'cards').then((r) => {
      if (!live || !r.ok || !r.data) return;
      const got = { ...(r.data as Cards) };
      for (const id of ids) got[id] ??= [];
      // A shuffle takes all new ones; a source just collected gets its own, and the rest keep theirs.
      kept = shuffle ? got : { ...got, ...(kept ?? {}) };
      setCards(kept);
    });
    return () => {
      live = false;
    };
  }, [turn, missing ? key : '']);
  return [cards, () => setTurn((n) => n + 1)];
}

type View = 'carousel' | 'grid';
const VIEW_KEY = 'homecoming.yourSources.view'; // the view you picked, kept on this Mac
const savedView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'carousel';
  } catch {
    return 'carousel';
  }
};

export function SourceCards({ items, stats, onOpen }: { items: SourceView[]; stats?: Record<string, SourceStats>; onOpen: (id: string) => void }) {
  const [cards, shuffle] = useCards(items.map((v) => v.id));
  const [view, setView] = useState<View>(savedView);
  const { open, sheets } = useOpener();
  const photos = useMemo(() => items.flatMap((v) => (cards?.[v.id] ?? []).filter((r) => r.kind === 'photo' || r.kind === 'video').map((r) => r.rowid)), [items, cards]);
  const thumbs = useThumbs(photos, 480);
  const pick = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch { /* kept for now only */ }
  };
  const card = (v: SourceView, dup = false) => {
    const r = cards?.[v.id]?.[0];
    return <Card key={`${dup ? 'b' : 'a'}:${v.id}`} v={v} r={r} s={stats?.[v.id]} dup={dup} waiting={!cards} thumb={r ? thumbs.get(r.rowid) : undefined} onOpen={onOpen} onRecord={open} />;
  };
  return (
    <section className="group" data-testid="src-cards" data-view={view}>
      <h3 className="group-title src-cards-head">Your Sources
        <span className="src-cards-tools">
          <Segmented value={view} onChange={pick} items={[{ id: 'carousel', label: 'Carousel', testId: 'cards-view-carousel' }, { id: 'grid', label: 'Grid', testId: 'cards-view-grid' }]} />
          <button className="link-btn" onClick={shuffle} data-testid="cards-shuffle" title="Pick other records for the cards"><Glyph name="reload" size={10} /> Shuffle</button>
        </span>
      </h3>
      {view === 'grid'
        ? <div className="rec-grid" data-testid="rec-grid">{items.map((v) => card(v))}</div>
        : <Carousel n={items.length} render={(dup) => items.map((v) => card(v, dup))} />}
      {sheets}
    </section>
  );
}

// ---- The carousel

const SPEED = 16; // px a second, going by
const SHRINK = 0.1; // how much smaller the cards at the ends are than the one in the middle
const DIM = 0.3; // and how much fainter

function Carousel({ n, render }: { n: number; render: (dup: boolean) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [loop, setLoop] = useState(false); // round and round: a second set of the cards after the first
  const x = useRef(0); // where it is (scrollLeft rounds to the pixel; this doesn't)
  const idle = useRef(0); // still until then
  const over = useRef(false);
  const onScreen = useRef(true);
  const span = useRef(0); // one set's width
  const rest = (ms: number) => (idle.current = Math.max(idle.current, performance.now() + ms));

  // Round and round only when one set is wider than the row.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const cs = el.querySelectorAll<HTMLElement>('.rec-card');
      const one = loop && cs.length > n ? cs[n].offsetLeft - cs[0].offsetLeft : el.scrollWidth;
      span.current = loop ? one : 0;
      const wide = one > el.clientWidth + 24;
      if (wide !== loop) setLoop(wide);
      depth();
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loop, n]);

  // Nearer the middle, bigger and brighter: the row has some depth to it.
  const depth = () => {
    const el = ref.current;
    if (!el) return;
    const half = el.clientWidth / 2;
    const mid = el.scrollLeft + half;
    const at: { x: number; w: number }[] = [];
    for (const c of el.querySelectorAll<HTMLElement>('.rec-card')) {
      at.push({ x: c.offsetLeft, w: c.offsetWidth });
      const d = Math.min(1, Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid) / (half + c.offsetWidth / 2));
      c.style.setProperty('--s', (1 - SHRINK * d * d).toFixed(3));
      c.style.setProperty('--o', (1 - DIM * d * d).toFixed(3));
    }
    const [l, r] = edgeFades(at, el.scrollLeft, el.scrollLeft + el.clientWidth);
    el.style.setProperty('--fl', `${l.toFixed(1)}px`);
    el.style.setProperty('--fr', `${r.toFixed(1)}px`);
  };

  // Gone into the second set: the same place in the first (the cards there are the same).
  const wrap = () => {
    const el = ref.current;
    if (el && loop && span.current && el.scrollLeft >= span.current) {
      el.scrollLeft -= span.current;
      x.current = el.scrollLeft;
    }
  };

  // Going by: a frame at a time while it can, checked again now and then while it can't (the window or the tab out of
  // sight, the pointer on it, just scrolled or clicked, Reduce Motion).
  useEffect(() => {
    const el = ref.current;
    if (!el || !loop) return;
    let raf = 0;
    let last = 0;
    const can = () => !reducedMotion() && document.visibilityState === 'visible' && !over.current && performance.now() > idle.current && onScreen.current
      && el.checkVisibility({ visibilityProperty: true });
    const frame = (t: number) => {
      if (!can()) {
        raf = 0;
        return;
      }
      x.current += (SPEED * Math.min(64, last ? t - last : 16)) / 1000;
      last = t;
      if (span.current && x.current >= span.current) x.current -= span.current;
      el.scrollLeft = x.current;
      depth();
      raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (raf || !can()) return;
      x.current = el.scrollLeft;
      last = 0;
      raf = requestAnimationFrame(frame);
    };
    const io = new IntersectionObserver(([e]) => (onScreen.current = e.isIntersecting), { root: el.closest('.scroll') });
    io.observe(el);
    const every = setInterval(kick, 700);
    return () => {
      clearInterval(every);
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [loop]);

  return (
    <div className="rec-carousel" ref={ref} data-testid="rec-carousel" data-loop={loop}
      onPointerEnter={() => (over.current = true)} onPointerLeave={() => {
        over.current = false;
        rest(1200);
      }}
      onWheel={() => rest(3000)} onPointerDown={() => rest(4000)} onKeyDown={() => rest(6000)} onFocus={() => rest(6000)}
      onScroll={() => {
        wrap();
        depth();
      }}>
      <div className="rec-track">
        {render(false)}
        {loop && render(true)}
      </div>
    </div>
  );
}

const monthYear = (ts: string) => {
  const d = new Date(ts.length === 10 ? `${ts}T12:00:00` : ts);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', year: 'numeric' });
};

// dup: the carousel's second set, there only so it goes round without a gap (not read out, not tabbed to).
function Card({ v, r, s, dup, waiting, thumb, onOpen, onRecord }: {
  v: SourceView; r?: SampleRecord; s?: SourceStats; dup: boolean; waiting: boolean; thumb?: string; onOpen: (id: string) => void; onRecord: (r: SampleRecord) => void;
}) {
  const n = s ? s.count : v.records;
  const unit = s ? s.unit[n === 1 ? 0 : 1] : n === 1 ? 'record' : 'records';
  const when = r ? monthYear(r.ts) : '';
  return (
    <div className={`rec-card k-${r?.kind ?? 'none'}`} data-id={v.id} data-testid={dup ? undefined : `card-${v.id}`} data-kind={r?.kind}
      aria-hidden={dup || undefined} inert={dup || undefined}>
      {r ? (
        <button className="rec-face" onClick={() => onRecord(r)} data-testid={dup ? undefined : 'card-record'} title={r.kind === 'message' ? 'Open this conversation' : 'Open this'}>
          <Face r={r} thumb={thumb} />
          {when && <span className="rec-date">{when}</span>}
        </button>
      ) : (
        <button className={`rec-face rec-none ${waiting ? 'waiting' : ''}`} onClick={() => onOpen(v.id)} tabIndex={-1}>
          <SourceIcon id={v.id} group={v.group} size={44} />
        </button>
      )}
      <button className="rec-foot" onClick={() => onOpen(v.id)} data-testid={dup ? undefined : `row-${v.id}`} title={`Open ${v.name}`}>
        <SourceIcon id={v.id} group={v.group} size={26} />
        <span className="rec-name">{v.name}</span>
        <span className="rec-count">{count(n)} {unit}</span>
      </button>
    </div>
  );
}

// A record as what it is.
function Face({ r, thumb }: { r: SampleRecord; thumb?: string }) {
  const d = describe(r);
  switch (r.kind) {
    case 'photo':
    case 'video':
      return (
        <span className="rec-photo">
          {thumb ? <img src={thumb} alt="" draggable={false} /> : <Glyph name="photo" size={22} />}
          {r.kind === 'video' && <span className="rec-play"><Glyph name="play" size={11} /></span>}
        </span>
      );
    case 'message':
      return (
        <span className={`rec-chat ${r.is_me ? 'me' : ''}`}>
          <span className="rec-who">{d.sub}</span>
          <span className="rec-bubble">{d.title}</span>
        </span>
      );
    case 'event': {
      const day = new Date(r.ts.length === 10 ? `${r.ts}T12:00:00` : r.ts);
      return (
        <span className="rec-event">
          <span className="rec-cal"><i>{day.toLocaleString(undefined, { month: 'short' })}</i><b>{day.getDate()}</b></span>
          <span className="rec-title">{d.title}</span>
          {d.sub && <span className="rec-sub">{d.sub}</span>}
        </span>
      );
    }
    case 'note':
      return <span className="rec-note">{r.text || r.title}</span>;
    case 'search':
      return (
        <span className="rec-search">
          <span className="rec-field"><Glyph name="search" size={11} /><span>{r.title || r.text}</span></span>
          {d.sub && <span className="rec-sub">{d.sub}</span>}
        </span>
      );
    case 'song':
    case 'listen':
    case 'media':
      return (
        <span className="rec-song">
          <span className="rec-art"><Glyph name={r.kind === 'media' ? 'play' : 'music'} size={20} /></span>
          <span className="rec-title">{d.title}</span>
          {d.sub && <span className="rec-sub">{d.sub}</span>}
        </span>
      );
    default:
      return (
        <span className="rec-plain">
          <span className="rec-glyph"><Glyph name={GLYPH[r.kind] ?? 'doc'} size={15} /></span>
          <span className="rec-title">{d.title}</span>
          {d.sub && <span className="rec-sub">{d.sub}</span>}
        </span>
      );
  }
}
