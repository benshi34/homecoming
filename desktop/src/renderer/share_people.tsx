// Your People as a picture to share: who you talked to most, drawn three ways, each a poster.
//   Story (9:16): a year a row. The closest person that year sits on a line drawn down through the years, further right
//     the more you talked, so the line's shape is how close the closest was; beside them, their name, their messages
//     and the next two. Over it, the longest run anyone was closest.
//   Circle (square): the people you talked to most over the years chosen, a bubble each, bigger for more messages,
//     packed together around the closest.
//   Ribbons (4:5): the top five each year, each person a ribbon from year to year, so who rose and fell shows; under
//     it, a podium for the three with the most messages over those years.
// Two choices, kept while the app is open: the style, and which years. People are shown with their picture where
// there is one, their initials where not. Names are whole where there's room, first names where there isn't. Light
// or dark is the window's.

import { type ReactNode, useMemo, useState } from 'react';
import { toneOf } from '../shared/avatar.ts';
import type { People } from '../shared/explore.ts';
import { count } from '../shared/format.ts';
import { firstNames, fitPack, longestFirst, packCircles, type Ranked, ribbons, runs, shareFileName, yearsShown } from '../shared/share.ts';
import { Avatar, tone } from './explore.tsx';
import { widthOf } from './fit_type.ts';
import { Glyph } from './icons.tsx';
import { MadeWith, type PictureSize, ShareSheet, StylePicker, YearTimeline } from './share.tsx';

export type PeopleStyle = 'story' | 'circle' | 'ribbons';
// Each laid out in the app's points, saved 1080 pixels wide. max: the most years it can show (Circle adds them up,
// so it takes any number).
export const STYLES: Record<PeopleStyle, { label: string; size: PictureSize; max: number }> = {
  story: { label: 'Story', size: { w: 400, h: 1920 / 2.7, scale: 2.7 }, max: 10 },
  circle: { label: 'Circle', size: { w: 540, h: 540, scale: 2 }, max: 100 },
  ribbons: { label: 'Ribbons', size: { w: 432, h: 540, scale: 2.5 }, max: 8 },
};
const IDS = Object.keys(STYLES) as PeopleStyle[];

const messages = (n: number) => `${count(n)} ${n === 1 ? 'message' : 'messages'}`;
const span = (years: string[]) => (years.length > 1 ? `${years[0]}–${years[years.length - 1]}` : years[0] ?? '');
const YEARS_WORD = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const yearsWord = (n: number) => `${YEARS_WORD[n] ?? count(n)} ${n === 1 ? 'year' : 'years'}`;

// What was chosen last, for the next time the sheet opens.
let last: { style: PeopleStyle; from: string | null; to: string | null } = { style: 'story', from: null, to: null };

export function PeopleShareSheet({ data, onClose }: { data: People; onClose: () => void }) {
  const all = useMemo(() => Object.keys(data.circle).filter((y) => data.circle[y].length).sort(), [data]);
  const [style, setStyle] = useState(last.style);
  const [from, setFrom] = useState<string | null>(last.from);
  const [to, setTo] = useState<string | null>(last.to);
  last = { style, from, to };
  const S = STYLES[style];
  const yearsFor = (s: PeopleStyle) => yearsShown(all, from, to, STYLES[s].max);
  const years = yearsFor(style);
  return (
    <ShareSheet title="Share Your People" intro="A picture of who you talked to most, to send to friends. It's made on this Mac and goes only where you send it."
      size={S.size} name={shareFileName('My People', years)} onClose={onClose}
      picture={<PeoplePicture style={style} data={data} years={years} testId="share-picture" />}
      controls={(
        <>
          <StylePicker value={style} onChange={setStyle} options={IDS.map((id) => ({
            value: id, label: STYLES[id].label, size: STYLES[id].size,
            sample: <PeoplePicture style={id} data={data} years={yearsFor(id)} />,
          }))} />
          {all.length > 1 && (
            <YearTimeline years={all} from={all.indexOf(years[0])} to={all.indexOf(years[years.length - 1])} max={S.max}
              foot={all.length > S.max ? `${S.label} shows ${S.max} years at most.` : undefined}
              onChange={(a, b) => {
                setFrom(all[a]);
                setTo(all[b]);
              }} />
          )}
        </>
      )} />
  );
}

