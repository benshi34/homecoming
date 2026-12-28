// Moving and Sleep as a picture to share: your steps (never your sleep), as three things made of the page's rings.
//   Rings (4:5): a year's twelve months, a big ring each, closed at the goal, under the year's steps a day; every year,
//     twelve smaller ones each.
//   Biggest Day (9:16): one enormous ring for the day you walked most, lapping past the goal, its steps inside.
//   Distance (square): how far you walked, as the lit part of a ring around the Earth.
// The choices last while the app is open: the style, the year, and which of the biggest days.

import { useId, useMemo, useState } from 'react';
import type { Movement } from '../shared/explore.ts';
import { count } from '../shared/format.ts';
import { shareFileName } from '../shared/share.ts';
import { dayTitle, globeLand, type Moved, movedIn, type TopDay } from '../shared/share_moving.ts';
import { dayLabel, iso, useWorld, YearPicker, yearsDesc } from './explore.tsx';
import { EARTH_KM, earthWords, MONTH_LETTERS } from './explore_rhythms.tsx';
import { MadeWith, type PictureSize, ShareSheet, StylePicker } from './share.tsx';
import { GroupRow } from './ui.tsx';

export type MovingStyle = 'rings' | 'day' | 'distance';
export const MOVING_STYLES: Record<MovingStyle, { label: string; size: PictureSize }> = {
  rings: { label: 'Rings', size: { w: 432, h: 540, scale: 2.5 } },
  day: { label: 'Biggest Day', size: { w: 400, h: 1920 / 2.7, scale: 2.7 } },
  distance: { label: 'Distance', size: { w: 540, h: 540, scale: 2 } },
};
// The styles a year's steps can make: Distance needs one measured.
export const stylesFor = (m: Moved): MovingStyle[] => ['rings', ...(m.days.length ? ['day' as const] : []), ...(m.km ? ['distance' as const] : [])];

// What was chosen last, for the next time the sheet opens: the style, and the year picked in it while the page was on
// `page` (another year picked on the page since is the one shown), and the day.
let last: { style: MovingStyle; page: string; year: string; day: string } = { style: 'rings', page: '', year: '', day: '' };

export function MovingShareSheet({ data, year: page, onClose }: { data: Movement; year: string; onClose: () => void }) {
  const years = yearsDesc(data.years);
  const [picked, setPicked] = useState(last.style);
  const [year, setYear] = useState(last.page === page && (last.year === 'all' || data.years[last.year]) ? last.year : page);
  const [day, setDay] = useState(last.day);
  last = { style: picked, page, year, day };
  const moved = useMemo(() => movedIn(data, year, iso(new Date()).slice(0, 7)), [data, year]);
  const ids = stylesFor(moved);
  const style = ids.includes(picked) ? picked : ids[0];
  const rank = Math.max(0, moved.days.findIndex((d) => d.date === day));
  const name = style === 'day' ? shareFileName(`${dayTitle(rank, null)} ${moved.days[rank].date}`, []) : shareFileName(style === 'rings' ? 'My Steps' : 'How Far I Walked', moved.years);
  return (
    <ShareSheet title="Share Your Steps" intro="How much you walked, as a picture to send to friends. It's made on this Mac and goes only where you send it."
      size={MOVING_STYLES[style].size} name={name} onClose={onClose}
      picture={<MovingPicture style={style} moved={moved} rank={rank} testId="share-picture" />}
      controls={(
        <>
          <StylePicker value={style} onChange={setPicked} options={ids.map((id) => ({ value: id, ...MOVING_STYLES[id], sample: <MovingPicture style={id} moved={moved} rank={rank} /> }))} />
          {years.length > 1 && <GroupRow title="Year" trailing={<YearPicker years={years} value={year} onChange={setYear} all testId="share-year" />} />}
          {style === 'day' && moved.days.length > 1 && (
            <GroupRow title="Day" trailing={(
              <select className="select" value={moved.days[rank].date} onChange={(e) => setDay(e.target.value)} aria-label="Day" data-testid="share-day">
                {moved.days.map((d) => <option key={d.date} value={d.date}>{dayLabel(d.date)}: {count(d.steps)}</option>)}
              </select>
            )} />
          )}
        </>
      )} />
  );
}

