// Controls drawn to look and move like AppKit's: push buttons, switches, the spoked spinner, grouped forms,
// sheets. Animations go through the View Transitions API and respect Reduce Motion.

import { type KeyboardEvent as ReactKeyboardEvent, createContext, type CSSProperties, type ReactNode, useContext, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Glyph } from './icons.tsx';

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let transitioning = false;
let moving: Promise<unknown> = Promise.resolve();
// Once nothing on the page is mid-move (what appears during one is drawn under it).
export const settled = () => moving;

// Runs a state change as an animated view transition: named elements (rows, the detail pane, assistant
// pages) morph from where they were to where they are. direction picks the assistant's slide.
// direction: a page slide ('forward', 'back'), 'move' for things moving within a page (the page itself stays put), or
// 'zoom' for an element growing into the page it opens (Explore's tiles; styles.css names the pair), or 'visit' for one of
// Home's finds flying to its tile on Explore's home. Resolves once it's done.
export const canAnimate = () => 'startViewTransition' in document && !reducedMotion() && document.visibilityState === 'visible';
export function animate(change: () => void, direction?: 'forward' | 'back' | 'move' | 'zoom' | 'visit' | 'reorder'): Promise<void> {
  const doc = document as Document & { startViewTransition(cb: () => void): Move };
  if (!canAnimate() || transitioning) {
    change();
    return Promise.resolve();
  }
  document.documentElement.dataset.nav = direction ?? 'none';
  transitioning = true;
  const mine = ++latest;
  const t = doc.startViewTransition(() => flushSync(change));
  const unpress = document.querySelector('.assistant') ? pressThrough(t) : () => {};
  t.ready.catch(() => {}); // another began first
  const over = t.finished.finally(() => {
    unpress();
    done(mine);
  });
  moving = over;
  return over;
}
let latest = 0;
// A page mid-move can't be pressed: the move is drawn over it, so a click made during one lands on the whole document. In the
// Setup Assistant a press ends the move and then counts, where it was made; so does one a move began under (something new was
// read while the button was held), if it's still the same page. The second half of a double click isn't another press.
type Move = { ready: Promise<void>; finished: Promise<void>; skipTransition(): void };
const pageNow = () => document.querySelector<HTMLElement>('.assistant')?.dataset.step;
const last = { at: -1000, before: -1000, on: undefined as string | undefined, during: false };
const second = () => last.at - last.before < 300;
if (typeof window !== 'undefined') {
  addEventListener('pointerdown', (e) => Object.assign(last, { before: last.at, at: e.timeStamp, on: pageNow(), during: false }), { capture: true });
  addEventListener('click', (e) => {
    const { on, during } = last;
    if (e.target !== document.documentElement || second() || !(during || on)) return;
    void moving.then(() => { if (during || on === pageNow()) pressAt(e.clientX, e.clientY); });
  }, { capture: true });
}
function pressThrough(t: Move): () => void {
  t.ready.catch(() => {}); // ended early: it's there already
  const press = () => {
    if (second()) return;
    last.during = true;
    t.skipTransition();
  };
  addEventListener('pointerdown', press, { capture: true });
  return () => removeEventListener('pointerdown', press, { capture: true });
}
function pressAt(x: number, y: number) {
  let el = document.elementFromPoint(x, y);
  while (el && !(el instanceof HTMLElement)) el = el.parentElement;
  el?.focus();
  el?.click();
}
const done = (mine: number) => {
  if (mine !== latest) return; // another began before this one ended
  transitioning = false;
  delete document.documentElement.dataset.nav;
  delete document.documentElement.dataset.card;
};