export function PeoplePicture({ style, data, years, testId }: { style: PeopleStyle; data: Pick<People, 'circle' | 'people'>; years: string[]; testId?: string }) {
  const { size } = STYLES[style];
  const { circle } = data;
  // Over the years shown: everyone's messages, the most first.
  const totals = useMemo(() => data.people.map((p) => ({ key: p.key, name: p.name, messages: years.reduce((n, y) => n + (p.years[y] ?? 0), 0) }))
    .filter((p) => p.messages > 0).sort((a, b) => b.messages - a.messages), [data, years]);
  const first = useMemo(() => firstNames([...years.flatMap((y) => circle[y].slice(0, 5).map((p) => p.name)), ...totals.slice(0, CIRCLE.most).map((p) => p.name)]),
    [circle, years, totals]);
  const p = { circle, years, first, totals, h: size.h };
  return (
    <div className="pic pp" style={{ width: size.w, height: size.h }} data-testid={testId} data-style={style}>
      {style === 'story' ? <Story {...p} /> : style === 'circle' ? <Circle {...p} /> : <Ribbons {...p} />}
      <MadeWith />
    </div>
  );
}

interface Props { circle: Record<string, Ranked[]>; years: string[]; first: Map<string, string>; totals: Ranked[]; h: number }
const firstOf = (first: Map<string, string>, name: string) => first.get(name) ?? name.trim();

// A poster's top: My People, a title, a line under it, and something to the right.
function Head({ title, sub, aside }: { title: ReactNode; sub: ReactNode; aside?: ReactNode }) {
  return (
    <header className="pp-head">
      <div className="pp-head-text">
        <div className="pp-eyebrow"><Glyph name="people" size={12} strokeWidth={2.2} />My People</div>
        <div className="pp-title">{title}</div>
        <div className="pp-sub">{sub}</div>
      </div>
      {aside}
    </header>
  );
}

// A person's face, ringed, centered on (x, y).
function Face({ p, x, y, size, className = '' }: { p: { key: string; name: string }; x: number; y: number; size: number; className?: string }) {
  return (
    <span className={`pp-face ${className}`} style={{ left: x - size / 2, top: y - size / 2 }}>
      <Avatar name={p.name} who={p.key} size={size} />
    </span>
  );
}

// ---------------------------------------------------------------- Story

// The rows' columns (points): the year, the line the faces sit on, and who.
const ST = { pad: 24, year: 42, who: 124, gap: 12, head: 150, foot: 40 };