export function MovingPicture({ style, moved, rank, testId }: { style: MovingStyle; moved: Moved; rank: number; testId?: string }) {
  const { size } = MOVING_STYLES[style];
  return (
    <div className={`pic mvp mvp-${style}`} style={{ width: size.w, height: size.h }} data-testid={testId} data-style={style}>
      {style === 'rings' ? <Rings moved={moved} /> : style === 'day' ? <BiggestDay day={moved.days[rank]} title={dayTitle(rank, moved.years.length > 1 ? null : moved.title)} goal={moved.goal} />
        : <Distance km={moved.km!} title={moved.title} />}
      <MadeWith />
    </div>
  );
}

// ---------------------------------------------------------------- Rings

// How the rings are laid out, by how many years there are: years beside each other, months across each, a ring's size and
// the space around it. Seven years and more are a line of rings each, the latest fourteen.
const layout = (n: number) => (n === 1 ? { years: 1, across: 4, size: 88, gap: 10 } : n === 2 ? { years: 1, across: 6, size: 54, gap: 11 } : n === 3 ? { years: 1, across: 6, size: 37, gap: 6 }
  : n === 4 ? { years: 2, across: 4, size: 37, gap: 9 } : n <= 6 ? { years: 3, across: 4, size: 26, gap: 5 } : { years: 1, across: 12, size: Math.min(24, 310 / n - 3), gap: 4 });

