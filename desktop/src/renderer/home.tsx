// Home, the window's first page: made to bring you back into your library, with few words and pictures doing the telling.
// A few things from Explore, a different few each day (home_finds.tsx); a card for each other way in (Ask, Query a Past
// You), each with one thing to do; a few sources to add next; a few things to try, ticked as they're done (gone once they all are); and one line on the
// library. What it shows is worked out in shared/home.ts. Until the tutorial's done, it's that instead (tutorial.tsx).

import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { BY_ID } from '../shared/catalog.ts';
import { count } from '../shared/format.ts';
import { askIdea, fillPlaces, firstRead, greeting, pastYous, someOf, type Suggestion, suggestions, thingsToTry, type TryId } from '../shared/home.ts';
import { type People } from '../shared/explore.ts';
import { type Nav, waitsOn } from '../shared/lists.ts';
import { progress } from '../shared/progress.ts';
import { tutorialOn } from '../shared/tutorial.ts';
import type { Snapshot } from '../shared/types.ts';
import { NOW } from '../shared/yourself.ts';
import { api } from './api.ts';
import { askWith } from './ask.tsx';
import { ClaudeWork } from './claude_work.tsx';
import { Avatar, counted, explorePageTitle, useArtifact, type Visit } from './explore.tsx';
import { FindGrid, FindRoom, useFinds } from './home_finds.tsx';
import { Glyph, SourceIcon } from './icons.tsx';
import { addToQueue } from './queue.ts';
import { TutorialHome } from './tutorial.tsx';
import { Portrait } from './yourself_slider.tsx';
import { ReadingBanner } from './ready.tsx';
import { pickedPortraits, yourselfAt } from './yourself.tsx';
import { AiMark, Button, Spinner, useReadOnly } from './ui.tsx';

// Its parts rise in the first time it opens, not every time you come back to it (as Explore's tiles).
let homeSeen = false;

export function HomePage({ snap, go, onExplore, onJump, onAssistant, onTutorial, onSkipTutorial }: {
  onTutorial: () => void; onSkipTutorial: () => void; snap: Snapshot; go: (n: Nav) => void; onExplore: (v: Visit, from?: HTMLElement) => void; onJump: (id: string) => void; onAssistant: () => void;
}) {
  const [enter] = useState(() => !homeSeen);
  useEffect(() => void (homeSeen = true), []);
  const now = new Date();
  const prog = progress(snap.sources, now);
  // What to bring in next: once this Mac's been checked, and setting up is done (that's what to do first).
  const settled = snap.loaded !== false && !!snap.probeTime && snap.onboarding.done;
  const toAdd = useMemo(() => (settled ? suggestions(snap) : []), [settled, snap.sources, snap.discovery]);
  // This Mac's first read, under way: what it's reading, rather than that there's nothing.
  const reading = firstRead(snap.sources);
  // Full Disk Access, still to be turned on (or gone off): the first thing to do, as most of this Mac waits on it.
  const fda = snap.loaded !== false && snap.onboarding.done ? snap.sources.find((v) => v.id === 'fda' && v.section === 'todo') : undefined;
  const room = snap.loaded !== false && snap.onboarding.done ? snap.sources.find((v) => v.id === 'disk_space' && v.needsYou) : undefined; // too full to show what was read
  const next = (
    <>
      {/* Add More is Add Sources… already, with nothing in yet. */}
      {settled && <AddNext ranked={toAdd} onMore={snap.summary.records || reading.length ? () => go('more') : undefined}
        onOpen={(s) => (s.slug ? go('more') : onJump(s.id))} />}
    </>
  );
  const doTry = (id: TryId) => {
    if (id === 'ask' || id === 'yourself') go(id);
    else if (id === 'iphone') onJump('iphone_backup');
    else onExplore({ tile: id === 'day' ? 'on-this-day' : 'people' }); // Share… is on Your People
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

      {fda && (
        <div className="home-banner" data-testid="home-fda">
          <span className="home-banner-mark"><Glyph name="lock" size={18} /></span>
          <b>{fda.detail ? 'Full Disk Access is off' : 'Allow Full Disk Access'}<small>{someOf(waitsOn(snap.sources, 'fda').filter((v) => v.group === 'mac').map((v) => v.name)) || 'Your iPhone'} can’t be read without it</small></b>
          <Button kind="primary" onClick={() => onJump('fda')} testAction="home-allow-fda">Allow…</Button>
        </div>
      )}
      {room && (
        <div className="home-banner" data-testid="home-room">
          <span className="home-banner-mark"><Glyph name="warning" size={18} /></span>
          <b>Make room on this Mac<small>{room.status}</small></b>
          <Button kind="primary" onClick={() => onJump('disk_space')} testAction="home-room">Show…</Button>
        </div>
      )}
      {snap.onboarding.done && reading.length > 0 && (
        <ReadingBanner snap={snap} reading={reading} />
      )}

      {tutorialOn(snap.onboarding) ? (
        // Nothing else to do here until it's done, or skipped.
        <TutorialHome state={snap.onboarding.tutorial!} onGo={onTutorial} onSkip={onSkipTutorial} />
      ) : snap.loaded === false ? (
        // Not read yet, which isn't empty: its room, until it is.
        <FindRoom />
      ) : !snap.summary.records ? (
        snap.onboarding.done && (
          <>
            {!reading.length && <div className="home-banner" data-testid="home-start">
              <span className="home-banner-mark"><Glyph name="layers" size={18} /></span>
              <b>Nothing in your library yet</b>
              <Button kind={fda ? 'default' : 'primary'} onClick={() => go('more')} testAction="home-add">Add Sources…</Button>
            </div>}
            {next}
          </>
        )
      ) : (
        <>
          <WaysIn snap={snap} go={go} onExplore={onExplore} enter={enter} quiet={reading.length > 0} />
          {next}
          <Tries snap={snap} onDo={doTry} iphoneSuggested={toAdd.some((s) => s.id === 'iphone_backup')} />
        </>
      )}

      <div className="home-status" data-testid="home-status">
        {snap.loaded === false ? <span className="home-status-next"><Spinner size={11} />Opening your library…</span> : (
          <>
            {(prog.collected > 0 || !reading.length) && (
              <button className="home-status-main" onClick={() => go('done')} data-action="home-collected">
                <b>{prog.collected}</b> {prog.collected === 1 ? 'source' : 'sources'} · <b>{count(snap.summary.records)}</b> {snap.summary.records === 1 ? 'record' : 'records'}
              </button>
            )}
            {!tutorialOn(snap.onboarding) && <StatusNext snap={snap} waiting={prog.waiting.length} onJump={onJump} offered={(!!fda && snap.next === 'fda') || (!!room && snap.next === 'disk_space') || toAdd.some((s) => s.id === snap.next)} />}
          </>
        )}
      </div>
    </div>
  );
}