// The Setup Assistant moves as one page: what every step has (its picture, title, words, and first card) stays, changing
// into the next step's where it is, while the rest scrolls on, up going forward ('step') and down going back ('unstep').
// 'open' and 'close': the welcome page's first words moving up to make room for the demos, and back. (styles.css, "setup moves")
type Flow = 'step' | 'unstep' | 'open' | 'close';
const KEPT = { 'sa-icon': '.hero > :first-child', 'sa-title': '.hero h1', 'sa-tag': '.hero .welcome-tagline', 'sa-text': '.hero p' };
function keep(how: Flow): () => void {
  const page = document.querySelector('.assistant .page');
  const els = Object.entries(KEPT).map(([name, at]) => [name, page?.querySelector<HTMLElement>(at)] as const);
  if (how === 'step' || how === 'unstep') els.push(['sa-card', page?.querySelector<HTMLElement>('.tour-stage, .group-box')]);
  // Only what's in sight: one scrolled away, or longer than the window, goes with its page.
  const kept = els.filter(([, el]) => {
    const r = el?.getBoundingClientRect();
    return !!r && r.height > 0 && r.bottom > 64 && r.top < innerHeight - 64 && r.height < innerHeight;
  }) as [string, HTMLElement][];
  for (const [name, el] of kept) el.style.viewTransitionName = name;
  return () => kept.forEach(([, el]) => (el.style.viewTransitionName = ''));
}
const tagged = (name: string) => [...document.querySelectorAll<HTMLElement>('.assistant .page [style]')].some((el) => el.style.viewTransitionName === name);
let untag = () => {};
export function flow(change: () => void, how: Flow): void {
  if (!canAnimate()) return change();
  untag(); // one still going: from where it got to
  untag = keep(how);
  const card = tagged('sa-card');
  document.documentElement.dataset.nav = how;
  delete document.documentElement.dataset.card;
  transitioning = true;
  const mine = ++latest;
  const t = (document as Document & { startViewTransition(cb: () => void): Move }).startViewTransition(() => {
    untag();
    flushSync(change);
    untag = keep(how);
    // Only one of the two has a card: it goes, or comes, as itself, with no frame left standing where it was.
    if (tagged('sa-card') !== card) document.documentElement.dataset.card = 'alone';
  });
  const over = pressThrough(t);
  moving = t.finished.finally(() => {
    over();
    if (mine === latest) untag();
    done(mine);
  });
}

// The mark on everything AI does (a four-pointed sparkle in a blue-to-pink gradient), so it's never mistaken for
// the app doing something by itself.
export function AiMark({ size = 13, className = '' }: { size?: number; className?: string }) {
  const id = useId();
  return (
    <svg className={`ai-mark ${className}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4f8ef7" /><stop offset="0.55" stopColor="#9b6cf6" /><stop offset="1" stopColor="#ee6aa7" /></linearGradient></defs>
      <path d="M12 1.6c.6 5 3.2 9.2 10.4 10.4-7.2 1.2-9.8 5.4-10.4 10.4-.6-5-3.2-9.2-10.4-10.4C8.8 10.8 11.4 6.6 12 1.6Z" fill={`url(#${id})`} />
    </svg>
  );
}

export function Button({ children, kind = 'default', size = 'regular', onClick, disabled, type = 'button', testAction, title, ariaLabel, className = '', ai }: {
  children: ReactNode; kind?: 'primary' | 'default' | 'plain' | 'destructive'; size?: 'regular' | 'large' | 'small';
  onClick?: (e?: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; type?: 'button' | 'submit'; testAction?: string; title?: string; ariaLabel?: string; className?: string;
  ai?: boolean; // done by AI: the sparkle, and a gradient when it's the primary button
}) {
  return (
    <button type={type} className={`btn btn-${kind} btn-${size} ${ai ? 'btn-ai' : ''} ${className}`} onClick={onClick} disabled={disabled} data-action={testAction} title={title} aria-label={ariaLabel}>
      {ai && <AiMark size={size === 'small' ? 11 : 13} />}
      {children}
    </button>
  );
}

// Read-only mode (UMP_READONLY, not the demo): main saves no setting, so every switch and picker says so and stays put.
export const ReadOnly = createContext<string | null>(null); // the note to show, when locked
export const useReadOnly = () => useContext(ReadOnly);

// anyway: one read-only mode still lets change (turning AI on, for Ask).
export function Toggle({ checked, onChange, label, testId, anyway }: { checked: boolean; onChange: (v: boolean) => void; label?: string; testId?: string; anyway?: boolean }) {
  // Flip at once; the saved value catches up a moment later.
  const [on, setOn] = useState(checked);
  useEffect(() => setOn(checked), [checked]);
  const locked = useReadOnly();
  const off = !!locked && !anyway;
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} data-testid={testId} disabled={off} title={off ? locked! : undefined}
      className={`switch ${on ? 'on' : ''}`} style={off ? { opacity: 0.45 } : undefined} onClick={() => { setOn(!on); onChange(!on); }}>
      <span className="knob" />
    </button>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <span className="spinner" style={{ width: size, height: size }} role="progressbar" aria-label="Working">
      {Array.from({ length: 8 }, (_, i) => <i key={i} style={{ transform: `rotate(${i * 45}deg)`, animationDelay: `${(i - 8) * 0.1}s` }} />)}
    </span>
  );
}

// A checkmark that draws itself the first time it appears.
export function Checkmark({ size = 18, color = 'var(--green)' }: { size?: number; color?: string }) {
  return (
    <svg className="checkmark" width={size} height={size} viewBox="0 0 24 24" aria-label="Done">
      <circle cx="12" cy="12" r="11" fill={color} />
      <path d="m7 12.4 3.3 3.3L17.2 8.8" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Needs you (orange), whatever its stage; otherwise its stage: collected, under way, not started, not collected.
export function StatusGlyph({ section, needsYou, size = 16 }: { section: string; needsYou?: boolean; size?: number }) {
  if (needsYou) return <span className="status-dot needs" style={{ width: size * 0.55, height: size * 0.55 }} aria-label="Needs you" />;
  if (section === 'done') return <Checkmark size={size} />;
  if (section === 'working') return <Spinner size={size - 2} />;
  if (section === 'todo') return <span className="status-dot todo" style={{ width: size * 0.55, height: size * 0.55 }} aria-label="To do" />;
  return <span className="status-dot off" style={{ width: size * 0.55, height: size * 0.55 }} aria-label="Not available" />;
}

export function ProgressRing({ value, size = 96, stroke = 9, children }: { value: number; size?: number; stroke?: number; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  // Animate from 0 on first paint, then follow the value.
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(Math.max(0, Math.min(1, value))));
    return () => cancelAnimationFrame(t);
  }, [value]);
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" strokeWidth={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-fill" strokeWidth={stroke} fill="none"
          strokeDasharray={c} strokeDashoffset={c * (1 - shown)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <div className="ring-label">{children}</div>
    </div>
  );
}

export function ProgressBar({ value, small }: { value?: number; small?: boolean }) {
  return (
    <div className={`bar ${value === undefined ? 'indeterminate' : ''} ${small ? 'small' : ''}`} role="progressbar"
      aria-valuenow={value === undefined ? undefined : Math.round(value * 100)}>
      <div style={value !== undefined ? { width: `${Math.max(0, Math.min(1, value)) * 100}%` } : undefined} />
    </div>
  );
}

// The inset grouped box of System Settings.
// why: what it's for, in an (i) beside its title.
export function Group({ title, why, footer, children, testId }: { title?: string; why?: string; footer?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="group" data-testid={testId}>
      {title && <h3 className="group-title">{title}{why && <Hint words={why} label={`About ${title}`} />}</h3>}
      <div className="group-box">{children}</div>
      {footer && <div className="group-footer">{footer}</div>}
    </section>
  );
}

// A row that opens something, from the keyboard too: Return or Space opens it, and the arrows go to the next one.
export const rowKeys = (open: () => void) => ({
  role: 'button', tabIndex: 0,
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return; // a button or a menu on the row has its own
    const to = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.key === 'ArrowUp' ? e.currentTarget.previousElementSibling : null;
    if (e.key === 'Enter' || e.key === ' ') open();
    else if (to instanceof HTMLElement) to.focus();
    else return;
    e.preventDefault();
  },
});