function Rings({ moved }: { moved: Moved }) {
  const rows = moved.rows.slice(-14), n = rows.length;
  const { years, across, size, gap } = layout(n);
  const lines = across === 12;
  const avg = count(moved.avg);
  const months = { gridTemplateColumns: `repeat(${across}, ${size}px)`, gap: lines ? '0' : `${gap}px`, fontSize: Math.max(9, size * 0.3) };
  return (
    <>
      <header className="mvp-head">
        <b style={{ fontSize: avg.length > 6 ? 78 : avg.length > 5 ? 95 : 114 }}>{avg}</b>
        <span>steps a day{n > 1 ? <>,<br />{moved.title}</> : <><br />in {moved.title}</>}</span>
      </header>
      <div className={`mvp-years ${lines ? 'lines' : ''}`} style={{ gridTemplateColumns: years > 1 ? `repeat(${years}, max-content)` : '1fr' }}>
        {lines && <div className="mvp-year"><b /><div className="mvp-months letters" style={months}>{MONTH_LETTERS.map((l, i) => <span key={i}>{l}</span>)}</div></div>}
        {rows.map((r) => (
          <div key={r.year} className="mvp-year" data-testid="mvp-year">
            {n > 1 && <b>{r.year}</b>}
            <div className="mvp-months" style={months}>
              {r.months.map((v, i) => (
                <span key={i} className={typeof v === 'number' ? '' : 'none'} style={{ width: size, height: size }}>
                  <LapRing frac={typeof v === 'number' ? v / moved.goal : 0} size={size} width={size * 0.17} />
                  {!lines && <b>{MONTH_LETTERS[i]}</b>}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="mvp-foot">Each month’s ring closes at {count(moved.goal)} steps a day</p>
    </>
  );
}

// ---------------------------------------------------------------- Biggest Day

const TAU = Math.PI * 2;
// The page's ActivityRing, drawn finer for a picture: the last time around, deepening back to where the lap under it
// shows, and its end lifted over that lap by its shadow. `frac` in laps.
function LapRing({ frac, size, width: sw }: { frac: number; size: number; width: number }) {
  const id = useId();
  const c = size / 2, r = (size - sw) / 2;
  const at = (turn: number): [number, number] => [c + r * Math.sin(turn * TAU), c - r * Math.cos(turn * TAU)];
  const arc = (a: number, b: number) => {
    const [x0, y0] = at(a), [x1, y1] = at(b);
    return `M${x0.toFixed(2)},${y0.toFixed(2)}A${r},${r} 0 ${b - a > 0.5 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
  };
  const from = Math.max(0, frac - 1), span = Math.max(0.0001, frac - from);
  const steps = Math.max(2, Math.ceil(span * Math.min(150, size * 0.6)));
  const first = Math.max(0, 1 - frac * 5); // a short arc is hardly shaded, so its two ends don't look like two dots
  const color = (k: number) => `color-mix(in oklab, var(--lap-near) ${((first + (1 - first) * k) * 100).toFixed(1)}%, var(--lap-far))`;
  const parts = Array.from({ length: steps }, (_, i) => ({ a: from + (span * i) / steps, b: from + (span * (i + 1)) / steps, k: (i + 0.5) / steps }));
  const [ex, ey] = at(frac), [sx, sy] = at(from), [hx, hy] = at(frac + sw * 0.16 / (TAU * r));
  return (
    <svg className="mvp-lap" viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden>
      <defs>
        <clipPath id={`${id}c`}><path clipRule="evenodd" d={`M${c},0A${c},${c} 0 1 1 ${c - 0.01},0ZM${c},${sw}A${c - sw},${c - sw} 0 1 1 ${c - 0.01},${sw}Z`} /></clipPath>
        <filter id={`${id}s`} x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation={sw * 0.15} /></filter>
      </defs>
      <circle className="act-track" cx={c} cy={c} r={r} strokeWidth={sw} />
      {frac > 0.004 && <>
      {frac < 1 && <circle cx={sx} cy={sy} r={sw / 2} style={{ fill: color(0) }} />}
      {parts.map((p) => <path key={p.a} d={arc(p.a, Math.min(frac, p.b + 0.002))} fill="none" strokeWidth={sw} style={{ stroke: color(p.k) }} />)}
      {frac >= 0.97 && <g clipPath={`url(#${id}c)`}><circle cx={hx} cy={hy} r={sw / 2} fill="#000" fillOpacity={0.5} filter={`url(#${id}s)`} /></g>}
      {frac >= 0.97 && <path d={arc(frac - 0.04, frac)} fill="none" strokeWidth={sw} style={{ stroke: color(1) }} />}
      <circle cx={ex} cy={ey} r={sw / 2} style={{ fill: color(1) }} />
      </>}
    </svg>
  );
}

function BiggestDay({ day, title, goal }: { day: TopDay; title: string; goal: number }) {
  const d = new Date(`${day.date}T12:00:00`);
  const steps = count(day.steps);
  return (
    <>
      <div className="mvp-day-title" style={{ fontSize: title.length > 24 ? 23 : 26 }}>{title}</div>
      <div className="mvp-day-ring">
        <LapRing frac={day.steps / goal} size={352} width={50} />
        <span><b style={{ fontSize: steps.length > 6 ? 58 : 70 }}>{steps}</b>steps</span>
      </div>
      <div className="mvp-day-when">
        <b>{d.toLocaleDateString(undefined, { weekday: 'long' })}</b>
        <span>{d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}</span>
        {!!day.km && <span>{day.km.toLocaleString('en-US')} km</span>}
      </div>
      <p className="mvp-foot">Once around is {count(goal)} steps</p>
    </>
  );
}

// ---------------------------------------------------------------- Distance

// The globe's radius, and the ring around it: its width across and its band's.
const GL = { r: 137, ring: 342, band: 23 };

function Distance({ km, title }: { km: number; title: string }) {
  const world = useWorld();
  const land = useMemo(() => (world ? globeLand(world.rings, -38, 24, GL.r) : ''), [world]);
  return (
    <>
      <div className="mvp-earth" style={{ width: GL.ring, height: GL.ring }}>
        <svg viewBox={`${-GL.ring / 2} ${-GL.ring / 2} ${GL.ring} ${GL.ring}`} aria-hidden>
          <circle r={GL.r} className="sea" />
          <path d={land} className="land" />
        </svg>
        <LapRing frac={Math.max(0.005, km / EARTH_KM)} size={GL.ring} width={GL.band} />
      </div>
      <div className="mvp-far">
        <b>{count(km)}<small>km</small></b>
        <span>{km < EARTH_KM / 100 ? 'Less than 1% of the way around the Earth' : earthWords(km)},<br />on foot in {title}</span>
      </div>
    </>
  );
}