// The one thing to do next, with Show (not one said above: a source offered to add, or Full Disk Access); else what's on its way.
function StatusNext({ snap, waiting, onJump, offered }: { snap: Snapshot; waiting: number; onJump: (id: string) => void; offered: boolean }) {
  const next = offered ? undefined : snap.sources.find((v) => v.id === snap.next);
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

// What Home found in Explore, then the cards for Ask and Query a Past You; with nothing found yet (a library just begun),
// a card for Explore too.
function WaysIn({ snap, go, onExplore, enter, quiet }: { snap: Snapshot; go: (n: Nav) => void; onExplore: (v: Visit, from?: HTMLElement) => void; enter: boolean; quiet: boolean }) {
  const { finds, ids } = useFinds(quiet);
  return (
    <>
      {ids.length > 0 && <FindGrid finds={finds} ids={ids} enter={enter} onVisit={onExplore} onAll={() => go('explore')} />}
      <div className={`home-cards ${ids.length ? 'two' : ''}`}>
        <AskCard onOpen={(q) => {
          if (q) askWith(q);
          go('ask');
        }} />
        <PastYouCard records={snap.summary.records} names={snap.identity?.names ?? []} onOpen={(v) => {
          if (v) yourselfAt(v);
          go('yourself');
        }} />
        {!ids.length && <ExploreCard snap={snap} onOpen={() => go('explore')} onPeople={() => onExplore({ tile: 'people' })} />}
      </div>
    </>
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
// Found once for the library as it is (records) and who you are in it (names, and the photos picked as you: who): it's a
// look through your photos.
let yous: { records: number; who: string; shown: string[]; pick: string | null; pics: Record<string, string> } | null = null;
function PastYouCard({ records, names, onOpen }: { records: number; names: string[]; onOpen: (version?: string) => void }) {
  const who = JSON.stringify([names, pickedPortraits()]);
  const [got, setGot] = useState(yous);
  useEffect(() => {
    if (yous?.records === records && yous.who === who) return;
    let live = true;
    void (async () => {
      const versions = await api.yourself({ op: 'versions' });
      if (!Array.isArray(versions)) return;
      const { shown, pick } = pastYous(versions, new Date());
      // The same years as before, with their pictures (without, the photos may have been read since).
      if (yous?.who === who && yous.shown.join() === shown.join() && Object.keys(yous.pics).length) {
        yous = { ...yous, records };
        if (live) setGot(yous);
        return;
      }
      const found = await api.yourself({ op: 'portraits', versions: shown });
      const firsts = 'error' in found ? [] : shown.map((v) => found[v]?.[0]).filter((p) => !!p);
      const made = firsts.length ? await api.yourself({ op: 'pictures', photos: firsts }) : {};
      const pics: Record<string, string> = {};
      if (!('error' in made) && !('error' in found)) for (const v of shown) if (found[v]?.[0] && made[found[v][0].rowid]) pics[v] = made[found[v][0].rowid];
      yous = { records, who, shown, pick, pics };
      if (live) setGot(yous);
    })();
    return () => void (live = false);
  }, [records, who]);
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

// Explore: the faces of who you talk to most, and Your People; with no one yet, what's in your library so far, or being read.
function ExploreCard({ snap, onOpen, onPeople }: { snap: Snapshot; onOpen: () => void; onPeople: () => void }) {
  const a = useArtifact<People>('people');
  const people = a.data?.people.slice(0, 5) ?? [];
  const done = snap.sources.filter((v) => v.group !== 'setup' && v.section === 'done' && v.records > 0).sort((x, y) => y.records - x.records);
  const reading = firstRead(snap.sources);
  const has = people.length || (a.loading && !reading.length) ? [] : (done.length ? done : reading).slice(0, 4);
  return (
    <Card title="Explore" icon={<Glyph name="compass" size={13} />} testId="home-explore" onOpen={onOpen}
      picture={has.length ? <div className="home-has" data-testid="home-has">{has.map((v) => <SourceIcon key={v.id} id={v.id} group={v.group} name={v.name} size={48} />)}</div>
        : <div className="home-faces">{people.map((p, i) => <span key={p.key} style={{ zIndex: 5 - i }}><Avatar name={p.name ?? p.key} who={p.key} size={i === 0 ? 64 : 48} /></span>)}</div>}
      action={has.length ? <button className="home-chip" onClick={onOpen} data-action="home-explore">Look Around</button>
        : <button className="home-chip" onClick={onPeople} data-action="home-people">Your People</button>} />
  );
}

// A few sources to add next, each with what it would do for you. Add puts one in your queue as Add More does, says so
// for a moment where it was, and the next takes its place; the rest are in Add More.
const ADDED_MS = 1400;
const whyText = ({ why: w }: Suggestion): string => (!w ? ''
  : 'opens' in w ? `Opens ${explorePageTitle(w.opens)} in Explore` : 'app' in w ? `On your ${w.app}` : 'visits' in w ? counted(w.visits, 'visit')
  : 'signedIn' in w ? 'You’re signed in to it' : 'Already on this Mac');
function AddNext({ ranked, onOpen, onMore }: { ranked: Suggestion[]; onOpen: (s: Suggestion) => void; onMore?: () => void }) {
  const locked = useReadOnly();
  const [added, setAdded] = useState<ReadonlyMap<string, { s: Suggestion; done: boolean }>>(new Map()); // done: in your queue, so said
  const adding = useRef(new Set<string>()); // at once, before the next draw: a double click adds it once
  const places = useRef<string[]>([]);
  places.current = fillPlaces(places.current, ranked.map((s) => s.id), new Set(added.keys()));
  const shown = places.current.map((id) => added.get(id)?.s ?? ranked.find((s) => s.id === id)!);
  const add = async (s: Suggestion, icon?: Element | null) => {
    if (locked || adding.current.has(s.id)) return;
    adding.current.add(s.id);
    setAdded((m) => new Map(m).set(s.id, { s, done: false }));
    const id = s.slug ? (await api.action('*', 'add-service', { slug: s.slug })).id : s.id;
    if (id && await addToQueue([id], icon, !!s.slug)) { // else it stays, to add again (the demo's library is kept as it is)
      setAdded((m) => new Map(m).set(s.id, { s, done: true }));
      await new Promise((r) => setTimeout(r, ADDED_MS));
    }
    adding.current.delete(s.id);
    setAdded((m) => new Map([...m].filter(([k]) => k !== s.id)));
  };
  if (!shown.length) return null;
  return (
    <section className="home-next" data-testid="home-add-next">
      <div className="home-head"><h3>Add to Your Library</h3>
        {onMore && <button className="home-more" onClick={onMore} data-action="home-add-more">Add More<Glyph name="chevronRight" size={11} strokeWidth={2.4} /></button>}</div>
      <div className="home-row">
        {shown.map((s) => [s, added.get(s.id)?.done] as const).map(([s, done]) => (
          <div key={s.id} role="button" tabIndex={0} className="home-source" data-testid={`suggest-${s.id}`} onClick={() => onOpen(s)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
              e.preventDefault();
              onOpen(s);
            }}>
            <span className="home-source-top">
              <span className="home-source-icon"><SourceIcon id={s.id} group={s.group} name={s.name} size={40} /></span>
              <span onClick={(e) => e.stopPropagation()}>
                <button className={`home-chip ${done ? 'done' : ''}`} disabled={!!locked || added.has(s.id)} title={locked ?? undefined} data-action="home-suggest-add"
                  onClick={(e) => void add(s, e.currentTarget.closest('.home-source')?.querySelector('.home-source-icon'))}>
                  <Glyph name={done ? 'check' : 'plus'} size={11} strokeWidth={2.6} />{done ? 'Added' : 'Add'}</button>
              </span>
            </span>
            <b className="truncate">{s.name}</b>
            <span className="home-source-why truncate">{whyText(s) || BY_ID[s.id]?.blurb}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

// Things to try: each a click away, ticked once done; gone when all of them are.
function Tries({ snap, onDo, iphoneSuggested }: { snap: Snapshot; onDo: (id: TryId) => void; iphoneSuggested: boolean }) {
  const [asked, setAsked] = useState(false);
  useEffect(() => void api.ask({ op: 'list' }).then((l) => setAsked(Array.isArray(l) && l.length > 0)), []);
  const list = thingsToTry(snap, asked, iphoneSuggested);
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
