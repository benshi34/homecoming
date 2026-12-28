// An achievement, unlocked: its medal, what it's called and a line about it (shared/achievements.ts). One or two
// slide in at the top of the window, out of the way, and go by themselves. Several at once (the first time there's a
// library, or a big export) are a sheet: all the medals, then a card each. Each is shown once; Collected's medals open
// their cards again.

import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { type Award, newAwards, QUIPS, quipKey } from '../shared/achievements.ts';
import { achievements, type Achievements, collectionKey, type CollectionStats, METALS, TIERS } from '../shared/collection.ts';
import { count } from '../shared/format.ts';
import type { Snapshot } from '../shared/types.ts';
import { api } from './api.ts';
import { confetti } from './celebrate.tsx';
import { Glyph } from './icons.tsx';
import { Button, reducedMotion, Sheet, sheetOpen } from './ui.tsx';

const MANY = 3; // this many cards or more at once: the sheet
const STAYS_MS = 10_000; // the popup: long enough to read it twice
const CALM_MS = 1200; // nothing else going on for this long, first

// A tier's medal: its metal, the glyph of what it's for, a shine now and then; sparkles on the diamonds.
export function Medal({ metal, glyph, i = 0, size = 62 }: { metal: string | null; glyph: string; i?: number; size?: number }) {
  return (
    <span className={`medal ${metal ?? 'none'}`} style={{ '--i': i, '--size': `${size}px` } as CSSProperties} aria-hidden>
      <span className="medal-face"><Glyph name={metal ? glyph : 'lock'} size={size * 0.36} strokeWidth={2.2} /></span>
      {metal && <span className="medal-shine" />}
      {(metal === 'diamond' || metal === 'diamondplus') && <i className="spark s1" />}
      {metal === 'diamondplus' && <><i className="spark s2" /><i className="spark s3" /></>}
    </span>
  );
}

const metalOf = (tier: number | null) => (tier === null ? 'ribbon' : METALS[tier]);
const wonFor = (a: Award, tier: number | null) => (tier === null ? a.detail : `${TIERS[tier]} · ${a.takes[tier]}`);

