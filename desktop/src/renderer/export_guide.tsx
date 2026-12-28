// How to ask a service for your data, one step at a time (shared/guides.ts), each with a picture of what to press: a piece
// of the page itself (guide_pictures, copied beside the bundle by build.mjs), or one drawn. A panel that floats beside your browser while you do it (main export_guide.ts), from Open the Export Page
// until you say you've asked.

import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BY_ID } from '../shared/catalog.ts';
import { type GuidePicture, guideFor, type GuideStep, type PageShot } from '../shared/guides.ts';
import { api } from './api.ts';
import { Glyph, SourceIcon } from './icons.tsx';
import { Button } from './ui.tsx';

// The step itself: its picture, what to do, and what to tick there.
function GuideStepView({ id, step }: { id: string; step: GuideStep }) {
  const [ticked, setTicked] = useState<string[]>([]);
  return (
    <div className="gd-step" key={step.title}>
      <b className="gd-title">{step.title}</b>
      <p>{step.text}</p>
      {typeof step.picture === 'string' ? <Picture of={step.picture} id={id} /> : <Shot of={step.picture} />}
      {step.ticks && (
        <div className="gd-ticks">
          {step.ticks.map((t) => {
            const on = ticked.includes(t);
            return (
              <button key={t} type="button" role="checkbox" aria-checked={on} className={on ? 'on' : ''} onClick={() => setTicked(on ? ticked.filter((x) => x !== t) : [...ticked, t])}>
                <i>{on && <Glyph name="check" size={9} strokeWidth={3.4} />}</i>{t}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// The panel: the step, Back and Next, and at the end that it's been asked for, in the words of its page in Homecoming.
// free: what this Mac has, in bytes.
export function GuidePanel({ id, free, accent }: { id: string; free?: number; accent?: string }) {
  const g = guideFor(id, free)!;
  const [at, setAt] = useState(0);
  const last = at === g.steps.length - 1;
  // Its pictures are there before their step is.
  useEffect(() => g.steps.forEach(({ picture: p }) => typeof p === 'object' && [p.file, p.then].forEach((f) => f && (new Image().src = shotUrl(f)))), []);
  // As tall as its step.
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [head, body, foot] = [...panel.current!.children] as HTMLElement[];
    const shot = new ResizeObserver(fit);
    let was = 0;
    function fit() {
      const h = head.offsetHeight + (body.firstElementChild as HTMLElement).offsetHeight + foot.offsetHeight + 4;
      if (h !== was) void api.guide('fit', id, (was = h));
    }
    fit();
    shot.observe(body.firstElementChild!); // taller once its picture is in
    return () => shot.disconnect();
  }, [at]);
  return (
    <div className="gd-panel" ref={panel} data-testid="guide-panel" style={accent ? ({ '--accent': accent } as CSSProperties) : undefined}>
      <header>
        <SourceIcon id={id} size={22} />
        <b>{BY_ID[id]?.name}</b>
        <span data-testid="guide-count">{at + 1} of {g.steps.length}</span>
        <button type="button" onClick={() => window.close()} aria-label="Close"><Glyph name="xmark" size={10} /></button>
      </header>
      <div className="gd-body"><GuideStepView key={at} id={id} step={g.steps[at]} /></div>
      <footer>
        <Button onClick={() => setAt(at - 1)} disabled={!at} testAction="guide-back">Back</Button>
        {last ? <Button kind="primary" onClick={() => void api.guide('asked', id)} testAction="guide-asked">I’ve Requested It</Button>
          : <Button kind="primary" onClick={() => setAt(at + 1)} testAction="guide-next">Next</Button>}
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------- pictures

const shotUrl = (file: string) => `guide_pictures/${file}.png`;
// A piece of the page as it is, with what to click ringed; and as it is once clicked, when that shows.
const Shot = ({ of: { file, then, ring: [left, top, width, height] } }: { of: PageShot }) => (
  <div className="gp-shot" data-testid="guide-shot" aria-hidden>
    {[file, then].map((f, i) => f && <img key={f} src={shotUrl(f)} alt="" className={i ? 'then' : ''} />)}
    <span className="gp-aim" style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }} />
  </div>
);

// A piece of the page, drawn plainly: what to press has a ring round it.
const Win = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`gp ${className}`} aria-hidden><div className="gp-bar"><u /><u /><u /><em /></div><div className="gp-page">{children}</div></div>
);

function Picture({ of, id }: { of: GuidePicture; id: string }) {
  switch (of) {
    case 'account': return (
      <Win className="gp-account"><SourceIcon id={id} size={24} /><div className="gp-lines"><em /><em /></div><span className="gp-you ring"><Glyph name="person" size={17} /></span></Win>
    );
    case 'meta-create': return (
      <Win><div className="gp-head"><span className="gp-strong">Export your information</span></div><span className="gp-go wide ring">Create export</span></Win>
    );
    case 'meta-device': return (
      <Win><div className="gp-pop ring"><span>Export to device</span><Glyph name="chevronRight" size={9} /></div><div className="gp-pop faint"><span>Export to external service</span><Glyph name="chevronRight" size={9} /></div></Win>
    );
    case 'meta-options': return (
      <Win><div className="gp-pop"><span>Date range</span><b>All time</b></div><div className="gp-pop"><span>Format</span><b>JSON</b></div><div className="gp-pop"><span>Media quality</span><b>Higher quality</b></div></Win>
    );
    case 'meta-start': return <Win><div className="gp-pop"><span>Notify</span><b className="plain">Your email</b></div><span className="gp-go wide ring">Start export</span></Win>;
  }
}

// How an account comes home, the same for all of them: four stops, and a parcel going round them.
export const TheLoop = ({ id }: { id: string }) => (
  <div className="loop" data-testid="the-loop" aria-hidden>
    <div className="loop-line"><i /><span className="loop-parcel"><SourceIcon id={id} size={20} /></span></div>
    {[['bubble', 'Ask'], ['clock', 'Wait'], ['download', 'Download'], ['house', 'Home']].map(([g, word]) => <span key={g} className="loop-stop"><i className="loop-mark"><Glyph name={g} size={17} /></i>{word}</span>)}
  </div>
);
