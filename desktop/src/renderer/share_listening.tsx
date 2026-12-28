// Listening as a picture to share: a year's music (or all of it) as three things music comes on.
//   Record (square): an album, the record half out of it. The sleeve is the artist played most, set as its title, with a
//     cover drawn from their own colors (artOf); the record's label is the song played most.
//   Back Cover (4:5): the back of that album: your ten most played songs as Side A and Side B, plays where the running
//     time would be, and a line of credits.
//   Lineup (9:16): your artists as a festival's poster: the headliner biggest, then lines of names getting smaller, each
//     line filling the width, under a sun that's a record.
// Two choices, kept while the app is open: the style, and the year. The type is measured before it's set (fitText,
// lineup), so any name fits. No artwork is fetched: there is none in the library.

import { type CSSProperties, type ReactNode, useId, useMemo, useState } from 'react';
import type { Listening } from '../shared/explore.ts';
import { count } from '../shared/format.ts';
import { shareFileName } from '../shared/share.ts';
import { byWhom, DOT, fitText, type Heard, heardIn, lineup, type Measure, type Measured, sides } from '../shared/share_listening.ts';
import { YearPicker, yearsDesc } from './explore.tsx';
import { artOf, artStyle } from './explore_media.tsx';
import { MadeWith, type PictureSize, ShareSheet, StylePicker } from './share.tsx';
import { GroupRow } from './ui.tsx';

export type ListeningStyle = 'record' | 'back' | 'lineup';
export const LISTENING_STYLES: Record<ListeningStyle, { label: string; size: PictureSize }> = {
  record: { label: 'Record', size: { w: 540, h: 540, scale: 2 } },
  back: { label: 'Back Cover', size: { w: 432, h: 540, scale: 2.5 } },
  lineup: { label: 'Lineup', size: { w: 400, h: 1920 / 2.7, scale: 2.7 } },
};
// The styles a year's music can make: a record and a lineup need an artist, the back cover songs.
export const stylesFor = (h: Heard): ListeningStyle[] => [
  ...(h.artists.length && h.tracks.length ? ['record' as const] : []), ...(h.tracks.length ? ['back' as const] : []), ...(h.artists.length ? ['lineup' as const] : []),
];

const plays = (n: number) => `${count(n)} ${n === 1 ? 'play' : 'plays'}`;

// Text measured as the app's font sets it, at a weight (and, for the lineup, a width of the font).
const measurers = new Map<string, Measure>();
let ctx: CanvasRenderingContext2D | null = null;
export function measurer(weight: number, tracking = 0): Measure {
  const id = `${weight} ${tracking}`;
  const hit = measurers.get(id);
  if (hit) return hit;
  const seen = new Map<string, Measured>();
  const measure: Measure = (text, size, stretch = 'normal') => {
    const key = `${size.toFixed(2)} ${stretch} ${text}`;
    const known = seen.get(key);
    if (known) return known;
    ctx ??= document.createElement('canvas').getContext('2d')!;
    ctx.font = `${weight} ${size}px system-ui`;
    ctx.fontStretch = stretch as CanvasFontStretch;
    ctx.letterSpacing = `${tracking * size}px`;
    const m = ctx.measureText(text);
    const r = { w: m.width, up: m.actualBoundingBoxAscent, down: m.actualBoundingBoxDescent, before: -m.actualBoundingBoxLeft, after: m.width - m.actualBoundingBoxRight };
    if (seen.size > 40_000) seen.clear();
    seen.set(key, r);
    return r;
  };
  measurers.set(id, measure);
  return measure;
}

// What was chosen last, for the next time the sheet opens: the style, and the year picked in it while the page was on
// `page` (another year picked on the page since is the one shown).
let last: { style: ListeningStyle; page: string; year: string } = { style: 'record', page: '', year: '' };

export function ListeningShareSheet({ data, year: page, onClose }: { data: Listening; year: string; onClose: () => void }) {
  const years = yearsDesc(data.years);
  const [picked, setPicked] = useState(last.style);
  const [year, setYear] = useState(last.page === page && (last.year === 'all' || data.years[last.year]) ? last.year : page);
  last = { style: picked, page, year };
  const heard = useMemo(() => heardIn(data, year), [data, year]);
  const ids = stylesFor(heard);
  const style = ids.includes(picked) ? picked : ids[0];
  if (!style) return null;
  return (
    <ShareSheet title="Share Your Listening" intro="What you played most, as a picture to send to friends. It's made on this Mac and goes only where you send it."
      size={LISTENING_STYLES[style].size} name={shareFileName('My Music', heard.years)} onClose={onClose}
      picture={<ListeningPicture style={style} heard={heard} testId="share-picture" />}
      controls={(
        <>
          <StylePicker value={style} onChange={setPicked} options={ids.map((id) => ({ value: id, ...LISTENING_STYLES[id], sample: <ListeningPicture style={id} heard={heard} /> }))} />
          {years.length > 1 && <GroupRow title="Year" trailing={<YearPicker years={years} value={year} onChange={setYear} all testId="share-year" />} />}
        </>
      )} />
  );
}

