// Home, the window's first page: made to bring you back into your library, with few words and pictures doing the telling.
// A moment from this day in another year; a card for each way in (Ask, Query a Past You, Explore), each with one thing to
// do; a few things to try, ticked as they're done (gone once they all are); and one line on the library. What it shows is
// worked out in shared/home.ts.

import { type ReactNode, useEffect, useState } from 'react';
import { count } from '../shared/format.ts';
import { agoText, askIdea, greeting, momentOf, pastYous, thingsToTry, type TryId } from '../shared/home.ts';
import { type OnThisDay, type People } from '../shared/explore.ts';
import type { Nav } from '../shared/lists.ts';
import { offersMore, progress } from '../shared/progress.ts';
import type { Snapshot } from '../shared/types.ts';
import { NOW } from '../shared/yourself.ts';
import { api } from './api.ts';
import { askWith } from './ask.tsx';
import { ClaudeWork } from './claude_work.tsx';
import { Avatar, counted, exploreOpen, type ExplorePage, Mosaic, useArtifact } from './explore.tsx';
import { Glyph } from './icons.tsx';
import { Portrait } from './yourself_slider.tsx';
import { yourselfAt } from './yourself.tsx';
import { AiMark, Button, Spinner } from './ui.tsx';

// Its parts rise in the first time it opens, not every time you come back to it (as Explore's tiles).
let homeSeen = false;

export function HomePage({ snap, go, onJump, onAssistant, onMore }: {
  snap: Snapshot; go: (n: Nav) => void; onJump: (id: string) => void; onAssistant: () => void; onMore: () => void;
}) {
  const [enter] = useState(() => !homeSeen);
  useEffect(() => void (homeSeen = true), []);
  const now = new Date();
  const prog = progress(snap.sources, now);
  const explore = (page: ExplorePage) => {
    exploreOpen(page);
    go('explore');
  };
  const doTry = (id: TryId) => {
    if (id === 'ask' || id === 'yourself') go(id);
    else if (id === 'iphone') (offersMore(snap.onboarding) ? onMore() : onJump('iphone_backup'));
    else explore(id === 'day' ? 'on-this-day' : 'people'); // Share… is on Your People
  };
  return (
    <div className={`home ${enter ? 'enter' : ''}`} data-testid="home">
      <header className="large-title">
        <div className="large-eyebrow">{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <h2 data-testid="home-greeting">{greeting(now, snap.identity?.names)}</h2>
      </header>

      {/* What Claude is doing for you, and Stop: first, while it's at work. */}
      <ClaudeWork snap={snap} onJump={onJump} />

      {!snap.onboarding.done && (
        <div className="home-banner" data-testid="home-setup">
          <span className="home-banner-mark"><Glyph name="house" size={18} /></span>
          <b>Finish setting up</b>
          <Button kind="primary" onClick={onAssistant} testAction="continue-assistant">Continue…</Button>
        </div>
      )}

      {!snap.summary.records ? (
        snap.onboarding.done && (
          <div className="home-banner" data-testid="home-start">
            <span className="home-banner-mark"><Glyph name="layers" size={18} /></span>
            <b>Nothing in your library yet</b>
            {/* The Setup Assistant's second part (your iPhone and accounts) while it's still to go through, else Add More. */}
            <Button kind="primary" onClick={() => (offersMore(snap.onboarding) ? onMore() : go('more'))} testAction="home-add">Add Sources…</Button>
          </div>
        )
      ) : (
        <>
          <Moment onOpen={() => explore('on-this-day')} enter={enter} />
          <div className="home-cards">
            <AskCard onOpen={(q) => {
              if (q) askWith(q);
              go('ask');
            }} />
            <PastYouCard onOpen={(v) => {
              if (v) yourselfAt(v);
              go('yourself');
            }} />
            <ExploreCard onOpen={() => go('explore')} onPeople={() => explore('people')} />
          </div>
          <Tries snap={snap} onDo={doTry} />
        </>
      )}

      <div className="home-status" data-testid="home-status">
        <button className="home-status-main" onClick={() => go('done')} data-action="home-collected">
          <b>{prog.collected}</b> {prog.collected === 1 ? 'source' : 'sources'} · <b>{count(snap.summary.records)}</b> records
        </button>
        <StatusNext snap={snap} waiting={prog.waiting.length} onJump={onJump} />
      </div>
    </div>
  );
}

// The one thing to do next, with Show; else what's on its way.
function StatusNext({ snap, waiting, onJump }: { snap: Snapshot; waiting: number; onJump: (id: string) => void }) {
  const next = snap.sources.find((v) => v.id === snap.next);
  if (!snap.probeTime) return <span className="home-status-next" data-testid="home-next"><Spinner size={11} />Checking this Mac…</span>;
  if (next) {
    return (
      <span className="home-status-next" data-testid="home-next">
        <span className="home-dot" />Next: {next.name}
        <Button size="small" onClick={() => onJump(next.id)} testAction="home-show-next">Show</Button>
      </span>
    );
  }
  return waiting ? <span className="home-status-next" data-testid="home-next">{waiting} on the way</span> : null;
}

// This day in another year (Explore's On This Day): its photos, or the faces of who you wrote to, and how long ago.
function Moment({ onOpen, enter }: { onOpen: () => void; enter: boolean }) {
  const today = new Date();
  const md = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const otd = useArtifact<OnThisDay>('on-this-day', [md]);
  const y = momentOf(otd.data);
  if (!y) return null;
  const top = y.messages.threads[0];
  const sub = [y.photos.count ? counted(y.photos.count, 'photo') : !top ? counted(y.messages.count, 'message') : '', top ? `with ${top.name}` : ''].filter(Boolean).join(' · ');
  const photos = y.photos.sample.length > 0;
  return (
    <button className={`home-moment ${photos ? 'photo' : 'faces'}`} onClick={onOpen} data-testid="home-moment" data-year={y.year}>
      {photos ? <div className={`home-moment-bg ${enter ? 'settle' : ''}`}><Mosaic ids={y.photos.sample} /></div>
        : <div className="home-moment-faces">{y.messages.threads.slice(0, 5).map((t, i) => <Avatar key={i} name={t.name} who={t.key ?? (t.group ? null : t.name)} size={56} />)}</div>}
      <span className="home-moment-front">
        <span className="home-moment-title">{agoText(y)}</span>
        {sub && <span className="home-moment-sub">{sub}</span>}
      </span>
    </button>
  );
}

// A card: its name, its picture, and one thing to do. Clicking anywhere else on it opens its page.
function Card({ title, icon, picture, action, onOpen, testId }: { title: string; icon: ReactNode; picture: ReactNode; action: ReactNode; onOpen: () => void; testId: string }) {
  return (
    <div role="button" tabIndex={0} className="home-card" data-testid={testId} onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onOpen();
      }}>
      <span className="home-card-title">{icon}{title}</span>
      <div className="home-card-picture">{picture}</div>
      <span className="home-card-action" onClick={(e) => e.stopPropagation()}>{action}</span>
    </div>
  );
}