function Story({ circle, years, first, h }: Props) {
  const n = years.length;
  const tops = years.map((y) => circle[y][0]);
  const most = Math.max(1, ...tops.map((t) => t.messages));
  const room = h - ST.head - ST.foot - 28 - 14;
  const rowH = Math.min(200, room / Math.max(1, n)); // a few years: spread down the picture
  const face = Math.round(Math.min(52, Math.max(30, rowH * 0.64)));
  const track = 400 - 2 * ST.pad - ST.year - ST.who - 2 * ST.gap;
  const pts = tops.map((t, i) => ({ x: face / 2 + ((track - face) * t.messages) / most, y: (i + 0.5) * rowH }));
  let line = '';
  pts.forEach((q, i) => {
    if (!i) line = `M${q.x},${q.y}`;
    else {
      const a = pts[i - 1], my = (a.y + q.y) / 2;
      line += ` C${a.x},${my} ${q.x},${my} ${q.x},${q.y}`;
    }
  });
  const run = longestFirst(circle, years);
  const distinct = [...new Map(tops.map((t) => [t.key, t])).values()];
  const pill = n === 1 ? <><Avatar name={tops[0].name} who={tops[0].key} size={18} /><span className="truncate">Closest: {firstOf(first, tops[0].name)}</span></>
    : run && run.years > 1 ? <><Avatar name={run.name} who={run.key} size={18} /><span className="truncate">{firstOf(first, run.name)}, closest {yearsWord(run.years)} running</span></>
      : <><Glyph name="sparkle" size={13} /><span>A different closest person every year</span></>;
  return (
    <>
      <Head title={<>Closest,<br />year by year</>} sub={span(years)}
        aside={<span className="pp-stack">{distinct.slice(-4).reverse().map((t) => <Avatar key={t.key} name={t.name} who={t.key} size={34} />)}</span>} />
      <div className="pp-pill">{pill}</div>
      <div className="pp-main">
        <div className="pp-story" style={{ height: rowH * n }}>
          <svg className="pp-story-line" width={track} height={rowH * n} style={{ left: ST.year + ST.gap }} aria-hidden>
            {pts.map((q, i) => (
              <g key={years[i]}>
                <line x1={q.x} x2={track} y1={q.y} y2={q.y} className="pp-guide" />
                <line x1={3} x2={q.x} y1={q.y} y2={q.y} className="pp-stem" style={{ stroke: `var(--${toneOf(tops[i].name)})` }} />
              </g>
            ))}
            {n > 1 && <path d={line} className="pp-line" />}
          </svg>
          {years.map((y, i) => {
            const [top, ...rest] = circle[y];
            const then = rest.slice(0, 2);
            return (
              <div key={y} className={`pp-srow ${i === n - 1 ? 'now' : ''}`} style={{ height: rowH }}>
                <span className="pp-syear">{y}</span>
                <span className="pp-strack" style={{ width: track }}>
                  <Face p={top} x={pts[i].x} y={rowH / 2} size={face} />
                </span>
                <span className="pp-swho">
                  <b className="truncate">{top.name.trim()}</b>
                  <span className="truncate pp-scount">{messages(top.messages)}</span>
                  {then.length > 0 && rowH >= 56 && (
                    <span className="pp-sthen">
                      <span className="pp-mini">{then.map((q) => <Avatar key={q.key} name={q.name} who={q.key} size={14} />)}</span>
                      <span className="truncate">then {then.map((q) => firstOf(first, q.name)).join(', ')}</span>
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Circle

// The bubbles' frame (points) and how many people.
const CIRCLE = { w: 540 - 2 * 26, h: 352, most: 18 };

function Circle({ years, first, totals }: Props) {
  const shown = totals.slice(0, CIRCLE.most);
  const rs = shown.map((p) => p.messages ** 0.42); // a little gentler than area, so one big bubble doesn't crowd out the rest
  const placed = useMemo(() => packCircles(rs, (rs[0] ?? 1) * 0.045, CIRCLE.w / CIRCLE.h), [rs.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const { k, at } = fitPack(placed, rs, CIRCLE.w, CIRCLE.h);
  const sum = shown.reduce((a, p) => a + p.messages, 0);
  return (
    <>
      <Head title="My circle" sub={<>The {shown.length === 1 ? 'person' : `${shown.length} people`} I talked to most · {span(years)}</>}
        aside={<span className="pp-total"><b>{count(sum)}</b><span>messages</span></span>} />
      <div className="pp-main">
        <div className="pp-bubbles" style={{ width: CIRCLE.w, height: CIRCLE.h }}>
          {shown.map((p, i) => {
            const d = Math.max(8, Math.round(2 * rs[i] * k));
            const name = p.name.trim(), whole = d >= 92 && widthOf(name, 12, 700) <= 0.84 * d - 21; // the tag's most, less its sides
            return (
              <span key={p.key} className={`pp-bubble ${d >= 92 ? 'big' : d >= 56 ? 'mid' : ''}`} style={{ left: at[i].x - d / 2, top: at[i].y - d / 2, width: d, height: d, ...tone(toneOf(p.name)) }}>
                <Avatar name={p.name} who={p.key} size={d} />
                {d >= 56 && (
                  <span className="pp-tag">
                    <b className="truncate">{whole ? name : firstOf(first, p.name)}</b>
                    {d >= 92 && <em>{count(p.messages)}</em>}
                  </span>
                )}
              </span>
            );
          })}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Ribbons

// The chart's frame (points): the ranks down the left, the last year's names on the right.
const RIB = { w: 432 - 2 * 24, top: 26, gap: 38, rows: 5, left: 26, right: 76, face: 26 };

function Ribbons({ circle, years, first, totals }: Props) {
  const everyone = ribbons(circle, years, RIB.rows);
  const lastCol = years.length - 1;
  const x = (c: number) => (years.length > 1 ? RIB.left + ((RIB.w - RIB.right - RIB.left) * c) / lastCol : (RIB.w - RIB.right + RIB.left) / 2);
  const y = (r: number) => RIB.top + r * RIB.gap;
  const height = y(RIB.rows - 1) + RIB.face / 2 + 2;
  const lead = [...everyone].sort((a, b) => b.messages - a.messages)[0]?.key; // their ribbon drawn bold
  const path = (run: { col: number; rank: number }[]) => {
    let d = `M${x(run[0].col)},${y(run[0].rank)}`;
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1], b = run[i], mx = (x(a.col) + x(b.col)) / 2;
      d += ` C${mx},${y(a.rank)} ${mx},${y(b.rank)} ${x(b.col)},${y(b.rank)}`;
    }
    return d;
  };
  const podium = totals.slice(0, 3);
  const order = [podium[1], podium[0], podium[2]].map((p, i) => p && { p, place: [2, 1, 3][i] }).filter(Boolean) as { p: Ranked; place: number }[];
  return (
    <>
      <Head title="Over the years" sub={`My top five each year · ${span(years)}`} />
      <div className="pp-main">
        <div className="pp-lines" style={{ height }}>
          <svg width={RIB.w} height={height} aria-hidden>
            {years.map((yr, c) => <text key={yr} x={x(c)} y={10} textAnchor="middle" className={c === lastCol ? 'pp-now' : undefined}>{yr}</text>)}
            {Array.from({ length: RIB.rows }, (_, r) => <text key={r} x={2} y={y(r) + 4} className="pp-rank">{r + 1}</text>)}
            {[...everyone].sort((a, b) => Number(a.key === lead) - Number(b.key === lead)).flatMap((p) => runs(p.at).filter((r) => r.length > 1).map((r, j) => (
              <path key={`${p.key}-${j}`} d={path(r)} className={p.key === lead ? 'lead' : undefined} style={{ stroke: `var(--${toneOf(p.name)})` }} />
            )))}
          </svg>
          {everyone.flatMap((p) => p.at.map((a) => <Face key={`${p.key}-${a.col}`} p={p} x={x(a.col)} y={y(a.rank)} size={RIB.face} />))}
          {everyone.filter((p) => p.at.some((a) => a.col === lastCol)).map((p) => {
            const a = p.at.find((v) => v.col === lastCol)!;
            return <span key={p.key} className="pp-end truncate" style={{ left: x(lastCol) + RIB.face / 2 + 8, top: y(a.rank) - 8 }}>{firstOf(first, p.name)}</span>;
          })}
        </div>
        {order.length > 0 && (
          <div className="pp-podium">
            {order.map(({ p, place }) => (
              <div key={p.key} className={`pp-step p${place}`} style={tone(toneOf(p.name))}>
                <span className="pp-step-face"><Avatar name={p.name} who={p.key} size={place === 1 ? 46 : 38} /></span>
                <b className="truncate">{firstOf(first, p.name)}</b>
                <em>{count(p.messages)}</em>
                <span className="pp-block">{place}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