export function ListeningPicture({ style, heard, testId }: { style: ListeningStyle; heard: Heard; testId?: string }) {
  const { size } = LISTENING_STYLES[style];
  return (
    <div className={`pic ls ls-${style}`} style={{ width: size.w, height: size.h }} data-testid={testId} data-style={style}>
      {style === 'record' ? <Record heard={heard} /> : style === 'back' ? <BackCover heard={heard} /> : <Lineup heard={heard} w={size.w} h={size.h} />}
      <MadeWith />
    </div>
  );
}

// ---------------------------------------------------------------- Record

// The sleeve's side and margins, and the radius of the record, its label, and the room between label and sleeve.
const SL = { side: 330, pad: 20, top: 44, disc: 158, label: 57, out: 9 };

function Record({ heard }: { heard: Heard }) {
  const [artist] = heard.artists, [track] = heard.tracks;
  return (
    <>
      <div className="ls-album" style={{ width: SL.side, height: SL.side }}>
        <Vinyl track={track} />
        <Sleeve name={artist.name} plays={artist.plays} year={heard.title} />
      </div>
      <div className="ls-caption">The artist and song I played most{heard.years.length > 1 ? '' : ` in ${heard.title}`}</div>
    </>
  );
}

// The front of the album: the artist's name as big as it goes, over a cover in their two colors.
function Sleeve({ name, plays: n, year }: { name: string; plays: number; year: string }) {
  const { pattern } = artOf(name);
  // The quarter circles always start halfway down, so a name over them stops sooner.
  const { size, lines } = fitText(name, { w: SL.side - 2 * SL.pad, h: SL.side * (pattern === 3 ? 0.3 : 0.35), max: 84, min: 20, lead: 0.94, lines: 3 }, measurer(800, -0.045));
  const under = ((SL.top + lines.length * 0.94 * size + 0.06 * size) / SL.side) * 100; // where the name ends, in hundredths of the sleeve
  return (
    <div className={`ls-sleeve p${pattern}`} style={artStyle(name)} data-testid="ls-sleeve">
      <Cover pattern={pattern} top={Math.max(34, under + 5)} pad={(SL.pad / SL.side) * 100} />
      <div className="ls-sleeve-top" style={{ left: SL.pad, right: SL.pad }}><span>{year}</span><span>{plays(n)}</span></div>
      <div className="ls-sleeve-name" style={{ left: SL.pad, top: SL.top, fontSize: size }}>{lines.map((l, i) => <div key={i}>{l}</div>)}</div>
    </div>
  );
}

// The cover's picture, under the name (from `top`, in hundredths of the sleeve): one of four, by the artist's name. Rings
// from a corner, bars that thicken, dots that grow, quarter circles.
function Cover({ pattern, top, pad }: { pattern: number; top: number; pad: number }) {
  let art: ReactNode;
  if (pattern === 0) {
    const r = 100 - top;
    art = [1, 0.82, 0.64, 0.46, 0.28, 0.1].map((f, i) => <circle key={f} cx={100} cy={100} r={r * f} className={i % 2 ? 'ground' : 'shape'} />);
  } else if (pattern === 1) {
    const widths = [1, 2.4, 3.8, 5.2, 6.6, 8, 9.4, 10.8];
    const gap = (100 - 2 * pad - widths.reduce((a, w) => a + w, 0)) / (widths.length - 1);
    let x = pad;
    art = widths.map((w) => {
      const at = x;
      x += w + gap;
      return <rect key={w} x={at} y={top} width={w} height={100 - top} className="shape" />;
    });
  } else if (pattern === 2) {
    const most = 4.9, step = (100 - 2 * pad - 2 * most) / 7;
    const rows = Math.floor((100 - pad - top - 2 * most) / step) + 1;
    art = Array.from({ length: rows }, (_, r) => Array.from({ length: 8 }, (_, c) => (
      <circle key={`${r}-${c}`} cx={pad + most + c * step} cy={100 - pad - most - (rows - 1 - r) * step} r={0.9 + ((most - 0.9) * (c + r)) / (6 + rows)} className="shape" />
    )));
  } else {
    const q = 25, turns = [0, 1, 3, 2, 2, 0, 1, 3];
    art = turns.map((turn, i) => {
      const x = (i % 4) * q, y = 50 + Math.floor(i / 4) * q;
      const d = [`M${x},${y} h${q} a${q},${q} 0 0 1 ${-q},${q} z`, `M${x + q},${y} v${q} a${q},${q} 0 0 1 ${-q},${-q} z`,
        `M${x + q},${y + q} h${-q} a${q},${q} 0 0 1 ${q},${-q} z`, `M${x},${y + q} v${-q} a${q},${q} 0 0 1 ${q},${q} z`][turn];
      return <path key={i} d={d} className={i === 2 || i === 5 ? 'paper' : 'shape'} />;
    });
  }
  return <svg className="ls-cover" viewBox="0 0 100 100" aria-hidden>{art}</svg>;
}

