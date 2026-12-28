// Journeys as a picture to share, of the year the page shows or of all of them. Three pictures:
//   Night Map (square): the page's night map, turned and cropped to the routes, over how far they were together.
//   Boarding Pass (4:5): one journey as the page's pass, its route on the night map at the top and its stub at the foot;
//     which one is chosen, the longest first.
//   Departures (9:16): the page's board as an airport's, every letter on its flap, in the order you went.
// Places are cities at the most exact, and a pass says only what's known of the journey. The choices last while the app
// is open.

import { useId, useMemo, useState } from 'react';
import type { JourneyPlace, Leg, World } from '../shared/explore.ts';
import { count } from '../shared/format.ts';
import { shareFileName } from '../shared/share.ts';
import { boardLines, boardName, howFar, legKey, legPlace, longestFirst, routesOf } from '../shared/share_journeys.ts';
import { mapPins, pinNames } from '../shared/share_places.ts';
import { counted, dayLabel, flagOf, greatCircle, tone, wrap } from './explore.tsx';
import { type Box, fit, graticule, landPath, proj } from './explore_places.tsx';
import { typeStyle, widthOf } from './fit_type.ts';
import { Glyph } from './icons.tsx';
import { MadeWith, type PictureSize, ShareSheet, StylePicker } from './share.tsx';
import { GroupRow } from './ui.tsx';

type JourneyStyle = 'night' | 'pass' | 'board';
const STYLES: Record<JourneyStyle, { label: string; size: PictureSize }> = {
  night: { label: 'Night Map', size: { w: 540, h: 540, scale: 2 } },
  pass: { label: 'Boarding Pass', size: { w: 432, h: 540, scale: 2.5 } },
  board: { label: 'Departures', size: { w: 400, h: 1920 / 2.7, scale: 2.7 } },
};
let last: { style: JourneyStyle; leg: string } = { style: 'night', leg: '' };

export function JourneysShareSheet({ legs, y, world, onClose }: { legs: Leg[]; y: string; world: World | null; onClose: () => void }) {
  const [style, setStyle] = useState(last.style);
  const [leg, setLeg] = useState(last.leg);
  last = { style, leg };
  const far = useMemo(() => longestFirst(legs), [legs]);
  const l = far.find((x) => legKey(x) === leg) ?? far[0];
  const years = useMemo(() => (y === 'all' ? [...new Set(legs.map((x) => x.arrived.slice(0, 4)))].sort() : [y]), [legs, y]);
  const span = years.length > 1 ? `${years[0]}–${years[years.length - 1]}` : years[0];
  const draw = (s: JourneyStyle, testId?: string) => (s === 'night' ? <NightMap legs={legs} span={span} world={world} testId={testId} />
    : s === 'pass' ? <BoardingPass l={l} world={world} testId={testId} />
      : <Departures legs={legs} span={span} testId={testId} />);
  const styles = (Object.keys(STYLES) as JourneyStyle[]).filter((s) => s !== 'board' || legs.length > 2); // one or two leave a board bare
  const now = styles.includes(style) ? style : 'night';
  const name = now === 'pass' ? shareFileName(`${legPlace(l.from)} to ${legPlace(l.to)}`, [l.arrived.slice(0, 4)]) : shareFileName(now === 'night' ? 'My Journeys' : 'My Departures', years);
  return (
    <ShareSheet title="Share Your Journeys" intro={`${y === 'all' ? 'Every journey' : `Your journeys in ${y}`}, as a picture to send to friends. It’s made on this Mac and goes only where you send it.`}
      size={STYLES[now].size} name={name} onClose={onClose} picture={draw(now, 'share-picture')}
      controls={(
        <>
          <StylePicker value={now} onChange={setStyle} options={styles.map((id) => ({ value: id, label: STYLES[id].label, size: STYLES[id].size, sample: draw(id) }))} />
          {now === 'pass' && far.length > 1 && (
            <GroupRow title="Journey" chevron={false} trailing={(
              <select className="select js-pick" value={legKey(l)} onChange={(e) => setLeg(e.target.value)} aria-label="Journey" data-testid="share-journey">
                {far.map((x) => <option key={legKey(x)} value={legKey(x)}>{`${legPlace(x.from)} to ${legPlace(x.to)}, ${new Date(`${x.arrived}T12:00:00`).toLocaleDateString(undefined, y === 'all' ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' })}`}</option>)}
              </select>
            )} />
          )}
        </>
      )} />
  );
}

// ---------------------------------------------------------------- the map's parts, for the night map and the pass