export function GroupRow({ icon, title, subtitle, trailing, onClick, testId, selected, style, chevron = true }: {
  icon?: ReactNode; title: ReactNode; subtitle?: ReactNode; trailing?: ReactNode; onClick?: () => void; testId?: string; selected?: boolean; style?: CSSProperties;
  chevron?: boolean; // a row that picks rather than opens has none
}) {
  return (
    <div className={`grow ${onClick ? 'clickable' : ''} ${selected ? 'selected' : ''}`} onClick={onClick} {...(onClick && rowKeys(onClick))} data-testid={testId} style={style}>
      {icon && <div className="grow-icon">{icon}</div>}
      <div className="grow-main">
        <div className="grow-title">{title}</div>
        {subtitle && <div className="grow-sub">{subtitle}</div>}
      </div>
      {trailing !== undefined && <div className="grow-trailing">{trailing}</div>}
      {onClick && chevron && <Glyph name="chevronRight" size={12} className="grow-chevron" strokeWidth={2.2} />}
    </div>
  );
}

// Sheets open now, oldest first: Escape closes only the one on top (a record opened from a list of them goes back
// to the list).
const openSheets: object[] = [];
export const sheetOpen = () => openSheets.length > 0;

// A page's Back from the keyboard: ⌘[, and Esc when no sheet is open and you aren't typing. null: nowhere to go back to.
export function useBackKeys(back: (() => void) | null) {
  const now = useRef(back);
  now.current = back;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!now.current || sheetOpen()) return;
      const typing = !!(e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]');
      if ((e.metaKey && e.key === '[') || (e.key === 'Escape' && !typing && !e.metaKey && !e.altKey)) {
        e.preventDefault();
        now.current();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
}

