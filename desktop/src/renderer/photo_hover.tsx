// A card of photos beside the pointer, for anything on the travel pages that opens a photo on a click: hover a place
// on a map, a home, a trip, a stamp or a journey and see a few of its photos (or, for a journey, where you left and
// where you got to) before you click. Drawn on the page's top, at the pointer, so a panel's edge or the welcome tour's
// scaled-down window doesn't cut it off; it flips to the pointer's left near the right edge and below it near the top.

import { type MutableRefObject, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useThumbs } from './explore.tsx';

export type PhotoCard = {
  key: string; // the same thing hovered keeps the same card; another one draws a new one
  photos: number[]; // the first three with pictures are shown, the middle one big
  title?: ReactNode;
  flag?: string | null; // before the title, a little apart from it
  rows?: [ReactNode, string][]; // numbers, on one line: [value, what]
  sub?: ReactNode; // a quieter line under them
  pair?: [string, ReactNode, (string | null)?][]; // a journey: photos[0] and photos[1] side by side, each with its [label, place, flag]
  hint?: string; // what a click does
};

type At = { x: number; y: number };

// `bind(card)` goes on the thing hovered; `card` is drawn anywhere in the component (it portals out).
export function usePhotoHover() {
  const [card, setCard] = useState<PhotoCard | null>(null);
  const at = useRef<At>({ x: 0, y: 0 });
  const el = useRef<HTMLDivElement | null>(null);
  const shown = useRef<string | null>(null);
  const hide = () => {
    if (shown.current === null) return;
    shown.current = null;
    setCard(null);
  };
  const show = (c: PhotoCard, e: PointerEvent) => {
    if (e.pointerType === 'touch' || e.buttons) return; // not while dragging, nor for a tap
    at.current = { x: e.clientX, y: e.clientY };
    if (shown.current !== c.key) {
      shown.current = c.key;
      setCard(c);
    } else if (el.current) place(el.current, at.current);
  };
  useEffect(() => {
    if (!card) return;
    window.addEventListener('scroll', hide, true); // the page moved out from under the pointer
    window.addEventListener('blur', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, [card]);
  const bind = (c: PhotoCard) => ({
    onPointerEnter: (e: PointerEvent) => show(c, e),
    onPointerMove: (e: PointerEvent) => show(c, e),
    onPointerLeave: hide,
    onPointerDown: hide,
  });
  return { bind, card: card ? createPortal(<HoverCard c={card} at={at} el={el} />, document.body) : null };
}

// Above and to the right of the pointer, the way a chart's tooltip sits; flipped where it wouldn't fit.
function place(el: HTMLElement, { x, y }: At) {
  const w = el.offsetWidth, h = el.offsetHeight, gap = 14, edge = 8;
  const left = x + gap + w > window.innerWidth - edge ? Math.max(edge, x - gap - w) : x + gap;
  const top = y - gap - h < edge ? Math.min(window.innerHeight - h - edge, y + gap) : y - gap - h;
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function HoverCard({ c, at, el }: { c: PhotoCard; at: MutableRefObject<At>; el: MutableRefObject<HTMLDivElement | null> }) {
  const th = useThumbs(c.photos.slice(0, c.pair ? 2 : 4), 360);
  useLayoutEffect(() => { if (el.current) place(el.current, at.current); }); // and again as pictures arrive and it changes size
  const pic = (r: number) => (th.get(r) ? <img src={th.get(r)} alt="" draggable={false} /> : null);
  const pictured = c.photos.filter((r) => !th.has(r) || th.get(r)); // a record with no picture (a check-in) is left out
  const big = pictured[Math.floor((pictured.length - 1) / 2)]; // from the middle: there by then, not the way there
  const shown = big === undefined ? [] : [big, ...pictured.filter((r) => r !== big).slice(0, 2)];
  return (
    <div ref={el} className={`photo-hover ${c.pair ? 'pair' : ''}`} role="status" data-testid="photo-hover">
      {c.pair ? (
        <div className="photo-hover-pair">
          {c.pair.slice(0, 2).map(([label, where, flag], i) => (
            <div key={i} className="photo-hover-end">
              <div className="photo-hover-pic" data-testid="photo-hover-pic">{c.photos[i] !== undefined && pic(c.photos[i])}</div>
              <em>{label}</em><b className="truncate">{flag && <span className="photo-hover-flag">{flag}</span>}{where}</b>
            </div>
          ))}
        </div>
      ) : shown.length > 0 && (
        <div className={`photo-hover-pics n${shown.length}`}>
          {shown.map((r) => (
            <div key={r} className="photo-hover-pic" data-testid="photo-hover-pic">{pic(r)}</div>
          ))}
        </div>
      )}
      <div className="photo-hover-text">
        {c.title && <b className="photo-hover-title">{c.flag && <span className="photo-hover-flag">{c.flag}</span>}{c.title}</b>}
        {c.rows && c.rows.length > 0 && (
          <div className="photo-hover-rows">{c.rows.map(([v, l], i) => <span key={i}>{i > 0 && <i> · </i>}<b>{v}</b>{l ? ` ${l}` : ''}</span>)}</div>
        )}
        {c.sub && <div className="photo-hover-sub">{c.sub}</div>}
        {c.hint && <div className="photo-hover-hint">{c.hint}</div>}
      </div>
    </div>
  );
}

// Up to n of these, spread from first to last.
export const spreadOf = <T,>(xs: T[], n: number): T[] => (xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]));
