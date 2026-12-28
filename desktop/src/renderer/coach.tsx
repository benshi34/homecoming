// Labels on the real window, one part at a time: the rest dims, a light glides to the part, and a small card beside it
// says what it is. Some are only to read, with Next. The others are yours to do, in the window itself: only the part to
// press is let through, and it goes on by itself once you have; gone to another page meanwhile, it leads back. Esc, or the card's close button, puts it away for now.

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Glyph } from './icons.tsx';
import { Button, reducedMotion, sheetOpen } from './ui.tsx';

export interface Mark {
  id: string;
  part: string; // of the whole: its dots count the marks of one
  at: string; // what it's about (a selector): the light covers all it finds
  side: 'right' | 'below';
  icon: ReactNode;
  title: string;
  text: ReactNode;
  picture?: ReactNode;
  extra?: ReactNode; // under the words: another way
  round?: number; // the light's corners
  before?: () => void; // the page it's on, opened first
  skip?: () => boolean; // there's nothing to say or do here
  // Yours to do. until: whether it's done; without one, it is once pressed.
  press?: { on?: string; pad?: number; until?: () => boolean }; // on: what to press, where that's only some of `at`, and how far round it counts
}
interface Box { x: number; y: number; w: number; h: number }

const WIDTH = 316, GAP = 16, EDGE = 14;
const boxOf = (at: string): Box | null => {
  const rs = [...document.querySelectorAll(at)].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  if (!rs.length) return null;
  const x = Math.min(...rs.map((r) => r.left)), y = Math.min(...rs.map((r) => r.top));
  // Only what's in sight: one longer than the window is lit down to its edge.
  return { x, y, w: Math.max(...rs.map((r) => r.right)) - x, h: Math.min(innerHeight - 8, Math.max(...rs.map((r) => r.bottom))) - y };
};
const same = (a: Box | null, b: Box | null) => a === b || (!!a && !!b && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 0.5);
const wider = (b: Box | null, by = 0) => b && { x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by };
const over = (m: Mark) => !!m.skip?.() || !!m.press?.until?.();
const after = (marks: Mark[], from: number) => {
  let i = from;
  while (i < marks.length && over(marks[i])) i++;
  return i;
};