// A page back where it was scrolled to. It can still be growing as it comes back (a chart measures its width first), so
// this tries again for a moment, until it fits or you scroll yourself. Returns how to stop.
export function scrollBack(el: HTMLElement, want: number, keep: (at: number) => void): (() => void) | undefined {
  el.scrollTop = want;
  if (el.scrollTop >= want - 1) return;
  let tries = 0, raf = 0;
  const stop = () => cancelAnimationFrame(raf);
  const again = () => {
    el.scrollTop = want;
    keep(want);
    if (el.scrollTop < want - 1 && ++tries < 40) raf = requestAnimationFrame(again);
  };
  raf = requestAnimationFrame(again);
  el.addEventListener('wheel', stop, { once: true, passive: true });
  return () => {
    stop();
    el.removeEventListener('wheel', stop);
  };
}

// A window-modal sheet that drops from the top of the window, like AppKit's.
// The keyboard goes into it, stays in it, and goes back to what opened it.
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]';
export function Sheet({ children, onClose, testId, width = 460 }: { children: ReactNode; onClose: () => void; testId?: string; width?: number }) {
  const me = useRef({});
  const box = useRef<HTMLDivElement>(null);
  const [from] = useState(() => document.activeElement); // before a field in it takes the focus as it opens
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
    return () => {
      if (from instanceof HTMLElement && from.isConnected && (!document.activeElement || document.activeElement === document.body)) from.focus({ preventScroll: true });
    };
  }, []);
  const tab = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
    const at = document.activeElement as HTMLElement;
    const wrap = e.shiftKey ? at === all[0] || at === box.current : at === all[all.length - 1] || !all.length;
    if (!wrap) return;
    e.preventDefault();
    (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
  };
  const since = useRef(performance.now()); // just opened, the second click of the double click that opened it doesn't close it
  useEffect(() => {
    const token = me.current;
    openSheets.push(token);
    return () => {
      openSheets.splice(openSheets.indexOf(token), 1);
    };
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || openSheets[openSheets.length - 1] !== me.current) return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onMouseDown={() => performance.now() - since.current > 400 && onClose()}>
      <div className="sheet" ref={box} tabIndex={-1} style={{ width }} onMouseDown={(e) => e.stopPropagation()} onKeyDown={tab} data-testid={testId} role="dialog" aria-modal>{children}</div>
    </div>
  );
}

// The top of a setup or tutorial page: its picture, title, and what it's for.
export function Hero({ icon, title, badge, children }: { icon: ReactNode; title: string; badge?: string; children?: ReactNode }) {
  return (
    <div className="hero">
      {icon}
      <h1>{title}</h1>
      {badge && <span className="hero-badge">{badge}</span>}
      {children && <p>{children}</p>}
    </div>
  );
}

export function Banner({ kind, children }: { kind: 'warning' | 'info' | 'error'; children: ReactNode }) {
  return (
    <div className={`banner banner-${kind}`}>
      <Glyph name={kind === 'info' ? 'info' : 'warning'} size={15} />
      <div>{children}</div>
    </div>
  );
}

// An (i) with one line beside it while the pointer's over it, or it's focused (a click, or Tab).
export function Hint({ words, label }: { words: string; label: string }) {
  const id = useId();
  return (
    <span className="hint" data-testid="hint">
      <button type="button" className="info-btn" aria-label={label} aria-describedby={id} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur(); } }}><Glyph name="info" size={12} /></button>
      <span className="hint-words" role="tooltip" id={id}>{words}</span>
    </span>
  );
}

// An (i) beside a name, that opens a few words about it, under it, with an arrow to the button. within: the box it opens
// across (positioned: the pop-up is as wide as it, less a margin). Escape or a click elsewhere closes it.
export function InfoButton({ label, testId, popTestId, within, children }: { label: string; testId?: string; popTestId?: string; within: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation(); // the words only, not the page they're on
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  const toggle = () => {
    const b = button.current;
    if (b) setAt(b.getBoundingClientRect().left + b.offsetWidth / 2 - (b.closest(within)?.getBoundingClientRect().left ?? 0));
    setOpen(!open);
  };
  return (
    <>
      <button ref={button} type="button" className="info-btn no-drag" onClick={toggle} aria-expanded={open} aria-label={label} title={open ? undefined : label} data-testid={testId}>
        <Glyph name="info" size={12} />
      </button>
      {open && (
        <div ref={pop} className="info-pop no-drag" role="dialog" aria-label={label} style={{ ['--at' as string]: `${at}px` }} data-testid={popTestId}>
          {children}
        </div>
      )}
    </>
  );
}
