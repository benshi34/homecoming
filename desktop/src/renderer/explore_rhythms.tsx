// Your Rhythms and Moving and Sleep, drawn as what they are: your day as a clock under a sky, your week as a punch card,
// each kind of record side by side on one day, how your days shifted year by year, bedtimes as moons in a night sky;
// steps as Fitness rings (a ring for each month, for each day), your biggest days, your week, and sleep the way the
// Clock and Health apps draw it (a bedtime-to-waking dial, and every night as a band).

import { type CSSProperties, type MouseEvent as ME, type PointerEvent as PE, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { count } from '../shared/format.ts';
import { hourLabel, type Movement, type Rhythm, type Rhythms, type SleepNight, WEEKDAYS } from '../shared/explore.ts';
import {
  BigStats, binner, Building, type Ctx, counted, dayLabel, Eyebrow, GridTable, HeatLegend, hrs, iso, Num, Panel, rangeLabel, Segmented,
  type Tip, tipAt, TipBox, tone, unitOf, useArtifact, useIsExample, useKept, useWidth, word, YearPicker, yearsDesc, zoneName,
} from './explore.tsx';
import { Glyph } from './icons.tsx';
import { MovingShareSheet } from './share_moving.tsx';
import { Button, reducedMotion } from './ui.tsx';

// ---------------------------------------------------------------- shared

const TAU = Math.PI * 2;
// A point on a circle, `turn` in turns from the top, clockwise: a clock's.
const at = (cx: number, cy: number, r: number, turn: number): [number, number] => [cx + r * Math.sin(turn * TAU), cy - r * Math.cos(turn * TAU)];
const pct = (n: number) => `${Math.round(n * 100)}%`;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const argmax = (xs: number[]) => xs.reduce((best, v, i) => (v > xs[best] ? i : best), 0);
const still = () => reducedMotion() || document.visibilityState !== 'visible';
const p2 = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`;

// Numbers that glide to new values (a kind or a year picked) and grow from nothing on entry. At once with reduced
// motion, or when nothing is on screen to watch.
function useTween(target: number[], ms = 750): number[] {
  const [cur, setCur] = useState<number[]>(() => (still() ? target : target.map(() => 0)));
  const now = useRef(cur);
  const key = target.join(',');
  useEffect(() => {
    const from = now.current.length === target.length ? now.current : target.map(() => 0);
    const land = () => { now.current = target; setCur(target); };
    if (still()) return land();
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 3;
      now.current = target.map((x, i) => from[i] + (x - from[i]) * e);
      setCur(now.current);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    const guard = setTimeout(land, ms + 400); // a window that stops drawing still ends up right
    return () => { cancelAnimationFrame(raf); clearTimeout(guard); };
  }, [key]);
  return cur;
}

// Through the points, smoothly (Catmull-Rom as cubic curves), kept between lo and hi so a curve never dips below its
// baseline.
function smooth(pts: [number, number][], lo: number, hi: number): string {
  if (!pts.length) return '';
  const cl = (y: number) => Math.max(lo, Math.min(hi, y));
  let d = `M${p2(...pts[0])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i - 1] ?? pts[i], b = pts[i], c = pts[i + 1], e = pts[i + 2] ?? c;
    d += `C${p2(b[0] + (c[0] - a[0]) / 6, cl(b[1] + (c[1] - a[1]) / 6))} ${p2(c[0] - (e[0] - b[0]) / 6, cl(c[1] - (e[1] - b[1]) / 6))} ${p2(...c)}`;
  }
  return d;
}

// The sky over a day, midnight to midnight: night, dawn, day, dusk, night again. As a ring (midnight at the top) and
// as a strip (midnight at the left).
const SKY: [number, string][] = [[0, '#1d2150'], [4, '#262b66'], [5.5, '#e9806f'], [6.7, '#ffc46b'], [8.7, '#ffe39a'], [12, '#9fd4ff'], [17, '#ffd27a'],
  [18.5, '#f07f6a'], [19.7, '#6b3f8f'], [21.3, '#262b66'], [24, '#1d2150']];
const skyRing = `conic-gradient(${SKY.map(([h, c]) => `${c} ${h * 15}deg`).join(', ')})`;
const skyStrip = `linear-gradient(90deg, ${SKY.map(([h, c]) => `${c} ${((h / 24) * 100).toFixed(1)}%`).join(', ')})`;

// A crescent: the long way round a circle on the left, back by the short way round one beside it.
function Moon({ x, y, r = 6, className = '' }: { x: number; y: number; r?: number; className?: string }) {
  const a = (r * 0.5).toFixed(2), b = (r * 0.866).toFixed(2);
  return <path className={`moon ${className}`} transform={`translate(${x} ${y})`} d={`M${a},-${b}A${r},${r} 0 1 0 ${a},${b}A${r},${r} 0 0 1 ${a},-${b}Z`} />;
}
function Sun({ x, y, r = 4 }: { x: number; y: number; r?: number }) {
  return (
    <g className="sun" transform={`translate(${x} ${y})`}>
      <circle r={r} />
      {Array.from({ length: 8 }, (_, i) => { const [a, b] = [at(0, 0, r + 2, i / 8), at(0, 0, r + 3.6, i / 8)]; return <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />; })}
    </g>
  );
}

// ---------------------------------------------------------------- rings

// A Fitness ring: filled toward the goal, and past it lapping round again, the last lap's end lifted by a shadow (so 3.6
// goals' worth shows its lap 60% round). It draws itself in on entry.
export function ActivityRing({ frac, size = 44, width, label, className = '' }: { frac: number; size?: number; width?: number; label?: ReactNode; className?: string }) {
  const sw = width ?? Math.max(2.5, size * 0.17);
  const r = (size - sw) / 2, C = TAU * r;
  const first = Math.max(0, Math.min(1, frac)), lap = frac > 1 ? frac - Math.floor(frac) || 1 : 0;
  const arc = (f: number, cls: string) => f > 0.004 && (
    <circle className={cls} cx={size / 2} cy={size / 2} r={r} strokeWidth={sw} strokeDasharray={`${(C * f).toFixed(2)} ${C.toFixed(2)}`}
      transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ '--len': `${(C * f).toFixed(2)}px` } as CSSProperties} />
  );
  return (
    <span className={`act-ring ${frac >= 1 ? 'closed' : ''} ${className}`}>
      <svg viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle className="act-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={sw} />
        {arc(first, 'act-fill')}
        {arc(lap, 'act-fill act-lap')}
      </svg>
      {label !== undefined && <span className="act-label">{label}</span>}
    </span>
  );
}

