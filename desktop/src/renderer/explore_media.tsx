// Listening and Watching, each number drawn as what it is. Your artists as bubbles sized by plays; your top songs on a
// turntable (point at one to put it on); the song of each week or month on a record you scrub through; your artists
// rising and fading as a stream, with your eras under it; songs on repeat as cassettes; when you listen on a clock and
// by weekday on a level meter. Shows and channels as posters that tilt toward the pointer, your longest evenings
// video by video across a night sky, every evening on a calendar, and what you watched again as stacked cards.
// No artwork is fetched: every poster, record label and tape is colored from its name. Each thing opens the record it
// came from; motion stops with Reduce Motion (styles.css turns animations off, and the tilt checks).

import { type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { initials } from '../shared/avatar.ts';
import { count } from '../shared/format.ts';
import { type Binge, type ChannelCount, hourLabel, type OnRepeat, type Rewatched, type SongTimeline, type TrackPlays, WEEKDAYS } from '../shared/explore.ts';
import { counted, dayLabel, monthYear, quarterRange, useKept, useSize } from './explore.tsx';
import { Button, reducedMotion } from './ui.tsx';

// ---------------------------------------------------------------- shared

const word = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
// A name's own two colors and pattern, the same every time: a record label's, a tape's, a poster's, a sleeve's.
export function artOf(name: string) {
  const h = hash(name || '?');
  const a = h % 360, b = (a + 28 + ((h >>> 9) % 64)) % 360;
  return { a: `hsl(${a} 74% 62%)`, b: `hsl(${b} 66% 42%)`, angle: 110 + ((h >>> 5) % 140), pattern: (h >>> 13) % 4 };
}
export const artStyle = (name: string): CSSProperties => {
  const t = artOf(name);
  return { '--art-a': t.a, '--art-b': t.b, '--art-angle': `${t.angle}deg` } as CSSProperties;
};

type Tip = { x: number; y: number; title: string; rows: [string, string][] } | null;
function tipAt(e: { clientX: number; clientY: number }, el: HTMLElement | null, title: string, rows: [string, string][]): Tip {
  const r = el?.getBoundingClientRect();
  return r ? { x: e.clientX - r.left, y: e.clientY - r.top, title, rows } : null;
}
function TipBox({ tip }: { tip: Tip }) {
  if (!tip) return null;
  return (
    <div className="viz-tip" style={{ left: tip.x, top: tip.y }} role="status">
      {tip.rows.map(([v, l], i) => <div key={i}><b>{v}</b> {l}</div>)}
      <div className="viz-tip-title">{tip.title}</div>
    </div>
  );
}
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const monthOf = (m: string, year = true) => new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, year ? { month: 'long', year: 'numeric' } : { month: 'short' });
// A step of a timeline, said: "the week of Sep 21, 2026", "September 2026", "Jul to Sep 2026".
function stepName(unit: SongTimeline['unit'], key: string): string {
  if (unit === 'week') return `the week of ${dayLabel(key)}`;
  if (unit === 'month') return monthOf(key);
  const [y, q] = key.split('-Q').map(Number);
  const m = (i: number) => new Date(y, (q - 1) * 3 + i, 15).toLocaleDateString(undefined, { month: 'short' });
  return `${m(0)} to ${m(2)} ${y}`;
}
export const UNIT_WORD = { week: 'week', month: 'month', quarter: 'season' } as const;
const stepTitle = (unit: SongTimeline['unit'], key: string) => (unit === 'week' ? `Week of ${dayLabel(key)}` : stepName(unit, key));
// Where to label a timeline of n steps: every one, every other, or about six evenly.
function tickSteps(n: number, most = 6): number[] {
  const every = n <= 8 ? 1 : n <= 16 ? 2 : Math.ceil(n / most);
  return Array.from({ length: n }, (_, k) => k).filter((k) => k % every === 0);
}
function stepTick(unit: SongTimeline['unit'], key: string, first: boolean): string {
  if (unit === 'week') return shortDay(key);
  if (unit === 'month') return first || key.endsWith('-01') ? `${monthOf(key, false)} ${key.slice(0, 4)}` : monthOf(key, false);
  return key.endsWith('Q1') || first ? key.slice(0, 4) : '';
}
// The date a step starts (for placing eras, which are quarters, on a timeline of any step).
function stepStart(unit: SongTimeline['unit'], key: string): number {
  if (unit === 'week') return new Date(`${key}T00:00:00`).getTime();
  if (unit === 'month') return new Date(`${key}-01T00:00:00`).getTime();
  const [y, q] = key.split('-Q').map(Number);
  return new Date(y, (q - 1) * 3, 1).getTime();
}
const STEP_MS = { week: 7 * 864e5, month: 30.44 * 864e5, quarter: 91.3 * 864e5 } as const;

