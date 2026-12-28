// Core Memories as pictures to share.
// One memory, two ways:
//   Orb (9:16): the memory's orb, large, alone in the page's night sky, its title, date and feeling under it.
//   Print (4:5; with a photo): the photo as a print on an album's page, its title and date set under it, and the
//     memory's small orb the one touch of color.
// Several, two ways, starting from what the page is showing (its feeling):
//   Shelf (4:5): their orbs standing on shelves, in the order they happened, bigger the more they stand out.
//   Sky (9:16): a few of them floating in the night sky, the one that stands out most the biggest.
// The orbs are the page's own, your colors included. A picture says a memory's title and when it was, never what was
// said, why it was picked, or a caption. The night sky is always night; the album and the shelves are light or dark as
// the window is. The choices last while the app is open.

import { type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import type { Feeling } from '../shared/explore.ts';
import { shareFileName } from '../shared/share.ts';
import { type Box, CORE_MOST, coreYears, type CorePicks, NO_PICKS, pickCore, shelves, shortTitle, SKY, skySlots, starField, togglePick } from '../shared/share_core.ts';
import { shortRange, type Thumbed, useThumbs } from './explore.tsx';
import { FEELING_NAME, FeelingDot, Orb, type Shown } from './explore_core.tsx';
import { Glyph } from './icons.tsx';
import { MadeWith, type PictureSize, ShareSheet, StylePicker, YearTimeline } from './share.tsx';

const STORY: PictureSize = { w: 400, h: 1920 / 2.7, scale: 2.7 };
const PORTRAIT: PictureSize = { w: 432, h: 540, scale: 2.5 };
const SHARP = 1350; // a photo as wide as the picture
const yearOf = (m: Shown) => m.start.slice(0, 4);
const covers = (ms: Shown[]) => ms.map((m) => m.cover).filter((r): r is number => r !== null);
const span = (years: string[]) => years.join('–');

// The pictures' pictures are asked for by the sheet, not in the picture: a photo that arrives has to draw the sheet
// again for it to be in what's saved.

// The page's night sky, its stars kept off the words.
const FOOT: Box = { x: 110, y: 676, w: 180, h: 28 };
function Night({ clear }: { clear: Box[] }) {
  return (
    <div className="core-stars" aria-hidden>
      {starField(84, STORY.w, STORY.h, [...clear, FOOT]).map((s, i) => <i key={i} style={{ left: s.x, top: s.y, width: s.size, height: s.size, opacity: s.o }} />)}
    </div>
  );
}

// ---------------------------------------------------------------- one memory

export type OneStyle = 'orb' | 'print';
const ONE: Record<OneStyle, { label: string; size: PictureSize }> = {
  orb: { label: 'Orb', size: STORY },
  print: { label: 'Print', size: PORTRAIT },
};

// What was chosen last: the style, and which of a memory's photos, while it's the same memory.
let lastOne: { style: OneStyle; id: string; photo: number | null } = { style: 'orb', id: '', photo: null };

export function MemoryShareSheet({ m, onClose }: { m: Shown; onClose: () => void }) {
  const [style, setStyle] = useState(lastOne.style);
  const [photo, setPhoto] = useState(lastOne.id === m.id ? lastOne.photo : null);
  lastOne = { style, id: m.id, photo };
  // Its photos, the one in its orb first; only the ones this Mac has a picture of.
  const ids = useMemo(() => [...new Set([...covers([m]), ...m.sample])], [m]);
  const small = useThumbs(ids, 240);
  const photos = ids.filter((r) => !small.has(r) || small.get(r));
  const picked = photo !== null && photos.includes(photo) ? photo : photos[0] ?? null;
  const styles: OneStyle[] = picked === null ? ['orb'] : ['orb', 'print'];
  const now = styles.includes(style) ? style : 'orb';
  const src = useThumbs(picked !== null ? [picked] : [], SHARP).get(picked ?? -1);
  const shape = useShape(src);
  return (
    <ShareSheet title="Share This Memory" intro="A picture of it to send to friends. It’s made on this Mac and goes only where you send it."
      size={ONE[now].size} name={shareFileName(m.title, coreYears([m]))} onClose={onClose}
      picture={<MemoryPicture style={now} m={m} src={src} shape={shape} testId="share-picture" />}
      controls={(
        <>
          <StylePicker value={now} onChange={setStyle} options={styles.map((id) => ({
            value: id, label: ONE[id].label, size: ONE[id].size, sample: <MemoryPicture style={id} m={m} src={src} shape={shape} />,
          }))} />
          {photos.length > 1 && (
            <Tray label="Photo" across={6} said={`${photos.indexOf(picked!) + 1} of ${photos.length}`} role="radiogroup">
              {photos.map((r) => (
                <button key={r} type="button" role="radio" aria-checked={r === picked} tabIndex={r === picked ? 0 : -1} className="core-pick-photo" data-testid="share-photo" data-photo={r}
                  aria-label={`Photo ${photos.indexOf(r) + 1}`} onClick={() => setPhoto(r)}>
                  {small.get(r) && <img src={small.get(r)} alt="" draggable={false} />}
                </button>
              ))}
            </Tray>
          )}
        </>
      )} />
  );
}

// src: its photo, if it has one here; shape: the photo's (width over height).
export function MemoryPicture({ style, m, src, shape, testId }: { style: OneStyle; m: Shown; src?: string; shape: number; testId?: string }) {
  const { size } = ONE[style];
  return (
    <div className={`pic ${style === 'orb' ? 'cm-night' : 'cm-album'}`} style={{ width: size.w, height: size.h }} data-testid={testId} data-style={style} data-feeling={m.shown}>
      {style === 'orb' ? <OrbPicture m={m} src={src} /> : <PrintPicture m={m} src={src} shape={shape} />}
      <MadeWith />
    </div>
  );
}

function OrbPicture({ m, src }: { m: Shown; src?: string }) {
  return (
    <>
      <div className="cm-one-light" />
      <Night clear={[{ x: 24, y: 436, w: 352, h: 176 }]} />
      <div className="cm-one">
        <Orb m={m} feeling={m.shown} d={252} src={src} />
        <div className={`cm-one-title ${m.title.length > 44 ? 'long' : ''}`}>{m.title}</div>
        <div className="cm-one-date">{shortRange(m.start, m.end)}</div>
        <div className="cm-one-feeling"><FeelingDot f={m.shown} />{FEELING_NAME[m.shown]}</div>
      </div>
    </>
  );
}

// A photo's shape (width over height), once it's loaded.
function useShape(src?: string): number {
  const [shape, setShape] = useState<{ src: string; r: number } | null>(null);
  useEffect(() => {
    if (!src) return;
    const img = new Image();
    let live = true;
    img.onload = () => live && setShape({ src, r: img.naturalWidth / Math.max(1, img.naturalHeight) });
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return shape && shape.src === src ? shape.r : 4 / 3;
}

// The print, as big as the page has room for: the photo's own shape, from a tall 3:4 to a wide 3:2 (longer ones are cut
// to that), inside its white border.
const PRINT = { w: 376, h: 390, border: 12 };
function PrintPicture({ m, src, shape }: { m: Shown; src?: string; shape: number }) {
  const r = Math.min(3 / 2, Math.max(3 / 4, shape));
  const w = Math.min(PRINT.w - 2 * PRINT.border, (PRINT.h - 2 * PRINT.border) * r);
  return (
    <div className="cm-page">
      <figure className="cm-print" style={{ width: w + 2 * PRINT.border }}>
        <span className="cm-print-paper" style={{ padding: PRINT.border }}>
          <span className="cm-print-photo" style={{ height: w / r }}>{src && <img src={src} alt="" />}</span>
        </span>
        <figcaption>
          <span className="cm-print-words"><b>{m.title}</b><span>{shortRange(m.start, m.end)}</span></span>
          <Orb m={m} feeling={m.shown} d={34} src={src} />
        </figcaption>
      </figure>
    </div>
  );
}

// ---------------------------------------------------------------- several

export type CoreStyle = 'shelf' | 'sky';
const SEVERAL: Record<CoreStyle, { label: string; size: PictureSize }> = {
  shelf: { label: 'Shelf', size: PORTRAIT },
  sky: { label: 'Sky', size: STORY },
};
const IDS = Object.keys(SEVERAL) as CoreStyle[];

// What was chosen last; which memories and years, while the page shows the same feeling.
let last: { style: CoreStyle; of: Feeling | 'all'; from: string | null; to: string | null; picks: CorePicks } = { style: 'shelf', of: 'all', from: null, to: null, picks: NO_PICKS };

// ms: what the page is showing (none you hid); feeling: the one it's showing, or all of them.
export function CoreShareSheet({ ms, feeling, onClose }: { ms: Shown[]; feeling: Feeling | 'all'; onClose: () => void }) {
  const same = last.of === feeling;
  const [style, setStyle] = useState(last.style);
  const [years, setYears] = useState<{ from: string | null; to: string | null }>(same ? { from: last.from, to: last.to } : { from: null, to: null });
  const [picks, setPicks] = useState(same ? last.picks : NO_PICKS);
  const [full, setFull] = useState(false); // one more was asked for than there's room for
  last = { style, of: feeling, ...years, picks };
  const all = useMemo(() => [...new Set(ms.map(yearOf))].sort(), [ms]);
  const from = Math.max(0, all.indexOf(years.from ?? '')), to = all.includes(years.to ?? '') ? all.indexOf(years.to!) : all.length - 1;
  // In those years, in the order they happened.
  const near = useMemo(() => ms.filter((m) => yearOf(m) >= all[from] && yearOf(m) <= all[to]).sort((a, b) => a.start.localeCompare(b.start)), [ms, all, from, to]);
  const shownIn = (s: CoreStyle) => pickCore(near, picks, CORE_MOST[s], feeling !== 'all');
  const on = shownIn(style), max = CORE_MOST[style];
  const ids = new Set(on.map((m) => m.id));
  const small = useThumbs(covers(near), 240);
  const t = useThumbs([...new Set(IDS.flatMap((s) => covers(shownIn(s))))], 480);
  const click = (id: string) => {
    const next = togglePick(on.map((m) => m.id), picks, id, max);
    if (next) setPicks(next);
    setFull(!next && !ids.has(id));
  };
  const S = SEVERAL[style];
  return (
    <ShareSheet title="Share Core Memories" intro="A picture of the ones you pick, to send to friends. It’s made on this Mac and goes only where you send it."
      size={S.size} name={shareFileName('Core Memories', coreYears(on))} onClose={onClose}
      picture={<CorePicture style={style} ms={on} t={t} testId="share-picture" />}
      controls={(
        <>
          <StylePicker value={style} onChange={(s) => {
            setStyle(s);
            setFull(false);
          }} options={IDS.map((id) => ({ value: id, label: SEVERAL[id].label, size: SEVERAL[id].size, sample: <CorePicture style={id} ms={shownIn(id)} t={t} /> }))} />
          {near.length > 1 && (
            <Tray label="Memories" across={8} said={`${on.length} of ${near.length}`} role="group" full={full}
              foot={near.length > max && on.length >= max ? `${S.label} holds ${max} at most. Leave one out to add another.` : undefined}>
              {near.map((m, i) => (
                <button key={m.id} type="button" className="core-pick-orb" aria-pressed={ids.has(m.id)} tabIndex={i === 0 ? 0 : -1} title={`${m.title}, ${yearOf(m)}`} aria-label={`${m.title}, ${yearOf(m)}`}
                  data-testid="share-memory" data-id={m.id} onClick={() => click(m.id)}>
                  <Orb m={m} feeling={m.shown} d={32} src={cover(m, small)} />
                  <span className="core-pick-on" aria-hidden><Glyph name="check" size={8} strokeWidth={3.4} /></span>
                </button>
              ))}
            </Tray>
          )}
          {all.length > 1 && (
            <YearTimeline years={all} from={from} to={to} max={all.length} onChange={(a, b) => {
              setYears({ from: a === 0 ? null : all[a], to: b === all.length - 1 ? null : all[b] });
              setPicks({ ...picks, on: null }); // chosen again from those years, minding what you put in and left out
              setFull(false);
            }} />
          )}
        </>
      )} />
  );
}

export function CorePicture({ style, ms, t, testId }: { style: CoreStyle; ms: Shown[]; t: Thumbed; testId?: string }) {
  const { size } = SEVERAL[style];
  return (
    <div className={`pic ${style === 'sky' ? 'cm-night' : 'cm-wall'}`} style={{ width: size.w, height: size.h }} data-testid={testId} data-style={style}>
      {style === 'sky' && <Night clear={[{ x: 22, y: 26, w: 356, h: 38 }, ...skySlots(ms.length).map((s) => ({ x: s.x - s.w / 2, y: s.y + s.d / 2, w: s.w, h: SKY.gap + SKY.caption }))]} />}
      <header className="cm-head"><b>Core memories</b><span>{span(coreYears(ms))}</span></header>
      {style === 'sky' ? <Sky ms={ms} t={t} /> : <Shelf ms={ms} t={t} />}
      <MadeWith />
    </div>
  );
}
const cover = (m: Shown, t: Thumbed) => (m.cover !== null ? t.get(m.cover) : undefined);

// The shelves' room (points): across the picture inside its margins, and down it from the title to the foot; what goes
// under a shelf, its titles and years; and the biggest an orb is. The room left over is shared out between the shelves.
const WALL = { w: 432 - 2 * 22, h: 438, board: 7, label: 46, biggest: 210 };
function Shelf({ ms, t }: { ms: Shown[]; t: Thumbed }) {
  const inOrder = [...ms].sort((a, b) => a.start.localeCompare(b.start));
  const rows = shelves(inOrder.length);
  // Each orb's place, and how wide the brightest is in it; the rest are smaller.
  const place = WALL.w / Math.max(1, ...rows);
  const most = Math.min(WALL.biggest, place * 0.88, WALL.h / Math.max(1, rows.length) - WALL.board - WALL.label - 13);
  let at = 0;
  return (
    <div className={`cm-shelves ${inOrder.length < 5 ? 'big' : ''}`} style={{ height: WALL.h, '--place': `${place}px` } as CSSProperties}>
      {rows.map((n, r) => {
        const row = inOrder.slice(at, at + n);
        at += n;
        return (
          <div key={r} className="cm-shelf">
            <div className="cm-shelf-row">{row.map((m) => <span key={m.id} className="cm-shelf-orb" data-feeling={m.shown}><Orb m={m} feeling={m.shown} d={most * (0.72 + 0.28 * m.glow)} src={cover(m, t)} /></span>)}</div>
            <div className="cm-board" style={{ height: WALL.board }} />
            <div className="cm-shelf-row cm-labels" style={{ height: WALL.label }}>{row.map((m) => <span key={m.id} className="cm-label"><b>{shortTitle(m)}</b><span>{yearOf(m)}</span></span>)}</div>
          </div>
        );
      })}
    </div>
  );
}

function Sky({ ms, t }: { ms: Shown[]; t: Thumbed }) {
  const at = skySlots(ms.length);
  return (
    <div className="cm-sky">
      {[...ms].sort((a, b) => b.glow - a.glow).slice(0, at.length).map((m, i) => {
        const s = at[i];
        return (
          <span key={m.id} className={`cm-float ${s.d >= 140 ? 'big' : ''}`} style={{ left: s.x - s.w / 2, top: s.y - s.d / 2, width: s.w, gap: SKY.gap }}>
            <Orb m={m} feeling={m.shown} d={s.d} src={cover(m, t)} />
            <span className="cm-label"><b>{shortTitle(m)}</b><span>{yearOf(m)}</span></span>
          </span>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- the sheet's tray

// Things to pick from, so many across, in rows that scroll: what they are and how many are in at the top. One Tab stop; the arrow keys
// go from one to the next.
function Tray({ label, said, across, foot, full, role, children }: { label: string; said: string; across: number; foot?: string; full?: boolean; role: 'group' | 'radiogroup'; children: ReactNode }) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button')], at = all.indexOf(document.activeElement as HTMLElement);
    const next = by ? all[at + by] : e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : undefined;
    if (at < 0 || (!by && !next)) return;
    e.preventDefault();
    next?.focus();
    if (role === 'radiogroup') next?.click();
  };
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    for (const b of e.currentTarget.querySelectorAll<HTMLElement>('button')) b.tabIndex = b === (e.target as HTMLElement) ? 0 : -1;
  };
  return (
    <div className="core-tray-box">
      <div className="share-years-head"><span>{label}</span><span className="share-years-span" data-testid="share-tray-count">{said}</span></div>
      <div className="core-tray" style={{ gridTemplateColumns: `repeat(${across}, auto)` }} role={role} aria-label={label} onKeyDown={onKey} onFocus={onFocus} data-testid="share-tray">{children}</div>
      {foot && <div className={`share-years-foot ${full ? 'core-tray-full' : ''}`} role="status" data-testid="share-tray-foot">{foot}</div>}
    </div>
  );
}