// The routes' way round the globe: turned so the fewest cross the map's edge, and then so they're the narrowest.
function turned(lines: [number, number][][]): (lon: number) => number {
  let best = 0, least = Infinity;
  for (let c = -180; c < 180; c += 15) {
    let cross = 0, x0 = Infinity, x1 = -Infinity;
    for (const pts of lines) {
      let was: number | null = null, over = false;
      for (const p of pts) {
        const x = wrap(p[1] - c);
        if (was !== null && Math.abs(x - was) > 180) over = true;
        was = x;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
      }
      if (over) cross += 1;
    }
    const cost = cross * 1000 + (x1 - x0);
    if (cost < least - 0.01) [best, least] = [c, cost];
  }
  return (lon) => best + wrap(lon - best);
}

// These lines on a map `w` by `h`, all of them inside `inner`, with land out to its edges.
function nightView(lines: [number, number][][], w: number, h: number, inner: { x0: number; y0: number; x1: number; y1: number }, least: number) {
  const un = turned(lines);
  const iw = inner.x1 - inner.x0, ih = inner.y1 - inner.y0;
  const b = fit(lines.flat().map((p) => ({ lat: p[0], lon: un(p[1]) })), iw, ih, least, 0);
  const deg = Math.min((b.x1 - b.x0) / iw, 360 / w);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, px = (inner.x0 + inner.x1) / 2, py = (inner.y0 + inner.y1) / 2;
  const box: Box = { x0: cx - px * deg, x1: cx + (w - px) * deg, y0: cy - (h - py) * deg, y1: cy + py * deg };
  const P = proj(box, w, h);
  const at = (p: { lat: number; lon: number }) => ({ x: P.x(un(p.lon)), y: P.y(p.lat) });
  const path = (pts: [number, number][]) => {
    let d = '', was: number | null = null;
    for (const p of pts) {
      const lon = un(p[1]), q = at({ lat: p[0], lon: p[1] });
      d += `${was === null || Math.abs(lon - was) > 180 ? 'M' : 'L'}${q.x.toFixed(1)},${q.y.toFixed(1)}`;
      was = lon;
    }
    return d;
  };
  return { box, at, path, whole: (b.x1 - b.x0) / iw <= 360 / w }; // whole: all of it fits, without the world twice over
}

// ---------------------------------------------------------------- the night map

const NIGHT = { w: 540, h: 540, x0: 46, x1: 494, y0: 54, y1: 352 }; // the picture, and the part of it the routes are in

function NightMap({ legs, span, world, testId }: { legs: Leg[]; span: string; world: World | null; testId?: string }) {
  const id = useId();
  const { km, laps } = howFar(legs);
  const d = useMemo(() => {
    const { routes, lights } = routesOf(legs);
    const lines = routes.map((r) => greatCircle(r.from, r.to, 48));
    const v = nightView(lines, NIGHT.w, NIGHT.h, NIGHT, 9);
    // On the ground first, so what you flew is over it, and dimmer, unless it's all there is.
    const none = !routes.some((r) => r.flew);
    const arcs = routes.map((r, i) => ({ d: v.path(lines[i]), flew: r.flew || none })).sort((a, b) => Number(a.flew) - Number(b.flew));
    const pins = mapPins(lights.map((l) => ({ ...v.at(l), n: l.n, name: l.name })), 5).map((p) => ({ ...p, r: 1.8 + p.r * 0.24 }));
    // Points close together along the arcs, for the names to keep off.
    const along = routes.flatMap((r) => greatCircle(r.from, r.to, 160).map(([lat, lon]) => v.at({ lat, lon })));
    return { box: v.box, arcs, pins, along };
  }, [legs]);
  const land = useMemo(() => landPath(world, d.box, NIGHT.w, NIGHT.h), [world, d]);
  const names = pinNames(d.pins, { x0: 14, y0: 24, x1: NIGHT.w - 14, y1: 380 }, (s) => widthOf(s, 11.5, 600), 8, 11.5, d.along);
  const one = legs.length === 1 ? legs[0] : null;
  const between = one && `${legPlace(one.from)} to ${legPlace(one.to)}, ${span}`;
  const thin = Math.min(1, (40 / d.arcs.length) ** 0.35); // a hundred routes in finer lines than ten
  const big = count(km), px = Math.min(92, (92 * 400) / widthOf(big, 92, 800, 100, -0.04));
  return (
    <div className="pic js-night" style={{ width: NIGHT.w, height: NIGHT.h, ...tone('yellow') }} data-testid={testId} data-style="night">
      <svg width={NIGHT.w} height={NIGHT.h} aria-hidden>
        <defs>
          <linearGradient id={`${id}g`} x1="0" x2="0" y1="0" y2="1"><stop offset="0.64" stopColor="#fff" /><stop offset="0.79" stopColor="#fff" stopOpacity="0" /></linearGradient>
          <mask id={`${id}m`}><rect width={NIGHT.w} height={NIGHT.h} fill={`url(#${id}g)`} /></mask>
        </defs>
        <g mask={`url(#${id}m)`}>
          <path d={land} className="js-land" />
          {d.box.x1 - d.box.x0 < 60 && <path d={graticule(d.box, NIGHT.w, NIGHT.h)} className="js-grid" />}
        </g>
        {d.arcs.map((a, i) => <path key={i} d={a.d} className={`js-glow ${a.flew ? 'flew' : ''}`} style={{ strokeWidth: 7 * thin }} />)}
        {d.arcs.map((a, i) => <path key={i} d={a.d} className={`js-arc ${a.flew ? 'flew' : ''}`} style={{ strokeWidth: (a.flew ? 1.9 : 1.3) * thin }} />)}
        {d.pins.map((p, i) => <circle key={`h${i}`} cx={p.x} cy={p.y} r={p.r * 2.4} className="js-halo" />)}
        {d.pins.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={p.r} className="js-light" />)}
        {names.map((l) => <text key={l.name} x={l.x} y={l.y} textAnchor={l.anchor} className="js-name">{l.name}</text>)}
      </svg>
      <div className="js-far">
        <div className="js-km" style={{ fontSize: px }}>{big}<small>km</small></div>
        <div className="js-line">
          <span>{laps ? <><b>{laps === 1 ? 'Once' : laps.toFixed(1)}</b>{laps === 1 ? '' : ' times'} around the Earth, {span}</> : between && widthOf(between, 16) < 310 ? between : `${counted(legs.length, 'journey')}, ${span}`}</span>
        </div>
      </div>
      <MadeWith />
    </div>
  );
}