// Ask: a question to ask, a different one each day, as a text you'd send.
function AskCard({ onOpen }: { onOpen: (q?: string) => void }) {
  const q = askIdea(new Date());
  return (
    <Card title="Ask" icon={<AiMark size={13} />} testId="home-ask" onOpen={() => onOpen()}
      picture={<div className="home-bubble" data-testid="home-ask-idea">{q}</div>}
      action={<button className="home-chip" onClick={() => onOpen(q)} data-action="home-ask">Ask This</button>} />
  );
}

// Query a Past You: you in a few years (a photo of you from each, when Photos knows your face), and a past you to text.
// Found once a window: it's a look through your photos.
let yous: { shown: string[]; pick: string | null; pics: Record<string, string> } | null = null;
function PastYouCard({ onOpen }: { onOpen: (version?: string) => void }) {
  const [got, setGot] = useState(yous);
  useEffect(() => {
    if (yous) return;
    let live = true;
    void (async () => {
      const versions = await api.yourself({ op: 'versions' });
      if (!Array.isArray(versions)) return;
      const { shown, pick } = pastYous(versions, new Date());
      const found = await api.yourself({ op: 'portraits', versions: shown });
      const firsts = 'error' in found ? [] : shown.map((v) => found[v]?.[0]).filter((p) => !!p);
      const made = firsts.length ? await api.yourself({ op: 'pictures', photos: firsts }) : {};
      const pics: Record<string, string> = {};
      if (!('error' in made) && !('error' in found)) for (const v of shown) if (found[v]?.[0] && made[found[v][0].rowid]) pics[v] = made[found[v][0].rowid];
      yous = { shown, pick, pics };
      if (live) setGot(yous);
    })();
    return () => void (live = false);
  }, []);
  return (
    <Card title="Query a Past You" icon={<Glyph name="bubbles" size={13} />} testId="home-yourself" onOpen={() => onOpen()}
      picture={
        <div className="home-yous">
          {(got?.shown ?? []).map((v) => (
            <span key={v} className={`home-you ${v === got?.pick ? 'picked' : ''}`}>
              <span className="home-you-face"><Portrait version={v} src={got?.pics[v]} /></span>
              <span className="home-you-year">{v === NOW ? 'Now' : v}</span>
            </span>
          ))}
        </div>
      }
      action={<button className="home-chip" onClick={() => onOpen(got?.pick ?? undefined)} data-action="home-yourself">{got?.pick ? `Text ${got.pick} You` : 'Start'}</button>} />
  );
}

// Explore: the faces of who you talk to most, and Your People.
function ExploreCard({ onOpen, onPeople }: { onOpen: () => void; onPeople: () => void }) {
  const people = useArtifact<People>('people').data?.people.slice(0, 5) ?? [];
  return (
    <Card title="Explore" icon={<Glyph name="compass" size={13} />} testId="home-explore" onOpen={onOpen}
      picture={<div className="home-faces">{people.map((p, i) => <span key={p.key} style={{ zIndex: 5 - i }}><Avatar name={p.name ?? p.key} who={p.key} size={i === 0 ? 64 : 48} /></span>)}</div>}
      action={<button className="home-chip" onClick={onPeople} data-action="home-people">Your People</button>} />
  );
}

// Things to try: each a click away, ticked once done; gone when all of them are.
function Tries({ snap, onDo }: { snap: Snapshot; onDo: (id: TryId) => void }) {
  const [asked, setAsked] = useState(false);
  useEffect(() => void api.ask({ op: 'list' }).then((l) => setAsked(Array.isArray(l) && l.length > 0)), []);
  const list = thingsToTry(snap, asked);
  const done = list.filter((t) => t.done).length;
  if (done === list.length) return null;
  return (
    <section className="home-tries" data-testid="home-tries">
      <div className="home-head"><h3>Things to Try</h3><span data-testid="home-tries-count">{done} of {list.length}</span></div>
      <div className="home-try-list">
        {list.map((t) => (
          <button key={t.id} className={`home-try ${t.done ? 'done' : ''}`} onClick={() => onDo(t.id)} data-testid={`try-${t.id}`} data-done={t.done ? 'yes' : 'no'}>
            <span className="home-try-check">{t.done && <Glyph name="check" size={10} strokeWidth={3} />}</span>{t.label}
          </button>
        ))}
      </div>
    </section>
  );
}