// Its card: the medal, turning as it lands, and what's said about it. A medal's lower tiers have cards too: their medals
// are along the bottom.
function AwardCard({ a }: { a: Award }) {
  const [tier, setTier] = useState(a.tier);
  const q = QUIPS[quipKey(a, tier)];
  const metal = metalOf(tier);
  return (
    <div className={`award ${metal}`} data-testid="award" data-award={quipKey(a, tier)}>
      <div className="award-stage" key={tier}><span className="award-rays" /><span className="award-coin"><Medal metal={metal} glyph={a.glyph} size={112} /></span></div>
      <span className={`award-kicker ${metal}`}>{a.fresh.includes(quipKey(a, tier)) ? 'New achievement!' : 'Achievement'}</span>
      <h2>{q.name}</h2>
      <span className="award-for">{wonFor(a, tier)}</span>
      <p className="award-line">{q.line}</p>
      {a.tier !== null && (
        <div className="award-tiers">
          {TIERS.map((name, k) => (
            <button key={name} type="button" disabled={k > a.tier!} aria-pressed={k === tier} aria-label={name} title={`${name} · ${a.takes[k]}`} data-testid={`award-tier-${k}`} onClick={() => setTier(k)}>
              <Medal metal={k > a.tier! ? null : METALS[k]} glyph={a.glyph} i={k} size={24} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// One of yours, opened from Collected.
export function AwardSheet({ a, onClose }: { a: Award; onClose: () => void }) {
  return (
    <Sheet onClose={onClose} testId="award-sheet" width={420}>
      <AwardCard a={a} />
      <div className="sheet-actions"><Button kind="primary" onClick={onClose} testAction="award-done">Done</Button></div>
    </Sheet>
  );
}

// Several at once: every medal, then a card each.
function Haul({ awards, first, onClose }: { awards: Award[]; first: boolean; onClose: () => void }) {
  const [at, setAt] = useState(-1);
  const n = awards.reduce((t, a) => t + a.fresh.length, 0);
  const last = at === awards.length - 1;
  const next = () => (last ? onClose() : setAt(at + 1));
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (reducedMotion() || !canvas.current) return;
    return confetti(canvas.current, at < 0 ? 220 : 40, at >= 0);
  }, [at]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && !last) setAt(at + 1);
      else if (e.key === 'ArrowLeft' && at >= 0) setAt(at - 1);
      else if (e.key === 'Enter' && !(e.target as HTMLElement).closest?.('button')) next();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  return (
    <>
      <Sheet onClose={onClose} testId="haul" width={460}>
        {at < 0 ? (
          <div className="haul" data-testid="haul-cover">
            <h2>{count(n)} Achievements Unlocked</h2>
            <p>{first ? 'You did all of this before you got here, and nobody gave you a single medal. We’ve fixed that.' : 'All at once! We had to go and get the big box of medals.'}</p>
            <div className="haul-medals">
              {awards.map((a, i) => (
                <button key={a.id} type="button" style={{ '--i': i } as CSSProperties} onClick={() => setAt(i)} data-testid={`haul-${a.id}`} aria-label={QUIPS[quipKey(a)].name} title={QUIPS[quipKey(a)].name}>
                  <Medal metal={metalOf(a.tier)} glyph={a.glyph} i={i} size={58} />
                </button>
              ))}
            </div>
          </div>
        ) : <AwardCard key={awards[at].id} a={awards[at]} />}
        <div className="sheet-actions stay haul-actions">
          {at < 0 ? <small>They’re kept in Sources, under Collected.</small> : (
            <span className="haul-at">
              <button type="button" aria-label="Back" data-action="haul-back" onClick={() => setAt(at - 1)}><Glyph name="chevronLeft" size={12} /></button>
              <span data-testid="haul-at">{at + 1} of {awards.length}</span>
            </span>
          )}
          {!last && <Button onClick={onClose} testAction="haul-skip">Skip</Button>}
          <Button kind="primary" onClick={next} testAction="haul-next">{at < 0 ? 'Collect Them' : last ? 'Done' : 'Next'}</Button>
        </div>
      </Sheet>
      <div className="celebrate"><canvas ref={canvas} className="confetti" aria-hidden /></div>
    </>
  );
}

// One, at the top of the window. Nothing under it is held up: it takes no focus, and goes by itself, though not while the
// pointer's over it or the window can't be seen.
function Popup({ a, onClose }: { a: Award; onClose: () => void }) {
  const q = QUIPS[quipKey(a)];
  const metal = metalOf(a.tier);
  const over = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    let left = STAYS_MS;
    const t = setInterval(() => {
      if (!over.current && document.visibilityState === 'visible') left -= 250;
      if (left <= 0) setLeaving(true);
    }, 250);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => close.current(), 260);
    return () => clearTimeout(t);
  }, [leaving]);
  return (
    <div className={`award-pop ${metal} ${leaving ? 'leaving' : ''}`} role="status" data-testid="unlock" data-award={quipKey(a)} onPointerEnter={() => (over.current = true)} onPointerLeave={() => (over.current = false)}>
      <span className="award-coin"><Medal metal={metal} glyph={a.glyph} size={72} /></span>
      <div className="award-pop-words">
        <span className={`award-kicker ${metal}`}>New achievement!</span>
        <b>{q.name}</b>
        <span className="award-for">{wonFor(a, a.tier)}</span>
        <p className="award-line">{q.line}</p>
      </div>
      <button type="button" className="award-pop-close" aria-label="Close" data-action="unlock-close" onClick={() => setLeaving(true)}><Glyph name="xmark" size={11} /></button>
    </div>
  );
}

const typing = () => !!document.activeElement?.closest('input, textarea, [contenteditable=true]');

// Watches for them: what's yours, worked out again whenever the library changes and nothing's being read, less what
// you've been shown. home: on Home or Sources, where several at once can take over the window. hold: not now.
export function Unlocks({ snap, home, hold }: { snap: Snapshot; home: boolean; hold: boolean }) {
  const [won, setWon] = useState<Achievements | null>(null);
  const [shown, setShown] = useState<string[]>([]); // in this window: what's kept follows a moment later
  const [showing, setShowing] = useState<{ awards: Award[]; first: boolean } | null>(null);
  const now = useRef(snap);
  now.current = snap;
  const off = !snap.unlocks || hold || snap.loaded === false;
  const key = off || snap.jobs.some((j) => j.state === 'running') ? null : collectionKey(snap.sources);
  useEffect(() => {
    if (!key) return; // nothing collected yet, or not now
    let live = true;
    const t = setTimeout(() => void api.action('*', 'collection', { fresh: true }).then((r) => {
      if (live && r.ok) setWon(achievements(now.current.sources, r.data as CollectionStats, now.current.summary.records));
    }), 500);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);

  const seen = useMemo(() => new Set([...(snap.settings.unlocked ?? []), ...shown]), [snap.settings.unlocked, shown]);
  const fresh = useMemo(() => (won ? newAwards(won, seen) : []), [won, seen]);
  useEffect(() => {
    if (off || showing || !fresh.length) return;
    const many = fresh.length >= MANY;
    let calm = 0;
    const t = setInterval(() => {
      const busy = sheetOpen() || !!document.querySelector('.celebrate') || document.visibilityState !== 'visible' || (many && (!home || typing()));
      calm = busy ? 0 : calm + 200;
      if (calm < CALM_MS) return;
      const awards = many ? fresh : fresh.slice(-1);
      const ids = awards.flatMap((a) => a.fresh);
      setShowing({ awards, first: !seen.size });
      setShown((s) => [...s, ...ids]);
      void api.settings({ unlocked: ids });
    }, 200);
    return () => clearInterval(t);
  }, [off, showing, fresh, home]);
  useEffect(() => void (hold && setShowing(null)), [hold]);

  if (!showing || hold) return null;
  const close = () => setShowing(null);
  return showing.awards.length >= MANY ? <Haul awards={showing.awards} first={showing.first} onClose={close} /> : <Popup key={quipKey(showing.awards[0])} a={showing.awards[0]} onClose={close} />;
}