// The record: grooves, the gaps between its songs, the light across it, and its label.
function Vinyl({ track }: { track: Heard['tracks'][number] }) {
  const { disc: R, label: L } = SL;
  const by = byWhom(track);
  const grooves: ReactNode[] = [];
  for (let r = L + 9; r < R - 4; r += 1.6) grooves.push(<circle key={r} r={r} strokeOpacity={0.05 + 0.05 * ((Math.sin(r * 2.7) + 1) / 2)} />);
  const title = fitText(track.title, { w: 88, h: 30, max: 14, min: 10, lead: 1.08, lines: 2 }, measurer(700, -0.01));
  const name = by && fitText(by, { w: 90, h: 14, max: 10.5, min: 9, lead: 1.1, lines: 1 }, measurer(500));
  return (
    <div className="ls-vinyl" style={{ width: 2 * R, height: 2 * R, left: SL.side + SL.out + L - R, top: SL.side / 2 - R }}>
      <svg viewBox={`${-R} ${-R} ${2 * R} ${2 * R}`} aria-hidden>
        <circle r={R} fill="#131315" />
        <g fill="none" stroke="#fff" strokeWidth={0.55}>{grooves}</g>
        {[0.24, 0.45, 0.63, 0.82].map((f) => <circle key={f} r={L + 9 + (R - L - 13) * f} fill="none" stroke="#0a0a0b" strokeWidth={2.4} />)}
        <circle r={R - 0.5} fill="none" stroke="#fff" strokeOpacity={0.14} strokeWidth={0.8} />
      </svg>
      <span className="ls-shine" />
      <div className="ls-label" style={{ width: 2 * L, height: 2 * L, ...artStyle(by || track.title) }} data-testid="ls-label">
        <span className="ls-label-title" style={{ fontSize: title.size }}>{title.lines.map((l, i) => <span key={i}>{l}</span>)}</span>
        <i />
        <span className="ls-label-by">{name && <span style={{ fontSize: name.size }}>{name.lines[0]}</span>}<span>{plays(track.plays)}</span></span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Back Cover

// The record coming out of the top: its radius, and how far down its edge is.
const BK = { r: 230, rise: 14 };

function BackCover({ heard }: { heard: Heard }) {
  const two = sides(heard.tracks);
  const n = two.reduce((a, s) => a + s.length, 0);
  const lead = heard.artists[0]?.name ?? heard.tracks[0].title;
  const credits = [heard.hours > 0 && `${count(heard.hours)} ${heard.hours === 1 ? 'hour' : 'hours'} of music`,
    heard.artistCount > 0 && `${count(heard.artistCount)} ${heard.artistCount === 1 ? 'artist' : 'artists'}`, heard.years.length > 1 && `${heard.years.length} years`].filter(Boolean);
  const k = n > 8 ? 1 : n > 6 ? 1.18 : n > 4 ? 1.36 : n > 2 ? 1.6 : 2;
  return (
    <div className="ls-back" style={{ ...artStyle(lead), '--k': k } as CSSProperties}>
      <svg className="ls-peek" viewBox="0 0 432 60" aria-hidden>
        <circle cx={216} cy={BK.r + BK.rise} r={BK.r} fill="#131315" />
        {Array.from({ length: 22 }, (_, i) => <circle key={i} cx={216} cy={BK.r + BK.rise} r={BK.r - 4 - i * 1.9} className={i % 9 === 8 ? 'gap' : 'groove'} />)}
      </svg>
      <div className="ls-back-sleeve">
        <header className="ls-back-head">
          <b style={heard.years.length > 1 ? { fontSize: 36 } : undefined}>{heard.title}</b>
          <span>{n === 1 ? 'The song I played most' : 'The songs I played most'}</span>
        </header>
        {two.map((side, s) => (
          <section key={s} className="ls-side">
            <b className="ls-side-name"><small>Side</small>{'AB'[s]}</b>
            <ol>
              {side.map((t, i) => (
                <li key={`${t.title}-${t.artist}`}>
                  <span className="ls-track">
                    <b className={k > 1 ? 'two' : 'truncate'}>{t.title}</b>
                    <span className="truncate">{byWhom(t)}</span>
                  </span>
                  <span className="ls-plays">{s === 0 && i === 0 ? plays(t.plays) : count(t.plays)}</span>
                </li>
              ))}
            </ol>
          </section>
        ))}
        <footer className="ls-credits">{credits.join(' · ')}</footer>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Lineup

// The poster's colors: paper, ink and one hot color, by the year. In dark, the ink is the night it's printed on.
const POSTERS = [
  { paper: '#f6e8cb', ink: '#1a2350', hot: '#f1512c' },
  { paper: '#f4e9d6', ink: '#123c36', hot: '#f39a1d' },
  { paper: '#f8e4dc', ink: '#46123a', hot: '#ea4a7b' },
  { paper: '#efe9da', ink: '#17181c', hot: '#2f5be8' },
  { paper: '#fbeacb', ink: '#5b1a1a', hot: '#19967d' },
];
// Margins, the line over the sun, and the foot; `sun` is the least it's given over the names.
const LU = { pad: 24, top: 44, foot: 48, sun: 118 };

function Lineup({ heard, w, h }: { heard: Heard; w: number; h: number }) {
  const id = useId();
  const poster = POSTERS[heard.years.length === 1 ? Number(heard.years[0]) % POSTERS.length : 0];
  const wide = w - 2 * LU.pad, sky = LU.top + 24, foot = h - LU.foot;
  const names = useMemo(() => [...new Set(heard.artists.map((a) => a.name.trim().toUpperCase()))], [heard]);
  const { lines, h: tall } = useMemo(() => lineup(names, { w: wide, h: foot - sky - LU.sun - 12, most: 31, min: 14, gap: 10, head: 150 }, measurer(900)), [names, wide, foot, sky]);
  // The sun comes up from behind the names: half of it over them, or more of it when they leave the room.
  const horizon = foot - tall - 12;
  const r = Math.min(wide / 2, horizon - sky);
  const cy = Math.min(horizon, (sky + horizon) / 2 + Math.max(0, r - (horizon - sky) / 2));
  return (
    <svg className="ls-poster" viewBox={`0 0 ${w} ${h}`} style={{ '--ls-paper': poster.paper, '--ls-ink': poster.ink, '--ls-hot': poster.hot } as CSSProperties} role="img" aria-label="The artists I played most">
      {/* Past the edges: the picture's height isn't a whole number, and a hair of the page would show above it. */}
      <rect x={-2} y={-2} width={w + 4} height={h + 4} className="ground" />
      <clipPath id={id}><rect width={w} height={horizon} /></clipPath>
      <g clipPath={`url(#${id})`}>
        <circle cx={w / 2} cy={cy} r={r} className="hot" />
        {[0.92, 0.84, 0.76, 0.68, 0.6, 0.52, 0.44].map((f) => <circle key={f} cx={w / 2} cy={cy} r={r * f} className="groove" />)}
        <circle cx={w / 2} cy={cy} r={r * 0.3} className="type" />
        <circle cx={w / 2} cy={cy} r={r * 0.045} className="ground" />
      </g>
      <text x={LU.pad} y={LU.top} className="ls-poster-top">MY MOST PLAYED</text>
      <text x={w - LU.pad} y={LU.top} textAnchor="end" className="ls-poster-top">{heard.title}</text>
      <g transform={`translate(${LU.pad} ${horizon + 12})`}>
        {lines.map((l, i) => (
          <g key={i} style={{ fontSize: l.size, fontStretch: l.stretch }} className={l.head ? 'ls-headliner' : 'ls-names'}>
            {l.names.map((n) => <text key={n.text} x={n.x} y={l.y}>{n.text}</text>)}
            {l.dots.map((x) => <circle key={x} cx={x} cy={l.y - l.size * 0.352} r={(l.size * DOT) / 2} />)}
          </g>
        ))}
      </g>
    </svg>
  );
}