// ---------------------------------------------------------------- the boarding pass

const PASS = { w: 432, h: 540, card: 376, map: 170, pad: 24 };

function BoardingPass({ l, world, testId }: { l: Leg; world: World | null; testId?: string }) {
  const id = useId();
  const d = useMemo(() => {
    const line = greatCircle(l.from, l.to, 48);
    const inner = { x0: 52, x1: PASS.card - 52, y0: 58, y1: PASS.map - 26 };
    const turn = (dx: number, dy: number) => (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    const v = nightView([line], PASS.card, PASS.map, inner, 4.5);
    if (v.whole) {
      const at = (i: number) => v.at({ lat: line[i][0], lon: line[i][1] });
      const mid = Math.floor(line.length / 2), a = at(Math.max(0, mid - 1)), b = at(Math.min(line.length - 1, mid + 1));
      return { box: v.box, path: v.path(line), from: v.at(l.from), to: v.at(l.to), plane: { ...at(mid), turn: turn(b.x - a.x, b.y - a.y) } };
    }
    // Halfway round the world, over a pole: too tall for the band, so an arc between the two ends instead, as on the page.
    const e = nightView([[line[0], line[line.length - 1]]], PASS.card, PASS.map, { ...inner, y0: 30, y1: PASS.map - 16 }, 4.5);
    const f = e.at(l.from), g = e.at(l.to), dx = g.x - f.x, dy = g.y - f.y, up = dx < 0 ? 0.16 : -0.16;
    const c = { x: (f.x + g.x) / 2 - dy * up, y: (f.y + g.y) / 2 + dx * up };
    return { box: e.box, path: `M${f.x.toFixed(1)},${f.y.toFixed(1)}Q${c.x.toFixed(1)},${c.y.toFixed(1)} ${g.x.toFixed(1)},${g.y.toFixed(1)}`, from: f, to: g,
      plane: { x: (f.x + 2 * c.x + g.x) / 4, y: (f.y + 2 * c.y + g.y) / 4, turn: turn(dx, dy) } };
  }, [l]);
  const land = useMemo(() => landPath(world, d.box, PASS.card, PASS.map), [world, d]);
  const ends = [l.from, l.to].map(legPlace);
  // Both ends in the same letters, as big as the longer lets them be, narrowed before they're made smaller.
  const type = useMemo(() => {
    const room = PASS.card - 2 * PASS.pad;
    for (const [px, wdth] of [[44, 100], [42, 90], [40, 80], [38, 70], [36, 60], [34, 52], [30, 46], [26, 40], [22, 36], [18, 34]]) {
      if (ends.every((n) => widthOf(n, px, 800, wdth, -0.02) <= room)) return { px, wdth };
    }
    return { px: 14, wdth: 34 };
  }, [ends.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const end = (label: string, p: JourneyPlace, name: string) => (
    <div className="js-end">
      <em>{label}</em>
      <b style={typeStyle(type)}>{name}</b>
      {p.country && p.country !== name && <span>{flagOf(p.country) && <i>{flagOf(p.country)}</i>}{p.country}</span>}
    </div>
  );
  return (
    <div className={`pic js-pass ${l.flew ? 'flew' : ''}`} style={{ width: PASS.w, height: PASS.h, ...tone('yellow') }} data-testid={testId} data-style="pass" data-leg={legKey(l)}>
      <div className="js-card" style={{ width: PASS.card }}>
        <div className="js-map" style={{ height: PASS.map }}>
          <svg width={PASS.card} height={PASS.map} aria-hidden>
            <defs><clipPath id={`${id}c`}><path d={`M0,${PASS.map}V20Q0,0 20,0H${PASS.card - 20}Q${PASS.card},0 ${PASS.card},20V${PASS.map}Z`} /></clipPath></defs>
            <g clipPath={`url(#${id}c)`}>
              <rect width={PASS.card} height={PASS.map} className="js-sea" />
              <path d={land} className="js-land" />
              {d.box.x1 - d.box.x0 < 60 && <path d={graticule(d.box, PASS.card, PASS.map)} className="js-grid" />}
              <path d={d.path} className="js-arc flew" />
              {[d.from, d.to].map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={4.5} className="js-light" />)}
              {l.flew && <g transform={`translate(${d.plane.x.toFixed(1)} ${d.plane.y.toFixed(1)}) rotate(${d.plane.turn.toFixed(1)}) translate(-13 -13)`} className="js-plane"><Glyph name="airplane" size={26} strokeWidth={1.2} /></g>}
            </g>
          </svg>
          <span className="js-kind">{l.flew ? 'Boarding pass' : 'Journey'}</span>
        </div>
        <div className="js-ends">
          {end('From', l.from, ends[0])}
          {end('To', l.to, ends[1])}
        </div>
        <div className="js-tear"><i /><i /></div>
        <div className="js-stub">
          <div><em>Date</em><b>{dayLabel(l.arrived)}</b></div>
          <div><em>Distance</em><b>{count(Math.round(l.km))} km</b></div>
          <div><em>How</em><b>{l.flew ? 'Flew' : 'By land'}</b></div>
        </div>
      </div>
      <MadeWith />
    </div>
  );
}

// ---------------------------------------------------------------- the departures board

const BOARD = { rows: 21, date: 6, place: 14, km: 6 }; // its lines, and how many flaps each column has

function Departures({ legs, span, testId }: { legs: Leg[]; span: string; testId?: string }) {
  const { w, h } = STYLES.board.size;
  const { lines, left } = useMemo(() => boardLines(legs, BOARD.rows), [legs]);
  const cells = (s: string, n: number, end = false) => {
    const cs = [...s].slice(0, n), pad = Array<string>(n - cs.length).fill('');
    return (end ? [...pad, ...cs] : [...cs, ...pad]).map((c, i) => <i key={i}>{c}</i>);
  };
  return (
    <div className="pic js-board" style={{ width: w, height: h, ...tone('yellow') }} data-testid={testId} data-style="board">
      <header className="js-sign"><span className="js-badge"><Glyph name="airplane" size={24} strokeWidth={1.2} /></span><b>Departures</b><span>{span}</span></header>
      <div className="js-row js-cols"><span>Date</span><span>To</span><span>Km</span></div>
      {Array.from({ length: BOARD.rows }, (_, i) => {
        const r = lines[i];
        const day = r && 'date' in r ? new Date(`${r.date}T12:00:00`) : null;
        const date = day ? `${day.toLocaleDateString(undefined, { month: 'short' }).slice(0, 3).toLocaleUpperCase().padEnd(4)}${String(day.getDate()).padStart(2)}` : r && 'year' in r ? r.year : '';
        const leg = r && 'date' in r ? r : null;
        return (
          <div key={i} className={`js-row ${r && 'year' in r ? 'year' : leg?.flew ? 'flew' : ''}`} data-leg={leg?.key}>
            <span>{cells(date, BOARD.date)}</span>
            <span>{cells(leg ? boardName(leg.place, BOARD.place) : '', BOARD.place)}</span>
            <span>{cells(leg ? count(leg.km) : '', BOARD.km, true)}</span>
            <span><i>{leg?.flew && <Glyph name="airplane" size={12} strokeWidth={1.2} />}</i></span>
          </div>
        );
      })}
      {left > 0 && <div className="js-left">The latest {count(legs.length - left)} of {count(legs.length)} journeys</div>}
      <MadeWith />
    </div>
  );
}