// A smooth line through points (Catmull-Rom, as cubic Béziers).
function smooth(pts: [number, number][], move = true): string {
  if (!pts.length) return '';
  let d = `${move ? 'M' : 'L'}${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

// ---------------------------------------------------------------- your artists, as bubbles

// Circles for these sizes (area by value) packed toward the middle of a box, the biggest first, each where it touches
// one already placed nearest the middle. A wide box is filled as an ellipse. Ones that can't fit shrink everything.
export function packCircles(values: number[], w: number, h: number): { x: number; y: number; r: number }[] {
  if (w < 40 || h < 40 || !values.length) return [];
  const total = values.reduce((a, v) => a + Math.max(1, v), 0);
  let best: { x: number; y: number; r: number }[] = [];
  for (let fill = 0.56; fill > 0.18; fill *= 0.9) {
    const k = Math.sqrt((w * h * fill) / (Math.PI * total));
    const rs = values.map((v) => Math.max(4, Math.min(h / 2 - 3, k * Math.sqrt(Math.max(1, v)))));
    const out = place(rs, w, h);
    if (out.length === rs.length) return out;
    if (out.length > best.length) best = out;
  }
  return best;
}
function place(rs: number[], w: number, h: number) {
  const out: { x: number; y: number; r: number }[] = [];
  const cx = w / 2, cy = h / 2, squash = h / w;
  for (const r of rs) {
    if (!out.length) {
      out.push({ x: cx, y: cy, r });
      continue;
    }
    let pick: { x: number; y: number; r: number } | null = null, pd = Infinity;
    for (const o of out) {
      for (let k = 0; k < 30; k++) {
        const a = (k / 30) * Math.PI * 2 + o.r;
        const x = o.x + Math.cos(a) * (o.r + r + 2), y = o.y + Math.sin(a) * (o.r + r + 2);
        if (x - r < 2 || x + r > w - 2 || y - r < 2 || y + r > h - 2) continue;
        const d = ((x - cx) * squash) ** 2 + (y - cy) ** 2;
        if (d >= pd) continue;
        if (out.every((p) => (p.x - x) ** 2 + (p.y - y) ** 2 >= (p.r + r + 1.5) ** 2)) {
          pick = { x, y, r };
          pd = d;
        }
      }
    }
    if (!pick) break;
    out.push(pick);
  }
  return out;
}

type ArtistRow = { name: string; plays: number; rowid: number; minutes?: number; first?: string; last?: string };
export function ArtistBubbles({ artists, onRecord }: { artists: ArtistRow[]; onRecord: (r: number) => void }) {
  const [box, size] = useSize<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const [hover, setHover] = useState<string | null>(null);
  const h = Math.round(Math.max(250, Math.min(440, size.w * 0.5)));
  const placed = useMemo(() => packCircles(artists.map((a) => a.plays), size.w, h), [artists, size.w, h]);
  const max = artists[0]?.plays ?? 1;
  return (
    <div className="lm-bubbles" ref={box} style={{ height: h }} onPointerLeave={() => { setTip(null); setHover(null); }} data-testid="listening-bubbles">
      {placed.map((c, i) => {
        const a = artists[i];
        const rows: [string, string][] = [[count(a.plays), word(a.plays, 'play')]];
        if (a.minutes) rows.push([count(Math.round(a.minutes / 60)), word(Math.round(a.minutes / 60), 'hour')]);
        if (a.first && a.last) rows.push([monthYear(a.first), `to ${monthYear(a.last)}`]);
        return (
          <button key={a.name} className={`lm-bubble ${hover && hover !== a.name ? 'dim' : ''} ${i === 0 ? 'top' : ''}`} data-name={a.name}
            style={{ left: c.x - c.r, top: c.y - c.r, width: c.r * 2, height: c.r * 2, ...artStyle(a.name), animationDelay: `${60 + Math.min(i, 40) * 24}ms, ${(i % 7) * 0.7}s`, '--rise': `${(a.plays / max) * 3 + 1.5}px` } as CSSProperties}
            onPointerEnter={() => setHover(a.name)} onPointerMove={(e) => setTip(tipAt(e, box.current, a.name, rows))} onClick={() => onRecord(a.rowid)}
            aria-label={`${a.name}: ${counted(a.plays, 'play')}`}>
            {c.r >= 34 ? <span className="lm-bubble-name" style={{ fontSize: Math.max(10.5, Math.min(19, c.r / 3.7)) }}>{a.name}</span>
              : c.r >= 13 ? <span className="lm-bubble-ini" style={{ fontSize: Math.max(9, c.r * 0.62) }}>{initials(a.name) || a.name.slice(0, 1)}</span> : null}
            {c.r >= 44 && <span className="lm-bubble-n">{count(a.plays)}</span>}
          </button>
        );
      })}
      <TipBox tip={tip} />
    </div>
  );
}

// ---------------------------------------------------------------- top songs, on a turntable

// A song's record: grooves that turn and a label in the artist's colors.
export function Disc({ artist, title, small }: { artist: string; title?: string; small?: boolean }) {
  return (
    <span className={`lm-disc ${small ? 'small' : ''}`} style={artStyle(artist)} aria-hidden>
      <span className="lm-disc-label">{title && !small && <b>{title}</b>}</span>
    </span>
  );
}

export function Turntable({ tracks, onRecord }: { tracks: TrackPlays[]; onRecord: (r: number) => void }) {
  const [on, setOn] = useState(0);
  const [all, setAll] = useKept('all-songs', false);
  const [arm, setArm] = useState(reducedMotion());
  useEffect(() => {
    if (reducedMotion()) return;
    const t = setTimeout(() => setArm(true), 650);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => setOn(0), [tracks]);
  const t = tracks[on] ?? tracks[0];
  if (!t) return null;
  const shown = all ? tracks : tracks.slice(0, 10);
  const max = tracks[0].plays || 1;
  return (
    <div className="lm-turntable" data-testid="listening-songs">
      <div className="lm-deck">
        <button className="lm-platter" onClick={() => onRecord(t.rowid)} title={`Open ${t.title}, by ${t.artist}`} aria-label={`Open ${t.title}, by ${t.artist}`} data-testid="listening-deck">
          <span className={`lm-spin ${arm ? 'playing' : ''}`} key={`${t.title}-${t.artist}`}><Disc artist={t.artist} title={t.title} /></span>
        </button>
        <span className={`lm-arm ${arm ? 'on' : ''}`} aria-hidden><i /></span>
        <div className="lm-now">
          <div className="lm-now-eyebrow">{on === 0 ? 'Played most' : `Number ${on + 1}`}</div>
          <div className="lm-now-title" title={t.title}>{t.title}</div>
          <div className="lm-now-sub">{t.artist} · {counted(t.plays, 'play')}</div>
        </div>
      </div>
      <div className="lm-songs-wrap">
        <ol className="lm-songs">
          {shown.map((s, i) => (
            <li key={`${s.title}-${s.artist}`}>
              <button className={`lm-song ${i === on ? 'on' : ''}`} onPointerEnter={() => setOn(i)} onFocus={() => setOn(i)} onClick={() => onRecord(s.rowid)}
                title={`${s.title} · ${s.artist}: ${counted(s.plays, 'play')}`} style={{ animationDelay: `${Math.min(i, 14) * 30}ms` }}>
                <span className="lm-song-rank">{i + 1}</span>
                <Disc artist={s.artist} small />
                <span className="lm-song-main"><span className="truncate">{s.title}</span><span className="truncate lm-song-sub">{s.artist}</span></span>
                <span className="lm-song-bar"><i style={{ width: `${Math.max(3, (s.plays / max) * 100)}%` }} /></span>
                <span className="lm-song-n">{count(s.plays)}</span>
              </button>
            </li>
          ))}
        </ol>
        {!all && tracks.length > shown.length && <div className="more-row"><Button onClick={() => setAll(true)} testAction="listening-all-songs">Show All {count(tracks.length)}</Button></div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the song of each week, scrubbed through

export function SongOfTheStep({ tl, onRecord }: { tl: SongTimeline; onRecord: (r: number) => void }) {
  const n = tl.keys.length;
  const latest = useMemo(() => {
    for (let i = n - 1; i >= 0; i--) if (tl.top[i]) return i;
    return n - 1;
  }, [tl]);
  const [at, setAt] = useState(latest);
  useEffect(() => setAt(latest), [tl]);
  const cols = useRef<HTMLDivElement>(null);
  const i = Math.min(at, n - 1);
  const top = tl.top[i];
  const max = Math.max(1, ...tl.plays);
  const unit = UNIT_WORD[tl.unit];
  const scrub = (e: ReactPointerEvent) => {
    const r = cols.current?.getBoundingClientRect();
    if (!r) return;
    setAt(Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n))));
  };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -n, End: n }[e.key];
    if (step) {
      e.preventDefault();
      setAt(Math.max(0, Math.min(n - 1, i + step)));
    } else if ((e.key === 'Enter' || e.key === ' ') && top) {
      e.preventDefault();
      onRecord(top.rowid);
    }
  };
  const ticks = tickSteps(n);
  return (
    <div className="lm-sots">
      <div className="lm-sots-now">
        <button className="lm-sots-disc" onClick={() => top && onRecord(top.rowid)} disabled={!top} aria-label={top ? `Open ${top.title}` : `Nothing played ${stepName(tl.unit, tl.keys[i])}`}
          title={top ? `Open ${top.title}, by ${top.artist}` : undefined} data-testid="listening-sots-disc">
          <span className={`lm-spin playing ${top ? '' : 'empty'}`} key={i}><Disc artist={top?.artist ?? ''} /></span>
        </button>
        <div className="lm-sots-words" aria-live="polite">
          <div className="lm-now-eyebrow">{stepTitle(tl.unit, tl.keys[i])}</div>
          {top ? (
            <>
              <div className="lm-now-title" title={top.title} data-testid="listening-sots-title">{top.title}</div>
              <div className="lm-now-sub">{top.artist}</div>
              <div className="lm-sots-n">{counted(top.plays, 'play')}, of {counted(tl.plays[i], 'song')} that {unit}</div>
            </>
          ) : <div className="lm-now-sub" data-testid="listening-sots-title">Nothing played that {unit}</div>}
        </div>
      </div>
      <div className="lm-sots-track">
        <div className="lm-sots-cols" ref={cols} role="slider" tabIndex={0} aria-label={`Song of the ${unit}`} aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={i}
          aria-valuetext={top ? `${stepName(tl.unit, tl.keys[i])}: ${top.title}` : stepName(tl.unit, tl.keys[i])} data-testid="listening-timeline"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); scrub(e); }} onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons) scrub(e); }} onKeyDown={key}>
          {tl.plays.map((p, k) => (
            <span key={tl.keys[k]} className={`lm-sots-col ${k === i ? 'on' : ''}`} style={{ ...artStyle(tl.top[k]?.artist ?? ''), animationDelay: `${Math.round((k / n) * 500)}ms` } as CSSProperties}>
              <i style={{ height: `${p ? Math.max(4, (p / max) * 100) : 0}%` }} />
            </span>
          ))}
          <span className="lm-sots-head" style={{ left: `${((i + 0.5) / n) * 100}%` }} />
        </div>
        <div className="lm-sots-axis">
          {ticks.map((k) => <span key={k} style={{ left: `${((k + 0.5) / n) * 100}%` }}>{stepTick(tl.unit, tl.keys[k], k === 0)}</span>)}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- phases: your artists rising and fading

type Era = { artist: string; start: string; end: string; plays: number; rowid: number };
export function Phases({ tl, eras, onRecord }: { tl: SongTimeline; eras: Era[]; onRecord: (r: number) => void }) {
  const [box, size] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [tip, setTip] = useState<Tip>(null);
  const W = size.w, H = Math.round(Math.max(170, Math.min(250, W * 0.26))), n = tl.keys.length, pad = 6;
  const layout = useMemo(() => {
    if (!W) return null;
    const totals = tl.keys.map((_, i) => tl.artists.reduce((a, s) => a + s.values[i], 0));
    const k = (H - 16) / Math.max(1, ...totals);
    const x = (i: number) => pad + (i / Math.max(1, n - 1)) * (W - pad * 2);
    const base = totals.map((t) => H / 2 - (t * k) / 2);
    const bands = tl.artists.map((s) => {
      const lo = base.slice(), hi = base.map((b, i) => b + s.values[i] * k);
      for (let i = 0; i < n; i++) base[i] = hi[i];
      const peak = s.values.indexOf(Math.max(...s.values));
      return { s, lo, hi, peak, d: `${smooth(lo.map((y, i) => [x(i), y]))}${smooth(hi.map((y, i) => [x(i), y] as [number, number]).reverse(), false)}Z` };
    });
    return { bands, x };
  }, [tl, W, H]);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const at = (e: ReactPointerEvent<SVGElement>) => {
    const r = box.current!.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - pad) / (W - pad * 2)) * (n - 1))));
    const y = e.clientY - r.top;
    const b = layout!.bands.findIndex((bd) => y >= bd.lo[i] - 1 && y <= bd.hi[i] + 1);
    return { i, b };
  };
  const t0 = stepStart(tl.unit, tl.keys[0]), t1 = stepStart(tl.unit, tl.keys[n - 1]);
  const xAt = (ms: number) => pad + ((ms - t0) / Math.max(1, t1 - t0)) * (W - pad * 2);
  const ribbon = eras.map((e) => {
    const [ys, qs] = e.start.split('-Q').map(Number), [ye, qe] = e.end.split('-Q').map(Number);
    // Each step is as much before its point as after it, so the last one, whose point is at the edge, has a place too.
    const a = Math.max(pad, xAt(new Date(ys, (qs - 1) * 3, 1).getTime() - STEP_MS[tl.unit] * 0.5)), b = Math.min(W - pad, xAt(new Date(ye, qe * 3, 1).getTime() - STEP_MS[tl.unit] * 0.5));
    return { e, a, w: b - a };
  }).filter((r) => W > 0 && r.w >= 3);
  const ticks = tickSteps(n, W < 520 ? 4 : 6);
  return (
    <div className="lm-phases" data-testid="listening-phases">
      <div className="lm-stream" ref={box} style={{ height: H }} onPointerLeave={() => { setHover(null); setTip(null); }}>
        {layout && <svg width={W} height={H} role="img" aria-label={`Your top ${tl.artists.length} artists, ${UNIT_WORD[tl.unit]} by ${UNIT_WORD[tl.unit]}`}>
          <defs>
            {layout.bands.map(({ s }, j) => {
              const t = artOf(s.name);
              return <linearGradient key={j} id={`lm-band-${uid}-${j}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={t.a} /><stop offset="1" stopColor={t.b} /></linearGradient>;
            })}
          </defs>
          <g className="lm-stream-bands">
            {layout.bands.map((bd, j) => (
              <path key={bd.s.name} d={bd.d} fill={`url(#lm-band-${uid}-${j})`} className={`lm-band ${hover !== null && hover !== j ? 'dim' : ''}`} data-name={bd.s.name}
                onPointerMove={(e) => {
                  const { i } = at(e);
                  setHover(j);
                  setTip(tipAt(e, box.current, bd.s.name, [[count(bd.s.values[i]), `${word(bd.s.values[i], 'play')} ${stepName(tl.unit, tl.keys[i])}`], [count(bd.s.values.reduce((a, v) => a + v, 0)), 'in all']]));
                }}
                onClick={() => onRecord(bd.s.rowid)} />
            ))}
          </g>
          {layout.bands.map((bd, j) => {
            const th = bd.hi[bd.peak] - bd.lo[bd.peak];
            if (th < 15) return null;
            const x = Math.max(40, Math.min(W - 40, layout.x(bd.peak)));
            return <text key={j} x={x} y={(bd.lo[bd.peak] + bd.hi[bd.peak]) / 2 + 4} className={`lm-band-name ${hover !== null && hover !== j ? 'dim' : ''}`} textAnchor="middle">{bd.s.name.length > 22 ? `${bd.s.name.slice(0, 20)}…` : bd.s.name}</text>;
          })}
        </svg>}
        <TipBox tip={tip} />
      </div>
      {layout && <div className="lm-stream-axis">{ticks.map((k) => <span key={k} style={{ left: layout.x(k) }}>{stepTick(tl.unit, tl.keys[k], k === 0)}</span>)}</div>}
      {ribbon.length > 0 && (
        <div className="lm-eras" data-testid="listening-eras">
          {ribbon.map(({ e, a, w }) => (
            <button key={e.start} className="lm-era" style={{ left: a, width: w, ...artStyle(e.artist) }} onClick={() => onRecord(e.rowid)}
              title={`${e.artist}: your most played, ${quarterRange(e.start, e.end)} (${counted(e.plays, 'play')})`}>
              {w > 46 && <span className="truncate">{e.artist}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- on repeat, as cassettes

export function Cassettes({ items, onRecord }: { items: OnRepeat[]; onRecord: (r: number) => void }) {
  const max = Math.max(1, ...items.map((r) => r.plays));
  return (
    <div className="lm-tapes" data-testid="listening-tapes">
      {items.map((r, i) => (
        <button key={`${r.title}-${r.date}`} className="lm-tape" style={{ ...artStyle(r.artist), animationDelay: `${i * 55}ms`, '--wound': r.plays / max } as CSSProperties}
          onClick={() => onRecord(r.rowid)} title={`${r.title} · ${r.artist}: ${r.plays} times on ${dayLabel(r.date)}`}>
          <span className="lm-tape-label"><b className="truncate">{r.title}</b><i className="truncate">{r.artist}</i></span>
          <span className="lm-tape-window"><span className="lm-reel left" /><span className="lm-reel right" /></span>
          <span className="lm-tape-date">{dayLabel(r.date)}</span>
          <span className="lm-tape-count">{r.plays}×</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- when: a 24-hour clock, and a level meter by weekday

// Wedge from hour a to hour b (midnight at the top, noon at the bottom), between radii r0 and r1.
function wedge(a: number, b: number, r0: number, r1: number): string {
  const p = (h: number, r: number) => {
    const t = (h / 24) * Math.PI * 2 - Math.PI / 2;
    return `${(Math.cos(t) * r).toFixed(2)},${(Math.sin(t) * r).toFixed(2)}`;
  };
  const big = b - a > 12 ? 1 : 0;
  return `M${p(a, r0)}L${p(a, r1)}A${r1},${r1} 0 ${big} 1 ${p(b, r1)}L${p(b, r0)}A${r0},${r0} 0 ${big} 0 ${p(a, r0)}Z`;
}

export function HourClock({ hours, unit, night, testId }: { hours: number[]; unit: string; night?: number; testId?: string }) {
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(1, ...hours);
  const peak = hours.indexOf(Math.max(...hours));
  const shown = at ?? peak;
  const R = 88, r0 = 34;
  const pos = (h: number, r: number) => [Math.cos((h / 24) * Math.PI * 2 - Math.PI / 2) * r, Math.sin((h / 24) * Math.PI * 2 - Math.PI / 2) * r];
  return (
    <div className="lm-clock" data-testid={testId} onPointerLeave={() => setAt(null)}>
      <svg viewBox="-112 -112 224 224" role="img" aria-label={`${unit} by hour of the day; most at ${hourLabel(peak)}`}>
        {night !== undefined && <path className="lm-clock-night" d={wedge(0, 5, r0 - 6, R + 6)} />}
        <circle r={R} className="lm-clock-ring" />
        <circle r={(R + r0) / 2} className="lm-clock-ring faint" />
        {hours.map((n, h) => (
          <g key={h} onPointerEnter={() => setAt(h)} onClick={() => setAt(h)} data-hour={h}>
            <path d={wedge(h, h + 1, r0 - 6, R + 6)} className="lm-clock-hit" />
            <path d={wedge(h + 0.1, h + 0.9, r0, r0 + Math.max(n ? 3 : 1, (n / max) * (R - r0)))} className={`lm-petal ${h === shown ? 'on' : ''} ${h < 5 && night !== undefined ? 'late' : ''}`}
              style={{ animationDelay: `${120 + h * 24}ms` }} />
          </g>
        ))}
        {[0, 6, 12, 18].map((h) => {
          const [x, y] = pos(h, R + 16);
          return <text key={h} x={x} y={y + 3.5} className="lm-clock-tick" textAnchor="middle">{hourLabel(h)}</text>;
        })}
        <g className="lm-clock-moon" transform={`translate(${pos(23.2, R + 16).join(',')})`}><circle r="4.2" /><circle r="3.6" cx="2.2" cy="-1.4" className="cut" /></g>
        <g className="lm-clock-sun" transform={`translate(${pos(13, R + 16).join(',')})`}>
          <circle r="3" />
          {Array.from({ length: 8 }, (_, k) => <line key={k} x1={Math.cos((k * Math.PI) / 4) * 4.6} y1={Math.sin((k * Math.PI) / 4) * 4.6} x2={Math.cos((k * Math.PI) / 4) * 6.4} y2={Math.sin((k * Math.PI) / 4) * 6.4} />)}
        </g>
        <text y="-2" className="lm-clock-mid" textAnchor="middle" data-testid={testId && `${testId}-hour`}>{hourLabel(shown)}</text>
        <text y="13" className="lm-clock-sub" textAnchor="middle">{count(hours[shown] ?? 0)} {word(hours[shown] ?? 0, unit.replace(/s$/, ''), unit)}</text>
      </svg>
      {night !== undefined && <div className="lm-clock-note"><i />{Math.round(night * 100)}% after midnight, 12 to 5 am</div>}
    </div>
  );
}

// Weekdays as a hi-fi level meter: each day a column of lights, lit to its share; point at one and it dances.
export function LevelMeter({ values, unit }: { values: number[]; unit: string }) {
  const SEG = 14;
  const max = Math.max(1, ...values);
  const best = values.indexOf(Math.max(...values));
  return (
    <div className="lm-meter" data-testid="listening-weekdays" role="img" aria-label={`${unit} by day of the week; most on ${WEEKDAYS[best]}s`}>
      {values.map((v, i) => {
        const lit = v ? Math.max(1, Math.round((v / max) * SEG)) : 0;
        return (
          <div key={i} className={`lm-meter-col ${i === best ? 'best' : ''}`} title={`${WEEKDAYS[i]}s: ${count(v)} ${word(v, unit.replace(/s$/, ''), unit)}`}>
            <span className="lm-meter-n">{count(v)}</span>
            <span className="lm-meter-lights">
              {Array.from({ length: SEG }, (_, s) => <i key={s} className={s < lit ? 'lit' : ''} style={{ animationDelay: `${i * 45 + s * 28}ms, ${(s * 37 + i * 53) % 400}ms`, '--lvl': s / (SEG - 1) } as CSSProperties} />)}
            </span>
            <span className="lm-meter-day">{WEEKDAYS[i].slice(0, 3)}</span>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- watching: posters

const STREAMING = new Set(['Netflix', 'Disney+', 'Hulu', 'Max', 'Prime Video', 'Apple TV', 'TV']);
function watchedSaid(c: ChannelCount): string {
  if (c.service && STREAMING.has(c.service)) {
    if ((c.titles ?? 1) > 1) return counted(c.titles!, 'episode');
    return c.count > 1 ? `watched ${count(c.count)} times` : 'watched once';
  }
  return counted(c.count, 'video');
}

function Poster({ c, i, onOpen }: { c: ChannelCount; i: number; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const art = artOf(c.name);
  const tilt = (e: ReactPointerEvent) => {
    const el = ref.current;
    if (!el || reducedMotion()) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty('--rx', `${(-py * 12).toFixed(2)}deg`);
    el.style.setProperty('--ry', `${(px * 14).toFixed(2)}deg`);
    el.style.setProperty('--gx', `${((px + 0.5) * 100).toFixed(1)}%`);
    el.style.setProperty('--gy', `${((py + 0.5) * 100).toFixed(1)}%`);
  };
  const rest = () => {
    const el = ref.current;
    if (!el) return;
    for (const p of ['--rx', '--ry']) el.style.setProperty(p, '0deg');
  };
  const ini = initials(c.name) || c.name.slice(0, 2);
  return (
    <button ref={ref} className="wm-poster" style={{ ...artStyle(c.name), animationDelay: `${Math.min(i, 16) * 40}ms` }} onPointerMove={tilt} onPointerLeave={rest} onClick={onOpen}
      title={`${c.name}: ${watchedSaid(c)}${c.service ? ` on ${c.service}` : ''}`} data-name={c.name}>
      <span className={`wm-poster-art p${art.pattern}`}>
        <span className="wm-poster-ini">{ini}</span>
        <span className="wm-poster-title">{c.name}</span>
        {c.service && <span className="wm-poster-svc">{c.service}</span>}
        <span className="wm-poster-glare" />
      </span>
      <span className="wm-poster-cap"><b className="truncate">{c.name}</b><span>{watchedSaid(c)}</span></span>
    </button>
  );
}

export function PosterWall({ channels, onRecord }: { channels: ChannelCount[]; onRecord: (r: number) => void }) {
  const [all, setAll] = useKept('all-posters', false);
  const shown = all ? channels : channels.slice(0, 12);
  return (
    <>
      <div className="wm-posters" data-testid="watching-posters">{shown.map((c, i) => <Poster key={c.name} c={c} i={i} onOpen={() => onRecord(c.rowid)} />)}</div>
      {!all && channels.length > shown.length && <div className="more-row"><Button onClick={() => setAll(true)} testAction="watching-all-posters">Show All {count(channels.length)}</Button></div>}
    </>
  );
}

// ---------------------------------------------------------------- up late: your longest evenings, across a night sky

// Hours after 5 am on the evening's date, from a time as the library has it ("2026-01-24T23:40:00-08:00"): the clock
// it says, not this Mac's zone.
function hoursInto(ts: string, evening: string): number {
  const h = Number(ts.slice(11, 13)) + Number(ts.slice(14, 16)) / 60;
  return (ts.slice(0, 10) > evening ? 24 : 0) + h - 5;
}
// The sky's color at an hour after 5 am: day, dusk, night, the small hours, dawn.
const SKY: [number, string][] = [[7, '#7fb2e6'], [12.5, '#6c7fd6'], [15, '#3a3f93'], [17, '#1e2363'], [19, '#0c1030'], [22, '#171443'], [24, '#4a2d63'], [25.5, '#c9776a']];
function skyAt(h: number): string {
  if (h <= SKY[0][0]) return SKY[0][1];
  for (let i = 1; i < SKY.length; i++) if (h <= SKY[i][0]) return SKY[i][1];
  return SKY[SKY.length - 1][1];
}

export function LongNights({ binges, onRecord }: { binges: Binge[]; onRecord: (r: number) => void }) {
  const [tip, setTip] = useState<Tip>(null);
  const box = useRef<HTMLDivElement>(null);
  const [sky0, size] = useSize<HTMLDivElement>();
  const rows = binges.filter((b) => b.videos?.length).map((b) => ({ b, xs: b.videos!.map((v) => hoursInto(v.ts, b.date)) }));
  if (!rows.length) return null;
  const all = rows.flatMap((r) => r.xs);
  let lo = Math.floor(Math.min(...all)), hi = Math.ceil(Math.max(...all) + 0.25);
  if (hi - lo < 6) { lo = Math.max(0, Math.min(lo, hi - 6)); hi = Math.max(hi, lo + 6); }
  const pct = (h: number) => ((h - lo) / (hi - lo)) * 100;
  // Videos at about the same time are one above the other, so each can be seen and pressed: the middle, then over it and
  // under it. More at once than that go beside them.
  const placed = (xs: number[]): { x: number; y: number }[] => {
    const px = (h: number) => (pct(h) / 100) * (size.w || 600), out: { x: number; y: number }[] = [];
    xs.forEach((h) => {
      let x = px(h);
      for (let tries = 0; tries < 60; tries++, x += 6) {
        const y = [0, -11.5, 11.5].find((dy) => out.every((o) => Math.abs(o.x - x) >= 11 || Math.abs(o.y - dy) >= 11));
        if (y !== undefined) return void out.push({ x, y });
      }
      out.push({ x, y: 0 });
    });
    return out;
  };
  const sky = `linear-gradient(90deg, ${Array.from({ length: 9 }, (_, k) => { const h = lo + ((hi - lo) * k) / 8; return `${skyAt(h)} ${(k / 8) * 100}%`; }).join(', ')})`;
  const step = hi - lo > 12 ? 3 : 2;
  const ticks = [];
  for (let h = Math.ceil(lo / step) * step; h <= hi; h += step) ticks.push(h);
  return (
    <div className="wm-nights" ref={box} onPointerLeave={() => setTip(null)} data-testid="watching-late">
      {rows.map(({ b, xs }, i) => {
        const day = new Date(`${b.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
        const at = placed(xs);
        return (
          <div key={b.date} className="wm-night" style={{ animationDelay: `${i * 70}ms` }}>
            <div className="wm-night-label"><b>{day}</b><span>{counted(b.count, 'video')}{b.channel ? ` · ${b.channel}` : ''}</span></div>
            <div className="wm-night-sky" ref={i === 0 ? sky0 : undefined} style={{ backgroundImage: sky, '--dark': `${Math.max(0, Math.min(100, pct(15)))}%` } as CSSProperties}>
              {lo <= 19 && hi >= 19 && <span className="wm-midnight" style={{ left: `${pct(19)}%` }} />}
              <span className="wm-night-span" style={{ left: `${pct(Math.min(...xs))}%`, width: `${pct(Math.max(...xs)) - pct(Math.min(...xs))}%`, animationDelay: `${200 + i * 70}ms` }} />
              {b.videos!.map((v, k) => (
                <button key={`${v.rowid}-${k}`} className="wm-star" style={{ left: at[k].x, top: `calc(50% + ${at[k].y}px)`, ...artStyle(v.channel ?? v.title), animationDelay: `${300 + i * 70 + k * 40}ms` }}
                  onPointerMove={(e) => setTip(tipAt(e, box.current, v.title, [[hourLabel(xs[k] + 5), v.channel ? `· ${v.channel}` : '']]))}
                  onFocus={(e) => { const r = e.currentTarget.getBoundingClientRect(); setTip(tipAt({ clientX: r.left + r.width / 2, clientY: r.top }, box.current, v.title, [[hourLabel(xs[k] + 5), '']])); }}
                  onClick={() => onRecord(v.rowid)} aria-label={`${v.title}, ${hourLabel(xs[k] + 5)}`} />
              ))}
            </div>
          </div>
        );
      })}
      <div className="wm-night">
        <div className="wm-night-label" />
        <div className="wm-night-axis">{ticks.map((h) => <span key={h} style={{ left: `${pct(h)}%` }}>{h === 19 ? 'midnight' : hourLabel(h + 5)}</span>)}</div>
      </div>
      <TipBox tip={tip} />
    </div>
  );
}

// ---------------------------------------------------------------- every evening, on a calendar

export function NightCalendar({ nights, years, onRecord }: { nights: Record<string, [number, number, string | null]>; years: string[]; onRecord: (r: number) => void }) {
  const [box, size] = useSize<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const counts = Object.values(nights).map((n) => n[0]).filter((n) => n > 0).sort((a, b) => a - b);
  const q = (f: number) => counts[Math.min(counts.length - 1, Math.floor(f * counts.length))] ?? 1;
  const cuts = [q(0.25), q(0.5), q(0.75)];
  const lvl = (n: number) => (n <= 0 ? 0 : n <= cuts[0] ? 1 : n <= cuts[1] ? 2 : n <= cuts[2] ? 3 : 4);
  const left = 30, top = 16;
  const cell = Math.max(8, Math.min(17, Math.floor((size.w - left) / 53)));
  const today = new Date();
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return (
    <div className="wm-cal" ref={box} onPointerLeave={() => setTip(null)} data-testid="watching-calendar">
      {size.w > 0 && years.map((y, yi) => {
        const start = new Date(Number(y), 0, 1);
        start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
        const days: { d: string; col: number; row: number; first: boolean; date: Date }[] = [];
        for (let t = new Date(start), i = 0; i < 378; t.setDate(t.getDate() + 1), i++) {
          if (t.getFullYear() > Number(y)) break;
          if (t.getFullYear() !== Number(y) || t > today) continue;
          days.push({ d: iso(t), col: Math.floor(i / 7), row: i % 7, first: t.getDate() === 1, date: new Date(t) });
        }
        const watched = days.reduce((a, x) => a + (nights[x.d] ? 1 : 0), 0);
        return (
          <div key={y} className="wm-cal-year">
            {years.length > 1 && <div className="wm-cal-head"><b>{y}</b><span>{counted(watched, 'evening')}</span></div>}
            <svg width={left + cell * 54} height={top + cell * 7} role="img" aria-label={`Evenings you watched in ${y}: ${watched}`}>
              {days.filter((x) => x.first).map((x) => <text key={x.d} x={left + x.col * cell} y={10} className="wm-cal-tick">{x.date.toLocaleDateString(undefined, { month: 'short' })}</text>)}
              {[0, 2, 4].map((r) => <text key={r} x={left - 6} y={top + r * cell + cell / 2 + 3.5} className="wm-cal-tick" textAnchor="end">{WEEKDAYS[r].slice(0, 3)}</text>)}
              {days.map((x) => {
                const n = nights[x.d];
                const l = lvl(n?.[0] ?? 0);
                const cx = left + x.col * cell + cell / 2, cy = top + x.row * cell + cell / 2;
                return (
                  <g key={x.d} className={`wm-cal-day l${l} ${n && n[0] >= 4 ? 'long' : ''}`} style={{ animationDelay: `${yi * 120 + x.col * 8}ms` }} data-day={x.d}
                    onPointerMove={(e) => setTip(tipAt(e, box.current, x.date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }),
                      n ? [[count(n[0]), word(n[0], 'video')], ...(n[2] ? [['Mostly', n[2]] as [string, string]] : [])] : [['Nothing', 'watched']]))}
                    onClick={n ? () => onRecord(n[1]) : undefined}>
                    <rect x={cx - cell / 2} y={cy - cell / 2} width={cell} height={cell} className="hit" />
                    <circle cx={cx} cy={cy} r={l ? (cell / 2 - 1) * (0.42 + l * 0.145) : 1.3} />
                  </g>
                );
              })}
            </svg>
          </div>
        );
      })}
      <div className="wm-cal-legend"><span>Fewer</span>{[1, 2, 3, 4].map((l) => <i key={l} className={`l${l}`} />)}<span>More</span><span className="wm-cal-long"><i />4 or more in an evening</span></div>
      <TipBox tip={tip} />
    </div>
  );
}

// ---------------------------------------------------------------- watched again, as stacks

export function Rewatches({ items, onRecord }: { items: Rewatched[]; onRecord: (r: number) => void }) {
  return (
    <div className="wm-stacks" data-testid="watching-stacks">
      {items.map((r, i) => {
        const under = Math.min(r.count, 5) - 1;
        return (
          <button key={r.title} className="wm-stack" style={{ ...artStyle(r.channel ?? r.title), animationDelay: `${i * 50}ms` }} onClick={() => onRecord(r.rowid)}
            title={`${r.title}${r.channel ? ` · ${r.channel}` : ''}: ${r.count} times`}>
            {Array.from({ length: under }, (_, j) => under - j).map((k) => <span key={k} className="wm-stack-under" style={{ '--k': k, '--s': k % 2 ? 1 : -1 } as CSSProperties} />)}
            <span className="wm-stack-top">
              <span className="wm-stack-count">{r.count}×</span>
              <b>{r.title}</b>
              <i>{[r.channel, r.service].filter(Boolean).join(' · ')}</i>
            </span>
          </button>
        );
      })}
    </div>
  );
}