// start: the part it begins with. onMark: the one it's on now.
export function CoachMarks({ marks, start, onMark, onDone, onClose }: { marks: Mark[]; start: string; onMark: (m: Mark) => void; onDone: () => void; onClose: () => void }) {
  const [i, setI] = useState(() => Math.min(marks.length - 1, after(marks, marks.findIndex((m) => m.part === start))));
  const m = marks[i];
  const [box, setBox] = useState<Box | null>(null);
  const [hole, setHole] = useState<Box | null>(null); // what's to press, let through
  const [looked, setLooked] = useState(false); // for this one: its part is found, or isn't here
  const card = useRef<HTMLDivElement>(null);
  const gone = useRef(new Set<string>()); // through already: still among the dots
  const [height, setHeight] = useState(260);
  const go = (to: number) => (to < marks.length ? setI(to) : onDone());
  const next = () => go(after(marks, i + 1));
  // Only to one you read: what you've done isn't done again.
  const backTo = marks.findLastIndex((x, k) => k < i && !x.skip?.() && x.part === m.part);
  const back = backTo >= 0 && !marks[backTo].press && !m.press ? () => setI(backTo) : null;
  // What's to press isn't here any more: what leads to it, from the start of its part.
  const lead = () => after(marks, marks.findIndex((x) => x.part === m.part));
  const now = useRef({ m, next, back, lead, onClose });
  now.current = { m, next, back, lead, onClose };

  // The part, followed as the page settles or the window's size changes; and whether what's yours to do is done.
  useEffect(() => {
    onMark(m);
    gone.current.add(m.id);
    setLooked(false);
    setHole(null);
    m.before?.();
    let raf = 0, shown = false, missing = 0;
    const since = performance.now();
    const look = () => {
      const { m: is, next: on } = now.current;
      if (is.press?.until?.()) return on();
      raf = requestAnimationFrame(look);
      // What the last press set off has its moment first: the box it's packed into, or that it's been asked for.
      if (document.querySelector('.celebrate, .qbox-layer')) {
        missing = 0;
        setBox(null);
        setHole(null);
        return setLooked((shown = false));
      }
      if (!shown && performance.now() - since < 100) return;
      const at = boxOf(is.at);
      const to = is.press ? wider(boxOf(is.press.on ?? is.at), is.press.pad) : null;
      missing = to || !is.press ? 0 : missing || performance.now();
      if (missing && performance.now() - missing > 1000) {
        const k = now.current.lead();
        if (k < i) {
          cancelAnimationFrame(raf);
          return setI(k);
        }
      }
      if (!at && !shown && performance.now() - since < 1200) return;
      if (!shown) {
        const el = document.querySelector<HTMLElement>(is.press?.on ?? is.at);
        el?.scrollIntoView({ block: 'nearest' });
        // Return or the space bar presses it, and what's to type is typed there.
        if (is.press) (el?.querySelector<HTMLElement>('input, button') ?? el?.closest<HTMLElement>('button, input, [tabindex]'))?.focus({ preventScroll: true });
      }
      setBox((was) => (same(was, at) ? was : at));
      setHole((was) => (same(was, to) ? was : to));
      if (!shown) setLooked((shown = true));
    };
    raf = requestAnimationFrame(look);
    // Pressed: what it does comes first.
    const pressed = (e: MouseEvent) => {
      const p = now.current.m.press;
      if (p && !p.until && (e.target as Element).closest?.(p.on ?? now.current.m.at)) setTimeout(() => now.current.next());
    };
    window.addEventListener('click', pressed, { capture: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('click', pressed, { capture: true });
    };
  }, [m.id]);
  useLayoutEffect(() => {
    if (card.current) setHeight(card.current.offsetHeight);
  });
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (sheetOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
      const { m: is, next: on, back: to, onClose: close } = now.current;
      const button = !!(e.target as HTMLElement)?.closest?.('.coach button');
      const act = e.key === 'Escape' ? close : is.press || (e.repeat && e.key !== 'Escape') ? null : e.key === 'ArrowRight' || (e.key === 'Enter' && !button) ? on : e.key === 'ArrowLeft' ? to : null;
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      act();
    };
    window.addEventListener('keydown', k, { capture: true });
    return () => window.removeEventListener('keydown', k, { capture: true });
  }, []);
  // The page behind takes no keys while one's only to read.
  const nextButton = useRef<HTMLSpanElement>(null);
  useEffect(() => nextButton.current?.querySelector('button')?.focus({ preventScroll: true }), [m.id]);

  // A row of the sidebar touches the ones above and below it, so its light only goes wider.
  const pad = m.side === 'below' ? 5 : 0;
  const lit = box && { x: box.x - 5, y: box.y - pad, w: box.w + 10, h: box.h + 2 * pad };
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const W = innerWidth, H = innerHeight;
  let at = { x: (W - WIDTH) / 2, y: (H - height) / 2 };
  let arrow: { side: 'right' | 'below' | 'above'; x: number; y: number } | null = null;
  if (lit) {
    const to = m.press ? hole ?? lit : lit; // the arrow is at what to press
    if (m.side === 'below') {
      // Over it when there's no room under it.
      const up = lit.y + lit.h + GAP + height > H - EDGE && lit.y - GAP - height > EDGE;
      at = { x: clamp(to.x + to.w / 2 - WIDTH / 2, EDGE, W - WIDTH - EDGE), y: up ? lit.y - GAP - height : clamp(lit.y + lit.h + GAP, EDGE, H - height - EDGE) };
      arrow = { side: up ? 'above' : 'below', x: clamp(to.x + to.w / 2 - at.x, 24, WIDTH - 24), y: 0 };
    } else {
      at = { x: clamp(lit.x + lit.w + GAP, EDGE, W - WIDTH - EDGE), y: clamp(lit.y + lit.h / 2 - Math.min(height / 2, 120), EDGE + 36, H - height - EDGE) };
      arrow = { side: 'right', x: 0, y: clamp(lit.y + lit.h / 2 - at.y, 24, height - 24) };
    }
  }
  const mine = marks.filter((x) => x.part === m.part && (x === m || gone.current.has(x.id) || !x.skip?.()));
  const lost = !!m.press && looked && !hole; // what to press isn't here
  return (
    <div className={`coach ${reducedMotion() ? 'calm' : ''} ${m.press ? 'yours' : ''}`} data-testid="tour" data-mark={m.id}>
      <div className="coach-block" style={hole ? { clipPath: `path(evenodd, "M0 0H${W}V${H}H0Z M${hole.x} ${hole.y}h${hole.w}v${hole.h}h${-hole.w}Z")` } : undefined}
        onClick={(e) => !m.press && lit && e.clientX > lit.x && e.clientX < lit.x + lit.w && e.clientY > lit.y && e.clientY < lit.y + lit.h && next()} />
      <div className={`coach-light ${lit ? '' : 'none'}`} style={lit ? { left: lit.x, top: lit.y, width: lit.w, height: lit.h, borderRadius: m.round ?? 10 } : { left: W / 2, top: H / 2, width: 0, height: 0 }} />
      {hole && looked && <div className="coach-ring" key={m.id} style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h, borderRadius: m.press?.on ? 8 : m.round ?? 10 }} aria-hidden />}
      <div className={`coach-card ${looked ? 'shown' : ''}`} ref={card} role="dialog" aria-modal={!m.press} aria-label={m.title} style={{ width: WIDTH, transform: `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)` }}>
        {arrow && <i className={`coach-arrow ${arrow.side}`} style={arrow.side === 'right' ? { top: arrow.y } : { left: arrow.x }} />}
        <div className="coach-in" key={m.id}>
          {m.picture && <div className="coach-picture">{m.picture}</div>}
          <div className="coach-words"><b>{m.icon}{m.title}</b><p>{m.text}</p>{m.extra}</div>
          <button type="button" className="coach-close" onClick={onClose} aria-label="Finish Later" title="Finish Later" data-action="coach-close"><Glyph name="xmark" size={9} strokeWidth={2.4} /></button>
        </div>
        <footer>
          {back ? <Button onClick={back} testAction="coach-back">Back</Button> : <span />}
          <span className="dots" aria-hidden>{mine.map((x) => <i key={x.id} className={x === m ? 'on' : ''} />)}</span>
          {!m.press ? <span ref={nextButton}><Button kind="primary" onClick={next} testAction="coach-next">{i === marks.length - 1 ? 'Finish' : 'Next'}</Button></span>
            : lost ? <Button onClick={next} testAction="coach-skip">Skip This Step</Button> : <span />}
        </footer>
      </div>
    </div>
  );
}