// Seven rings, Monday to Sunday, each the day's steps on average; and, with sleep, how long the night that began that
// day lasted, as a moonlit bar under its ring.
function WeekRings({ steps, goal, sleep, inBed, testId }: { steps: number[]; goal: number; sleep?: number[] | null; inBed?: boolean; testId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip>(null);
  const best = argmax(steps);
  const maxSleep = Math.max(1, ...(sleep ?? []));
  const longest = sleep ? argmax(sleep) : -1;
  return (
    <div className="week-rings" ref={ref} onPointerLeave={() => setTip(null)} data-testid={testId}>
      {WEEKDAYS.map((d, i) => (
        <div key={d} className={`week-day ${i === best ? 'best' : ''} ${i >= 5 ? 'weekend' : ''}`} style={{ animationDelay: `${i * 45}ms` }} data-testid="week-day"
          onPointerMove={(e) => setTip(tipAt(e, ref, `${d}s`, [[count(steps[i]), 'steps on average'], ...(sleep ? [[hrs(sleep[i]), `${inBed ? 'in bed' : 'asleep'} that night`] as [string, string]] : [])]))}>
          <ActivityRing frac={goal ? steps[i] / goal : 0} size={48} />
          <b>{count(Math.round(steps[i]))}</b>
          {sleep && (
            <span className={`week-sleep ${i === longest ? 'most' : ''}`} title={`${hrs(sleep[i])} a night`}>
              <i style={{ height: `${Math.max(6, (sleep[i] / maxSleep) * 100)}%`, animationDelay: `${200 + i * 45}ms` }} />
            </span>
          )}
          {sleep && <small>{hrs(sleep[i])}</small>}
          <span className="week-name">{d.slice(0, 3)}</span>
        </div>
      ))}
      <TipBox tip={tip} />
    </div>
  );
}

// ---------------------------------------------------------------- your rhythms

const KIND_TONE: Record<string, string> = { messages: 'green', browsing: 'blue', searches: 'orange', watching: 'purple', coding: 'teal', photos: 'pink' };

// A day-by-hour grid's numbers: by hour, by weekday, the busiest of each, how much after midnight and on weekends.
function statsOf(grid: number[][]) {
  const byHour = Array.from({ length: 24 }, (_, h) => sum(grid.map((row) => row[h])));
  const byDay = grid.map(sum);
  const n = sum(byDay);
  return { byHour, byDay, n, peakHour: argmax(byHour), peakDay: argmax(byDay), night: n ? sum(byHour.slice(0, 5)) / n : 0, weekend: n ? (byDay[5] + byDay[6]) / n : 0 };
}

export function RhythmsPage() {
  const { data, error, k } = useArtifact<Rhythms>('rhythms');
  const [kind, setKind] = useKept('kind', 'messages');
  const [table, setTable] = useKept('table', false);
  const [picked, setYear] = useKept('year', 'all');
  const [playing, setPlaying] = useState(false);
  const kid = data && (kind in data.kinds ? kind : Object.keys(data.kinds)[0]);
  // Play: the years one after another, oldest first, each held a moment, so the clock and the week reshape.
  useEffect(() => {
    if (!playing || !data || !kid) return;
    const ys = Object.keys(data.kinds[kid].years).sort();
    let i = 0;
    setYear(ys[0]);
    const t = setInterval(() => {
      i++;
      if (i >= ys.length) { setPlaying(false); return; }
      setYear(ys[i]);
    }, 1300);
    return () => clearInterval(t);
  }, [playing, kid]);
  if (!data) return <Building k={k} what="rhythms" error={error} />;
  const kinds = Object.entries(data.kinds);
  if (!kinds.length || !kid) return <div className="empty"><h2>Not enough yet</h2>Rhythms come from your messages, browsing and photos.</div>;
  const r = data.kinds[kid];
  const years = yearsDesc(r.years);
  const year = picked !== 'all' && r.years[picked] ? picked : 'all';
  const grid = year === 'all' ? r.grid : r.grids?.[year] ?? r.grid;
  const st = statsOf(grid);
  const inY = year === 'all' ? '' : ` in ${year}`;
  const bed = Object.entries(r.bedtime);
  const unit = r.label.toLowerCase();
  const zone = data.timezone ? `, in ${zoneName(data.timezone)}` : ''; // by the clock where you were: more than one zone goes unsaid
  return (
    <div className="stagger" data-testid="explore-rhythms">
      <section className="explore-hero tinted rhythm-hero" style={tone('indigo')}>
        <Eyebrow glyph="clock">Your Rhythms</Eyebrow>
        <div className="rhythm-hero-body">
          <div className="rhythm-hero-words">
            <div className="hero-kind" data-testid="rhythm-kind">{r.label}</div>
            <div className="hero-sub">{count(st.n)} {inY ? `${inY.trim()}` : 'in all'}{zone}</div>
            <BigStats items={[
              { label: 'Busiest hour', value: hourLabel(st.peakHour) },
              { label: 'Busiest day', value: WEEKDAYS[st.peakDay] },
              { label: 'After midnight', value: Math.round(st.night * 100), format: (n) => `${Math.round(n)}%`, id: `rh-night-${kid}-${year}`, sub: '12 to 5 am' },
              { label: 'On weekends', value: Math.round(st.weekend * 100), format: (n) => `${Math.round(n)}%`, id: `rh-weekend-${kid}-${year}` },
            ]} />
          </div>
          <div className="rhythm-hero-clock">
            <DayClock hours={st.byHour} unit={unit} />
            {years.length > 1 && (
              <button className={`play-years ${playing ? 'on' : ''}`} onClick={() => setPlaying((p) => !p)} data-testid="rhythm-play" aria-pressed={playing}>
                {playing ? <span className="pause-mark" aria-hidden><i /><i /></span> : <Glyph name="play" size={11} strokeWidth={2.4} />}
                {playing ? `Playing ${year === 'all' ? '' : year}` : 'Play the Years'}
              </button>
            )}
          </div>
        </div>
      </section>
      <div className="explore-bar">
        <Segmented value={kid} onChange={(v) => { setPlaying(false); setKind(v); }} items={kinds.map(([id, x]) => ({ id, label: x.label, testId: `rhythm-${id}` }))} />
        {years.length > 1 && <YearPicker years={years} value={year} onChange={(y) => { setPlaying(false); setYear(y); }} all testId="rhythm-year" />}
      </div>
      <Panel title="Every hour of the week" note={`${count(st.n)} ${unit}${inY}${zone}: the bigger and darker the dot, the more`}
        right={<button className="link-btn" onClick={() => setTable((t) => !t)} data-testid="rhythm-table">{table ? 'Show as Chart' : 'Show as Table'}</button>}>
        {table ? <GridTable grid={grid} /> : <PunchCard grid={grid} unit={unit} />}
        {!table && <div className="viz-foot"><HeatLegend /><span className="punch-key">Sky: night, dawn, day, dusk</span></div>}
      </Panel>
      {kinds.length > 1 && (
        <Panel title="Your day, kind by kind" note={`Each kind's own busiest hours${inY}. Point to compare an hour; click one to see it.`} testId="rhythm-ridges">
          <KindRidges kinds={kinds} year={year} value={kid} onPick={(v) => { setPlaying(false); setKind(v); }} />
        </Panel>
      )}
      {years.length > 1 && (
        <Panel title="How your days have shifted" note={`${r.label} by hour, a row for each year; the dot is its busiest hour. Click a year to see it.`} testId="rhythm-shift">
          <YearShift r={r} year={year} unit={unit} onPick={(y) => { setPlaying(false); setYear(y); }} />
        </Panel>
      )}
      <div className="two-col">
        {bed.length > 1 && (
          <Panel title="When your day winds down" note="When you usually stop. Click a year to see it." className="night-panel" testId="rhythm-bedtime">
            <NightSky points={bed} year={year} onPick={(y) => { setPlaying(false); setYear(y); }} />
          </Panel>
        )}
        {data.steps && (
          <Panel title="Steps by weekday" note={`Your average day. A ring closes at ${count(data.steps.goal ?? 10000)}.`}>
            <WeekRings steps={data.steps.weekday} goal={data.steps.goal ?? 10000} testId="rhythm-steps" />
          </Panel>
        )}
      </div>
    </div>
  );
}

// Your day as a 24-hour clock, midnight at the top and noon at the bottom, ringed by the sky at each hour. A petal for
// each hour, as long as how much happened in it. Pointing at an hour says how much; otherwise the middle names the
// busiest.
function DayClock({ hours, unit, size = 236 }: { hours: number[]; unit: string; size?: number }) {
  const v = useTween(hours);
  const [hover, setHover] = useState<number | null>(null);
  const total = sum(hours);
  const max = Math.max(1e-9, ...v);
  const peak = argmax(hours);
  const c = size / 2, R = c - 21, r0 = c * 0.36;
  const h = hover ?? peak;
  const wedge = (i: number, len: number) => {
    const a0 = i / 24 + 0.004, a1 = (i + 1) / 24 - 0.004, ro = r0 + Math.max(1.5, len);
    const [x0, y0] = at(c, c, r0, a0), [x1, y1] = at(c, c, ro, a0), [x2, y2] = at(c, c, ro, a1), [x3, y3] = at(c, c, r0, a1);
    return `M${p2(x0, y0)}L${p2(x1, y1)}A${ro.toFixed(1)},${ro.toFixed(1)} 0 0 1 ${p2(x2, y2)}L${p2(x3, y3)}A${r0.toFixed(1)},${r0.toFixed(1)} 0 0 0 ${p2(x0, y0)}Z`;
  };
  const onMove = (e: PE<SVGSVGElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - b.left - c, dy = e.clientY - b.top - c;
    if (Math.hypot(dx, dy) < r0 * 0.7) return setHover(null);
    setHover(Math.floor((((Math.atan2(dx, -dy) / TAU) + 1) % 1) * 24) % 24);
  };
  return (
    <div className="day-clock" style={{ width: size, height: size }} data-testid="day-clock">
      <div className="day-clock-sky" style={{ background: skyRing }} />
      <svg width={size} height={size} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={`${unit} by hour of the day, busiest at ${hourLabel(peak)}`}>
        {[0, 6, 12, 18].map((q) => { const [x1, y1] = at(c, c, r0 - 3, q / 24), [x2, y2] = at(c, c, R + 1, q / 24); return <line key={q} x1={x1} y1={y1} x2={x2} y2={y2} className="clock-spoke" />; })}
        {v.map((n, i) => (
          <path key={i} d={wedge(i, (n / max) * (R - r0))} className={`petal ${i === h ? 'on' : ''}`} style={{ opacity: i === h ? 1 : 0.32 + 0.6 * (n / max) }} data-hour={i} />
        ))}
        <Moon x={c} y={10.5} r={5} />
        <Sun x={c} y={size - 10.5} r={3.2} />
        <text x={size - 10.5} y={c + 3} className="clock-tick" textAnchor="middle">6</text>
        <text x={10.5} y={c + 3} className="clock-tick" textAnchor="middle">6</text>
      </svg>
      <div className="day-clock-mid" aria-live="polite">
        <b>{hourLabel(h)}</b>
        <span>{hover === null ? 'busiest hour' : total ? `${pct(hours[h] / total)} · ${count(hours[h])}` : 'none'}</span>
      </div>
    </div>
  );
}

// The week as a punch card: a dot for each hour of each day, bigger and darker the more happened, under a strip of the
// sky; each day's share at the end of its row and each hour's under its column. Pointing at a dot lights its row and
// column and says how much.
function PunchCard({ grid, unit }: { grid: number[][]; unit: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const [hot, setHot] = useState<[number, number] | null>(null);
  const st = statsOf(grid);
  const left = 36, right = 66, top = 26, foot = 30;
  const cell = Math.max(11, Math.min(36, Math.floor((width - left - right) / 24)));
  const plotW = cell * 24, H = top + cell * 7 + foot;
  const max = Math.max(1, ...grid.flat());
  const bin = binner(grid.flat());
  const dayMax = Math.max(1, ...st.byDay), hourMax = Math.max(1, ...st.byHour);
  return (
    <div ref={ref} className="viz punch" onPointerLeave={() => { setTip(null); setHot(null); }} data-testid="punch-card">
      {width > 0 && (
        <svg width={left + plotW + right} height={H} role="img" aria-label={`${unit} by day and hour`}>
          <foreignObject x={left} y={2} width={plotW} height={7}><div className="punch-sky" style={{ background: skyStrip }} /></foreignObject>
          {[0, 6, 12, 18].map((h) => <text key={h} x={left + h * cell + 1} y={21} className={`tick ${hot?.[1] === h ? 'hot' : ''}`}>{hourLabel(h)}</text>)}
          {hot && <rect x={left + hot[1] * cell} y={top} width={cell} height={cell * 7} rx={cell / 2} className="punch-band" />}
          {hot && <rect x={left} y={top + hot[0] * cell} width={plotW} height={cell} rx={cell / 2} className="punch-band" />}
          {grid.map((row, w) => (
            <g key={w}>
              <text x={left - 8} y={top + w * cell + cell / 2 + 3.5} className={`tick ${hot?.[0] === w ? 'hot' : ''}`} textAnchor="end">{WEEKDAYS[w].slice(0, 3)}</text>
              {row.map((v, h) => (
                <circle key={h} cx={left + h * cell + cell / 2} cy={top + w * cell + cell / 2} r={v ? Math.max(1.6, Math.sqrt(v / max) * (cell / 2 - 1.5)) : 1.3}
                  className={`punch-dot heat-${bin(v)} pop`} style={{ animationDelay: `${(w + h) * 12}ms` }} data-v={v}
                  onPointerMove={(e) => { setHot([w, h]); setTip(tipAt(e, ref, `${WEEKDAYS[w]}s, ${hourLabel(h)} to ${hourLabel(h + 1)}`, [[count(v), unitOf(v, unit)], ...(st.n ? [[pct(v / st.n), 'of the week'] as [string, string]] : [])])); }} />
              ))}
              <rect x={left + plotW + 10} y={top + w * cell + cell / 2 - 3} width={Math.max(2, (st.byDay[w] / dayMax) * (right - 38))} height={6} rx={3}
                className={`punch-total grow-x ${w === st.peakDay ? 'peak' : ''}`} style={{ animationDelay: `${300 + w * 40}ms` }} />
              <text x={left + plotW + right} y={top + w * cell + cell / 2 + 3.5} className="tick" textAnchor="end">{st.n ? pct(st.byDay[w] / st.n) : ''}</text>
            </g>
          ))}
          {st.byHour.map((n, h) => (
            <rect key={h} x={left + h * cell + cell * 0.2} y={top + cell * 7 + 6 + (1 - n / hourMax) * (foot - 10)} width={cell * 0.6} height={Math.max(1, (n / hourMax) * (foot - 10))} rx={Math.min(2, cell * 0.3)}
              className={`punch-total grow ${h === st.peakHour ? 'peak' : ''}`} style={{ animationDelay: `${300 + h * 15}ms` }}
              onPointerMove={(e) => { setHot(null); setTip(tipAt(e, ref, `${hourLabel(h)} to ${hourLabel(h + 1)}, every day`, [[count(n), unitOf(n, unit)]])); }} />
          ))}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}

// Every kind of record on one day, a row each, each scaled to its own busiest hour so their shapes compare. Moving
// across scrubs an hour through all of them at once; clicking a row shows that kind.
function KindRidges({ kinds, year, value, onPick }: { kinds: [string, Rhythm][]; year: string; value: string; onPick: (k: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hour, setHour] = useState<number | null>(null);
  const left = 150, right = 70, rowH = 42, top = 22;
  const plotW = Math.max(0, width - left - right), cw = plotW / 24;
  const H = top + kinds.length * rowH + 2;
  const rows = kinds.map(([id, r]) => ({ id, r, hours: year === 'all' ? statsOf(r.grid).byHour : r.years[year] ?? null }));
  const onMove = (e: PE<SVGSVGElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left - left;
    setHour(x < 0 || x > plotW ? null : Math.min(23, Math.max(0, Math.floor(x / cw))));
  };
  return (
    <div ref={ref} className="viz ridges" onPointerLeave={() => setHour(null)}>
      {width > 0 && (
        <svg width={width} height={H} onPointerMove={onMove} role="img" aria-label="Your day, hour by hour">
          {[[0, 6], [21, 24]].map(([a, b]) => <rect key={a} x={left + a * cw} y={top - 4} width={(b - a) * cw} height={H - top + 4} className="ridge-night" rx={a ? 0 : 8} />)}
          {[0, 6, 12, 18].map((h) => <text key={h} x={left + h * cw + 1} y={12} className="tick">{hourLabel(h)}</text>)}
          {rows.map(({ id, r, hours }, i) => {
            const y0 = top + i * rowH, base = y0 + rowH - 7, hgt = rowH - 12;
            const n = hours ? sum(hours) : 0, mx = hours ? Math.max(1, ...hours) : 1;
            const pts: [number, number][] = hours ? [[left, base - (hours[0] / mx) * hgt], ...hours.map((v, h) => [left + (h + 0.5) * cw, base - (v / mx) * hgt] as [number, number]), [left + plotW, base - (hours[23] / mx) * hgt]] : [];
            const line = smooth(pts, y0 + 2, base);
            const pk = hours ? argmax(hours) : 0;
            const on = id === value;
            return (
              <g key={id} className={`ridge ${on ? 'on' : ''}`} style={tone(KIND_TONE[id] ?? 'blue')} onClick={() => onPick(id)} data-testid={`ridge-${id}`}>
                <rect x={0} y={y0} width={width} height={rowH} rx={10} className="ridge-bg" />
                <text x={12} y={y0 + 18} className="ridge-name">{r.label}</text>
                <text x={12} y={y0 + 32} className="tick">{hours ? count(n) : `none in ${year}`}</text>
                {hours && (
                  <g className="ridge-shape" style={{ animationDelay: `${i * 70}ms` }}>
                    <path d={`${line}L${p2(left + plotW, base)}L${p2(left, base)}Z`} className="ridge-area" />
                    <path d={line} className="ridge-line" />
                    {hour === null && <circle cx={left + (pk + 0.5) * cw} cy={base - hgt} r={3} className="ridge-peak" />}
                    {hour !== null && <circle cx={left + (hour + 0.5) * cw} cy={base - (hours[hour] / mx) * hgt} r={3.5} className="ridge-peak" />}
                  </g>
                )}
                <line x1={left} x2={left + plotW} y1={base} y2={base} className="ridge-base" />
                <text x={width - 10} y={y0 + 25} className="ridge-val" textAnchor="end">
                  {!hours ? '' : hour === null ? hourLabel(pk) : n ? pct(hours[hour] / n) : ''}
                </text>
              </g>
            );
          })}
          {hour !== null && (
            <g className="ridge-scrub" pointerEvents="none">
              <line x1={left + (hour + 0.5) * cw} x2={left + (hour + 0.5) * cw} y1={top - 4} y2={H} />
              <rect x={left + (hour + 0.5) * cw - 26} y={0} width={52} height={16} rx={8} />
              <text x={left + (hour + 0.5) * cw} y={11.5} textAnchor="middle">{hourLabel(hour)}</text>
            </g>
          )}
          <text x={width - 10} y={12} className="tick" textAnchor="end">{hour === null ? 'busiest' : 'of each'}</text>
        </svg>
      )}
    </div>
  );
}

// Years as rows (oldest at the top) by hour, each row its own year's shares, so a busy year doesn't drown a quiet one;
// a dot on each year's busiest hour, joined, so the drift shows. Clicking a row picks that year.
function YearShift({ r, year, unit, onPick }: { r: Rhythm; year: string; unit: string; onPick: (y: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const ys = Object.keys(r.years).sort();
  const left = 112, right = 8, top = 18;
  const cell = Math.max(10, Math.min(32, Math.floor((width - left - right) / 24)));
  const rowH = Math.min(24, Math.max(14, cell * 0.8));
  const shares = ys.map((y) => { const n = sum(r.years[y]); return r.years[y].map((v) => (n ? v / n : 0)); });
  const bin = binner(shares.flat());
  const peaks = shares.map((s) => argmax(s));
  const H = top + ys.length * rowH + 4;
  return (
    <div ref={ref} className="viz shift" onPointerLeave={() => setTip(null)}>
      {width > 0 && (
        <svg width={left + cell * 24 + right} height={H} role="img" aria-label={`${unit} by hour, year by year`}>
          {[0, 6, 12, 18].map((h) => <text key={h} x={left + h * cell + 1} y={11} className="tick">{hourLabel(h)}</text>)}
          {ys.map((y, i) => {
            const n = sum(r.years[y]);
            return (
              <g key={y} className={`shift-row ${y === year ? 'on' : ''}`} onClick={() => onPick(y === year ? 'all' : y)} data-testid="shift-row">
                <rect x={0} y={top + i * rowH} width={left + cell * 24 + right} height={rowH} rx={rowH / 2} className="shift-bg" />
                <text x={8} y={top + i * rowH + rowH / 2 + 4} className="shift-year">{y}</text>
                <text x={left - 8} y={top + i * rowH + rowH / 2 + 3.5} className="tick" textAnchor="end">{count(n)}</text>
                {shares[i].map((s, h) => (
                  <rect key={h} x={left + h * cell + 1} y={top + i * rowH + 2} width={cell - 2} height={rowH - 4} rx={Math.min(5, (rowH - 4) / 2)}
                    className={`heat heat-${bin(s)} pop`} style={{ animationDelay: `${(i * 2 + h) * 10}ms` }}
                    onPointerMove={(e) => setTip(tipAt(e, ref, `${y}, ${hourLabel(h)} to ${hourLabel(h + 1)}`, [[count(r.years[y][h]), unitOf(r.years[y][h], unit)], [pct(s), `of ${y}'s`]]))} />
                ))}
              </g>
            );
          })}
          <polyline points={peaks.map((h, i) => p2(left + (h + 0.5) * cell, top + i * rowH + rowH / 2)).join(' ')} className="shift-line draw" pathLength={1} />
          {peaks.map((h, i) => <circle key={i} cx={left + (h + 0.5) * cell} cy={top + i * rowH + rowH / 2} r={3.6} className="shift-peak pop" style={{ animationDelay: `${500 + i * 60}ms` }} />)}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}

// When the day ended, year by year, as moons in a night sky: lower is later. Clicking a moon picks its year.
function NightSky({ points, year, onPick }: { points: [string, number][]; year: string; onPick: (y: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const height = 176, left = 52, right = 18, top = 18, bottom = 24;
  const vals = points.map(([, v]) => v);
  const lo = Math.floor(Math.min(...vals)) - 1, hi = Math.ceil(Math.max(...vals)) + 1;
  const plotW = Math.max(0, width - left - right), plotH = height - top - bottom;
  const x = (i: number) => left + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v: number) => top + ((v - lo) / (hi - lo)) * plotH;
  const ticks = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((h, _, a) => a.length <= 6 || (h - lo) % 2 === 0);
  const stars = useMemo(() => Array.from({ length: 46 }, (_, i) => ({ x: ((i * 61) % 97) / 97, y: ((i * 37 + 11) % 89) / 89, r: 0.5 + ((i * 7) % 5) / 5, d: (i * 173) % 3000 })), []);
  return (
    <div ref={ref} className="viz night-sky" style={{ height }} onPointerLeave={() => setTip(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="When your day winds down, by year">
          {stars.map((s, i) => <circle key={i} cx={s.x * width} cy={s.y * (height - bottom - 4)} r={s.r} className="star" style={{ animationDelay: `${s.d}ms` }} />)}
          {ticks.map((h) => <g key={h}><line x1={left} x2={width - right} y1={y(h)} y2={y(h)} className="sky-grid" /><text x={left - 8} y={y(h) + 3.5} className="sky-tick" textAnchor="end">{hourLabel(h)}</text></g>)}
          <polyline points={points.map(([, v], i) => p2(x(i), y(v))).join(' ')} className="sky-line draw" pathLength={1} />
          {points.map(([yy, v], i) => (
            <g key={yy} className={`sky-moon ${yy === year ? 'on' : ''}`} onClick={() => onPick(yy === year ? 'all' : yy)} data-testid="sky-moon"
              onPointerMove={(e) => setTip(tipAt(e, ref, yy, [[hourLabel(v), 'usually the last one']]))}>
              <circle cx={x(i)} cy={y(v)} r={16} fill="transparent" />
              <circle cx={x(i)} cy={y(v)} r={yy === year ? 12 : 9} className="moon-glow" />
              <g className="pop" style={{ animationDelay: `${250 + i * 80}ms` }}><Moon x={x(i)} y={y(v)} r={yy === year ? 7 : 5.5} /></g>
              {(points.length <= 10 || i % 2 === points.length % 2 || yy === year) && <text x={x(i)} y={height - 5} className="sky-tick" textAnchor="middle">{yy}</text>}
            </g>
          ))}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}

// ---------------------------------------------------------------- moving and sleep

export const EARTH_KM = 40075;
export function earthWords(km: number) {
  if (km >= EARTH_KM * 0.95) return `${(km / EARTH_KM).toFixed(1).replace(/\.0$/, '')} times around the Earth`;
  return `${Math.max(1, Math.round((km / EARTH_KM) * 100))}% of the way around the Earth`;
}
export const MONTH_LETTERS = Array.from({ length: 12 }, (_, i) => new Date(2001, i, 15).toLocaleDateString(undefined, { month: 'narrow' }));
const monthShort = (m: number) => new Date(2001, m, 15).toLocaleDateString(undefined, { month: 'short' });
const dayLong = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const hm = (min: number) => { const m = Math.round(min); return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

export function MovementPage({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<Movement>('movement');
  const [picked, setYear] = useKept('year', 'all');
  const [sharing, setSharing] = useState(false);
  const example = useIsExample();
  if (!data) return <Building k={k} what="movement" error={error} />;
  const years = yearsDesc(data.years);
  const year = picked === 'all' || data.years[picked] ? picked : 'all';
  const v = year === 'all' ? null : data.years[year];
  const s = data.sleep && data.sleep.nights >= 14 ? data.sleep : null;
  const sv = s && v ? s.years[year] : null;
  const more = !v && data.trips && data.trips.home_avg ? Math.round((data.trips.avg / data.trips.home_avg - 1) * 100) : null;
  const best = v ? v.best : data.best;
  const streak = v ? v.streak : data.streak;
  const inY = v ? ` in ${year}` : '';
  const goal = data.goal || 10000;
  const nights = s?.each ? (v ? s.each.filter((n) => nightYear(n) === year) : s.each) : [];
  // The usual night: the year's own, or across every night.
  const usual = sv ? { bed: sv.bedtime, wake: sv.wake, min: sv.avg_min, inBed: sv.in_bed } : s && s.each?.length
    ? { bed: median(s.each.map((n) => n[1])), wake: median(s.each.map((n) => n[2])), min: s.avg_min, inBed: s.in_bed } : null;
  const longest = sv?.longest ?? (v ? null : s?.longest);
  return (
    <div className="stagger" data-testid="explore-movement">
      <section className="explore-hero tinted" style={tone('red')}>
        <Eyebrow glyph="heart">Moving and Sleep</Eyebrow>
        <div className="hero-split">
          <div>
            <div className="hero-num"><b><Num value={data.avg} id="mv-avg" /></b> <span>steps a day</span></div>
            <div className="hero-sub">{data.km ? `${count(data.km)} km over ` : 'Over '}{counted(data.days, 'day')}{data.first ? `, since ${new Date(`${data.first}T12:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` : ''}</div>
            {!!data.km && <div className="earth-chip" data-testid="movement-earth"><Glyph name="globe" size={12} strokeWidth={2} /> {earthWords(data.km)}</div>}
          </div>
          <div className="mv-hero-ring">
            <ActivityRing frac={(v ? v.avg : data.avg) / goal} size={104} label={<><b>{pct((v ? v.avg : data.avg) / goal)}</b><small>of {count(goal)}</small></>} className="big" />
            <div className="hero-aside"><b><Num value={data.steps} id="mv-steps" /></b><span>steps in all</span>{v && <span className="mv-hero-year">{count(v.avg)} a day in {year}</span>}</div>
          </div>
        </div>
      </section>
      <div className="explore-bar">
        <YearPicker years={years} value={year} onChange={setYear} all testId="movement-year" />
        {!example && data.days > 0 && <Button testAction="share-movement" title="A picture of how much you walked, to send to friends" onClick={() => setSharing(true)}><Glyph name="share" size={13} />Share…</Button>}
      </div>
      {sharing && <MovingShareSheet data={data} year={year} onClose={() => setSharing(false)} />}
      <BigStats items={[
        v && { label: `Steps a day in ${year}`, value: v.avg, id: `mv-avg-${year}` },
        best && { label: v ? `Biggest day in ${year}` : 'Your biggest day', value: best.steps, id: `mv-best-${year}`, sub: dayLabel(best.date), onClick: () => ctx.onRecord(best.rowid) },
        { label: `Days over ${count(goal)}`, value: v ? v.goal_days ?? 0 : data.goal_days, id: `mv-goal-${year}`, sub: v ? `in ${year}` : 'every ring closed' },
        streak && streak.days > 1 && { label: `Longest streak${inY}`, value: streak.days, id: `mv-streak-${year}`, sub: `days over ${count(goal)}, ${rangeLabel(streak.start!, streak.end!)}` },
        more !== null && { label: 'On trips', value: more > 0 ? `+${more}%` : `${more}%`, sub: `${count(data.trips!.avg)} steps a day, away from home` },
      ]} />
      {v ? (
        <Panel title={`Every day of ${year}`} note={`A ring for each day, closed at ${count(goal)} steps. Click a day to open it.`} testId="movement-days-calendar">
          <DayRings year={year} daily={data.daily ?? {}} goal={goal} onDay={ctx.onRecord} />
        </Panel>
      ) : (
        <Panel title="Every month" note={`A ring for each month: a day's steps on average, closed at ${count(goal)}. Click a year to see its days.`}>
          <MonthRings data={data} goal={goal} sleep={s} onYear={setYear} />
        </Panel>
      )}
      <Panel title={`Your biggest days${inY}`} note={`A ring closes at ${count(goal)} steps and laps round again past it. Click one to open it.`} testId="movement-days">
        <BigDays days={v ? v.top_days ?? [] : data.top_days} goal={goal} onOpen={ctx.onRecord} />
      </Panel>
      <div className="two-col">
        <Panel title="Your week" note={`A day's steps on average${s && (!v || sv) ? ', and the night that began that day' : ''}${inY}`}>
          <WeekRings steps={v ? v.weekday ?? [] : data.weekday} goal={goal} sleep={s && (!v || sv) ? (sv?.weekday ?? s.weekday) : null} inBed={usual?.inBed} testId="movement-week" />
        </Panel>
        {!v && data.trips && data.trips.days > 0 && (
          <Panel title="At home and away" note="Steps a day" testId="movement-away">
            <HomeAway trips={data.trips} goal={goal} />
          </Panel>
        )}
      </div>
      {s && usual && (!v || sv) ? (
        <>
          <Panel title={`Your usual night${inY}`} note="Bedtime to waking" testId="movement-night">
            <div className="usual-night">
              <SleepDial bed={usual.bed} wake={usual.wake} minutes={usual.min} inBed={usual.inBed} />
              <div className="usual-facts">
                <Fact glyph="moon" label={usual.inBed ? 'A night in bed' : 'A night\'s sleep'} value={hm(usual.min)} />
                <Fact glyph="bed" label="Bedtime" value={hourLabel(usual.bed)} sub="the usual one" />
                <Fact glyph="sun" label="Up at" value={hourLabel(usual.wake)} sub="the usual time" />
                {longest && <Fact glyph="star" label={`Longest night${inY}`} value={hrs(longest.minutes)} sub={dayLabel(longest.date)} onClick={() => ctx.onRecord(longest.rowid)} testId="movement-longest" />}
                {!v && s.shortest && <Fact glyph="dash" label="Shortest night" value={hrs(s.shortest.minutes)} sub={dayLabel(s.shortest.date)} onClick={() => ctx.onRecord(s.shortest.rowid)} />}
              </div>
            </div>
          </Panel>
          {nights.length > 0 && (
            <Panel title={`Every night${inY}`} note={nights.length > 400 ? 'Each month: its usual bedtime to its usual waking. Click a month to see its year.' : 'Each night from bedtime to waking, in order. Click one to open it.'} testId="movement-nights">
              <SleepBands nights={nights} usual={usual} byMonth={nights.length > 400} onNight={ctx.onRecord} onYear={setYear} />
            </Panel>
          )}
        </>
      ) : s ? (
        <div className="note-row"><Glyph name="clock" size={12} /> No nights of sleep in {year}.</div>
      ) : (
        <div className="note-row"><Glyph name="lock" size={12} /> Sleep shows here with a sleep tracker: an Apple Watch, or Sleep in the iPhone's Health app.</div>
      )}
    </div>
  );
}

// The year a night counts toward: the year of the evening it began.
const nightYear = (n: SleepNight) => n[0].slice(0, 4);

// Every month as a ring, a row of twelve for each year (newest first), with the year's own numbers at the end. A ring
// or a year opens that year.
function MonthRings({ data, goal, sleep, onYear }: { data: Movement; goal: number; sleep: Movement['sleep']; onYear: (y: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip>(null);
  const years = yearsDesc(data.years);
  const now = iso(new Date()).slice(0, 7);
  return (
    <div className="month-rings" ref={ref} onPointerLeave={() => setTip(null)} data-testid="movement-years">
      <div className="mr-row mr-head" aria-hidden><span /><div className="mr-months">{MONTH_LETTERS.map((l, i) => <span key={i}>{l}</span>)}</div><span /></div>
      {years.map((y, yi) => {
        const yv = data.years[y];
        const sl = sleep?.years[y];
        return (
          <div className="mr-row" key={y} data-testid="movement-year-row">
            <button className="mr-year" onClick={() => onYear(y)} title={`See ${y}`}><b>{y}</b><span>{count(yv.avg)} a day</span></button>
            <div className="mr-months">
              {MONTH_LETTERS.map((_, mi) => {
                const m = `${y}-${String(mi + 1).padStart(2, '0')}`, val = data.months[m];
                if (m > now) return <span key={mi} className="mr-cell" />;
                return val ? (
                  <button key={mi} className="mr-cell" onClick={() => onYear(y)} style={{ animationDelay: `${yi * 50 + mi * 18}ms` }}
                    onPointerMove={(e) => setTip(tipAt(e, ref, `${monthShort(mi)} ${y}`, [[count(val), 'steps a day'], [pct(val / goal), `of ${count(goal)}`]]))}>
                    <ActivityRing frac={val / goal} size={30} />
                  </button>
                ) : <span key={mi} className="mr-cell none"><i /></span>;
              })}
            </div>
            <div className="mr-stats">
              {(yv.km || yv.flights > 0) && <span>{[yv.km && `${count(yv.km)} km`, yv.flights > 0 && `${counted(yv.flights, 'flight')} climbed`].filter(Boolean).join(' · ')}</span>}
              <span>Biggest {count(yv.best.steps)}, {new Date(`${yv.best.date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}{sl ? ` · ${hrs(sl.avg_min)} a night` : ''}</span>
            </div>
          </div>
        );
      })}
      <TipBox tip={tip} />
    </div>
  );
}

// A year as month calendars of day rings, the way Fitness shows its history. A day opens its record.
function DayRings({ year, daily, goal, onDay }: { year: string; daily: NonNullable<Movement['daily']>; goal: number; onDay: (rowid: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip>(null);
  const today = iso(new Date());
  const months = Array.from({ length: 12 }, (_, m) => m).filter((m) => `${year}-${String(m + 1).padStart(2, '0')}-01` <= today);
  return (
    <div className="day-rings" ref={ref} onPointerLeave={() => setTip(null)} data-testid="day-rings">
      {months.map((m) => {
        const first = new Date(Number(year), m, 1), n = new Date(Number(year), m + 1, 0).getDate();
        const lead = (first.getDay() + 6) % 7;
        const ds = Array.from({ length: n }, (_, i) => `${year}-${String(m + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`);
        const closed = ds.filter((d) => (daily[d]?.[0] ?? 0) >= goal).length;
        return (
          <div key={m} className="dr-month" style={{ animationDelay: `${m * 40}ms` }}>
            <div className="dr-head"><b>{monthShort(m)}</b>{closed > 0 && <span>{closed} closed</span>}</div>
            <div className="dr-grid">
              {WEEKDAYS.map((w) => <span key={w} className="dr-wd">{w[0]}</span>)}
              {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
              {ds.map((d, i) => {
                const x = daily[d];
                if (d > today) return <span key={d} />;
                return x ? (
                  <button key={d} className="dr-day" onClick={() => onDay(x[2])} data-testid="day-ring" data-day={d}
                    onPointerMove={(e) => setTip(tipAt(e, ref, dayLong(d), [[count(x[0]), 'steps'], ...(x[1] ? [[`${x[1]}`, 'km'] as [string, string]] : [])]))}>
                    <ActivityRing frac={x[0] / goal} size={24} />
                  </button>
                ) : <span key={d} className="dr-day none" title={`${dayLabel(d)}: no steps`}>{i + 1}</span>;
              })}
            </div>
          </div>
        );
      })}
      <TipBox tip={tip} />
    </div>
  );
}

// Your biggest days as cards, each with a ring that laps for every goal's worth of steps.
function BigDays({ days, goal, onOpen }: { days: Movement['top_days']; goal: number; onOpen: (rowid: number) => void }) {
  if (!days.length) return <div className="tile-note">No days with steps.</div>;
  return (
    <div className="big-days">
      {days.map((d, i) => (
        <button key={d.date} className={`big-day ${i === 0 ? 'first' : ''}`} onClick={() => onOpen(d.rowid)} style={{ animationDelay: `${i * 40}ms` }} data-testid="big-day"
          title={`${count(d.steps)} steps on ${dayLabel(d.date)}`}>
          <span className="bd-rank">{i + 1}</span>
          <ActivityRing frac={d.steps / goal} size={58} label={<small>{(d.steps / goal).toFixed(1)}×</small>} />
          <span className="bd-steps"><b>{count(d.steps)}</b> steps</span>
          <span className="bd-sub">{dayLabel(d.date)}{d.km ? ` · ${d.km} km` : ''}</span>
          {(d.place || d.trip) && (
            <span className="bd-where">{d.trip && <Glyph name="airplane" size={10} strokeWidth={2} />}<span className="truncate">{d.place ?? 'On a trip'}</span></span>
          )}
        </button>
      ))}
    </div>
  );
}

// Steps at home and away, as two capsules on one scale with the goal marked.
function HomeAway({ trips, goal }: { trips: NonNullable<Movement['trips']>; goal: number }) {
  const max = Math.max(goal, trips.avg, trips.home_avg) * 1.05;
  const rows: [string, string, number, string][] = [['house', 'At home', trips.home_avg, 'at-home'], ['airplane', 'Away on trips', trips.avg, 'away']];
  const diff = trips.home_avg ? Math.round((trips.avg / trips.home_avg - 1) * 100) : 0;
  return (
    <div className="steps-home-away">
      {rows.map(([g, label, n, cls], i) => (
        <div key={cls} className={`ha-row ${cls}`}>
          <span className="ha-icon"><Glyph name={g} size={14} strokeWidth={2} /></span>
          <div className="ha-main">
            <div className="ha-label"><span>{label}</span><b>{count(n)}</b></div>
            <div className="ha-track"><i style={{ width: `${(n / max) * 100}%`, animationDelay: `${150 + i * 120}ms` }} /><em style={{ left: `${(goal / max) * 100}%` }} title={`${count(goal)} steps`} /></div>
          </div>
        </div>
      ))}
      <div className="ha-foot">{diff === 0 ? 'The same away as at home' : `${Math.abs(diff)}% ${diff > 0 ? 'more' : 'fewer'} steps a day away from home`} · the line is {count(goal)}</div>
    </div>
  );
}

function Fact({ glyph, label, value, sub, onClick, testId }: { glyph: string; label: string; value: string; sub?: string; onClick?: () => void; testId?: string }) {
  const body = (
    <>
      <span className={`fact-icon ${glyph}`}><FactGlyph name={glyph} /></span>
      <span className="fact-main"><span className="fact-label">{label}</span><b>{value}</b>{sub && <span className="fact-sub">{sub}</span>}</span>
      {onClick && <Glyph name="chevronRight" size={12} className="fact-chev" />}
    </>
  );
  return onClick ? <button className="fact clickable" onClick={onClick} data-testid={testId}>{body}</button> : <div className="fact" data-testid={testId}>{body}</div>;
}
function FactGlyph({ name }: { name: string }) {
  return (
    <svg viewBox="-8 -8 16 16" width={14} height={14} aria-hidden>
      {name === 'moon' && <Moon x={0} y={0} r={5.5} />}
      {name === 'sun' && <Sun x={0} y={0} r={2.8} />}
      {name === 'bed' && <path className="fact-stroke" d="M-6,4V-4M-6,1H6V4M-3,-2H4A2,2 0 0 1 6,0V1" />}
      {name === 'star' && <path className="fact-fill" d="M0,-6L1.8,-1.9L6,-1.6L2.8,1.2L3.7,5.4L0,3.2L-3.7,5.4L-2.8,1.2L-6,-1.6L-1.8,-1.9Z" />}
      {name === 'dash' && <path className="fact-stroke" d="M-5,0H5" />}
    </svg>
  );
}

// The usual night on a 24-hour dial, midnight at the top, like the iPhone's sleep schedule: a moon where it begins, a
// sun where it ends, the arc between them drawing itself in.
function SleepDial({ bed, wake, minutes, inBed, size = 212 }: { bed: number; wake: number; minutes: number; inBed?: boolean; size?: number }) {
  const c = size / 2, sw = 24, r = c - sw / 2 - 4;
  const b = (((bed % 24) + 24) % 24) / 24;
  let w = wake / 24;
  if (w <= b) w += 1;
  const [x0, y0] = at(c, c, r, b), [x1, y1] = at(c, c, r, w);
  const len = (w - b) * TAU * r;
  return (
    <div className="sleep-dial" style={{ width: size, height: size }} data-testid="sleep-dial">
      <svg width={size} height={size} role="img" aria-label={`Bedtime ${hourLabel(bed)}, up at ${hourLabel(wake)}`}>
        <defs>
          <linearGradient id="sleep-arc" x1={x0} y1={y0} x2={x1} y2={y1} gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--indigo)" /><stop offset="1" stopColor="var(--teal)" />
          </linearGradient>
        </defs>
        <circle cx={c} cy={c} r={r} className="dial-track" strokeWidth={sw} />
        {Array.from({ length: 48 }, (_, i) => {
          if (i % 12 === 0) return null; // the hours with names have them instead
          const [ax, ay] = at(c, c, r - sw / 2 - 4, i / 48), [bx, by] = at(c, c, r - sw / 2 - (i % 2 ? 6 : 9), i / 48);
          return <line key={i} x1={ax} y1={ay} x2={bx} y2={by} className="dial-tick" />;
        })}
        {[[0, '12 am'], [6, '6 am'], [12, '12 pm'], [18, '6 pm']].map(([h, l]) => {
          const [tx, ty] = at(c, c, r - sw / 2 - 13, (h as number) / 24);
          return <text key={h} x={tx} y={ty + 3.5} className="dial-label" textAnchor="middle">{l}</text>;
        })}
        <path d={`M${p2(x0, y0)}A${r},${r} 0 ${w - b > 0.5 ? 1 : 0} 1 ${p2(x1, y1)}`} className="dial-arc" stroke="url(#sleep-arc)" strokeWidth={sw - 4}
          style={{ '--len': `${len.toFixed(1)}px`, strokeDasharray: `${len.toFixed(1)} ${(TAU * r).toFixed(1)}` } as CSSProperties} />
        <g className="dial-handle pop"><circle cx={x0} cy={y0} r={sw / 2 - 3} /><Moon x={x0} y={y0} r={5} /></g>
        <g className="dial-handle pop" style={{ animationDelay: '600ms' }}><circle cx={x1} cy={y1} r={sw / 2 - 3} /><Sun x={x1} y={y1} r={2.6} /></g>
      </svg>
      <div className="dial-mid"><b>{hm(minutes)}</b><span>{inBed ? 'in bed' : 'asleep'}, a night</span></div>
    </div>
  );
}

// Every night as a band from bedtime to waking, the way Health draws sleep: evening at the top, morning at the bottom,
// the usual bedtime and waking as dashed lines. With very many nights, each month is a band instead (its usual
// bedtime to its usual waking). Pointing at one says when; clicking a night opens it, a month opens its year.
function SleepBands({ nights, usual, byMonth, onNight, onYear }: { nights: SleepNight[]; usual: { bed: number; wake: number }; byMonth: boolean;
  onNight: (rowid: number) => void; onYear: (y: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const [hot, setHot] = useState<number | null>(null);
  // Waking on the same axis as bedtime: hours after the evening's midnight, so 7 am is 31.
  const wakeAxis = (bed: number, wake: number) => { let x = wake + 24; while (x - bed > 20) x -= 24; while (x <= bed) x += 24; return x; };
  type Band = { key: string; label: string; bed: number; wake: number; minutes: number; inBed: boolean; rowid?: number; year: string; tick: string; n?: number };
  const bands: Band[] = useMemo(() => {
    if (!byMonth) return nights.map((n) => ({ key: `${n[0]}-${n[4]}`, label: `${n[2] > n[1] ? '' : 'Night of '}${dayLabel(n[0])}`, bed: n[1], wake: wakeAxis(n[1], n[2]), minutes: n[3], inBed: !!n[5], rowid: n[4], year: nightYear(n), tick: n[0].slice(0, 7) }));
    const by = new Map<string, SleepNight[]>();
    for (const n of nights) by.set(n[0].slice(0, 7), [...(by.get(n[0].slice(0, 7)) ?? []), n]);
    return [...by.entries()].sort().map(([m, ns]) => {
      const bed = median(ns.map((n) => n[1]));
      const slept = ns.filter((n) => !n[5]), said = slept.length ? slept : ns;
      return { key: m, label: new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), bed, wake: median(ns.map((n) => wakeAxis(n[1], n[2]))),
        minutes: sum(said.map((n) => n[3])) / said.length, inBed: !slept.length, year: m.slice(0, 4), tick: m, n: said.length };
    });
  }, [nights, byMonth]);
  const height = 220, left = 56, right = 10, top = 14, bottom = 26;
  const lo = Math.floor(Math.min(...bands.map((b) => b.bed))) - 1, hi = Math.min(44, Math.ceil(Math.max(...bands.map((b) => b.wake))) + 1);
  const plotW = Math.max(0, width - left - right), plotH = height - top - bottom;
  const slot = bands.length ? plotW / bands.length : 0, bw = Math.max(1, Math.min(14, slot - (slot > 3 ? Math.min(3, slot * 0.3) : 0)));
  const y = (h: number) => top + ((Math.max(lo, Math.min(hi, h)) - lo) / (hi - lo)) * plotH;
  const step = hi - lo > 12 ? 3 : 2;
  const ticks = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((h) => h % step === 0);
  // Where the year (across years) or the month (in one year) changes, labeled.
  const one = new Set(bands.map((b) => b.year)).size === 1;
  const marks = bands.map((b, i) => ({ i, t: one ? b.tick : b.year })).filter((m, i, a) => i === 0 || a[i - 1].t !== m.t);
  const shown = marks.filter((m, j) => j === 0 || (m.i - marks[j - 1].i) * slot > (one ? 30 : 34));
  const ub = usual.bed, uw = wakeAxis(usual.bed, usual.wake);
  // Other bands under a pointer that hasn't moved (a year opened from its months): what it said was about the old ones.
  useEffect(() => { setHot(null); setTip(null); }, [bands]);
  const under = (e: ME<SVGSVGElement>) => {
    const xx = e.clientX - e.currentTarget.getBoundingClientRect().left - left;
    return xx < 0 ? undefined : bands[Math.floor(xx / slot)];
  };
  const pick = (e: PE<SVGSVGElement>) => {
    const b = under(e);
    if (!b) { setHot(null); setTip(null); return; }
    setHot(bands.indexOf(b));
    setTip(tipAt(e, ref, b.label, [[`${hourLabel(b.bed)} to ${hourLabel(b.wake)}`, byMonth ? 'usually' : ''], [hrs(b.minutes), `${b.inBed ? 'in bed' : 'asleep'}${byMonth ? `, over ${counted(b.n ?? 0, 'night')}` : ''}`]]));
  };
  const open = (e: ME<SVGSVGElement>) => { const b = under(e); if (!b) return; if (b.rowid) onNight(b.rowid); else onYear(b.year); };
  return (
    <div ref={ref} className="viz sleep-bands" style={{ height }} onPointerLeave={() => { setTip(null); setHot(null); }} data-testid="sleep-bands">
      {width > 0 && (
        <svg width={width} height={height} onPointerMove={pick} onClick={open} role="img" aria-label="Every night, bedtime to waking">
          <defs>
            <linearGradient id="sleep-band" x1="0" y1={top} x2="0" y2={top + plotH} gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="var(--indigo)" /><stop offset="1" stopColor="var(--teal)" />
            </linearGradient>
          </defs>
          {ticks.map((h) => <g key={h}><line x1={left} x2={width - right} y1={y(h)} y2={y(h)} className="grid" /><text x={left - 8} y={y(h) + 3.5} className="tick" textAnchor="end">{hourLabel(h)}</text></g>)}
          {bands.map((b, i) => {
            const x = left + i * slot + (slot - bw) / 2, y0 = y(b.bed), y1 = y(b.wake);
            return (
              <rect key={b.key} x={x} y={y0} width={bw} height={Math.max(2, y1 - y0)} rx={Math.min(bw / 2, 5)} className={`band grow-mid ${hot === i ? 'hot' : ''}`}
                style={{ animationDelay: `${Math.round((i / bands.length) * 500)}ms` }} data-testid="sleep-band" />
            );
          })}
          <line x1={left} x2={width - right} y1={y(ub)} y2={y(ub)} className="usual-line" />
          <line x1={left} x2={width - right} y1={y(uw)} y2={y(uw)} className="usual-line" />
          <g className="usual-tag"><rect x={width - right - 74} y={y(ub) - 17} width={74} height={15} rx={7.5} /><Moon x={width - right - 64} y={y(ub) - 9.5} r={4} /><text x={width - right - 55} y={y(ub) - 6} >{hourLabel(ub)}</text></g>
          <g className="usual-tag"><rect x={width - right - 74} y={y(uw) + 2} width={74} height={15} rx={7.5} /><Sun x={width - right - 64} y={y(uw) + 9.5} r={2.4} /><text x={width - right - 55} y={y(uw) + 13} >{hourLabel(uw)}</text></g>
          {shown.map((m) => (
            <text key={m.i} x={left + m.i * slot + 1} y={height - 6} className="tick">
              {one ? new Date(`${m.t}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short' }) : m.t}
            </text>
          ))}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}
