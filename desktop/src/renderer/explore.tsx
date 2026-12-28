// Explore: artifacts assembled from the corpus on this Mac (py/explore.py): what you did on this day in other years,
// your people over time, where you've been and your trips, the rhythm of your days, your firsts, and what you made.
// No model, no network. Anything that came from a record opens it, in the same sheet Ask's citations open.
// The look follows Apple's summary screens (Photos Memories, Health, Fitness): a bento of tiles, each a picture of its
// artifact and one big number; a tile zooms into its page (a view transition morphs it into the page's hero), numbers
// count up, and charts grow in on a spring. All of it respects Reduce Motion.
// Charts follow one rule set: a single blue for single series, a validated light->dark blue ramp for heatmaps
// (its own steps in dark mode), hover on every mark, and a list or table beside each chart.

import { createContext, type CSSProperties, Fragment, type ReactNode, type RefObject, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { initials, toneOf } from '../shared/avatar.ts';
import { HOME_TILES, pack, type Placed } from '../shared/bento.ts';
import { firstRead } from '../shared/home.ts';
import { byClock, count, msOf } from '../shared/format.ts';
import {
  APP_LABEL, type Curiosity, type ExploreProgress, type FirstItem, type FirstKind, type Firsts, type GroupChat, type GroupChats, hourLabel, isError,
  type JourneyCity, type JourneyPlace, type Journeys, type Leg, type Listening, type Made, type MadeKind, type Movement, type OnThisDay, type OnThisDayYear, type People, type Person,
  type PersonDetail, type Places, type RecordBrief, type Rhythms, type Stream, type StreamEvent, clockOf, endOf, GROUP_OF, STREAM_GROUPS, streamDays,
  streamMatches, NOTHING_YET, type Thread, type Trip, type Watching, WEEKDAYS, type World, type YearStory, type AdHow, type Advertiser, type Decided, kindName,
  type TheyKnow, type Told, type ExploreAt, type ThreadMessage, videoLength, type CoreMemories, EXPLORE_FROM, type MadeGroup, madeGroups, overDateLine,
} from '../shared/explore.ts';
import type { Snapshot } from '../shared/types.ts';
import { api } from './api.ts';
import { markTried } from './tried.ts';
import { RecordSheet } from './ask.tsx';
import { DayCards, FaceCluster, HourClock, Lifeline, LifelineAxis, PeopleOrbit, Seesaw, StoryWave, WhoTalks, WordDuet } from './explore_people.tsx';
import { MovementPage, RhythmsPage } from './explore_rhythms.tsx';
import { ArtistBubbles, artStyle, Cassettes, HourClock as MediaClock, LevelMeter, LongNights, NightCalendar, packCircles, Phases, PosterWall, Rewatches, SongOfTheStep, Turntable, UNIT_WORD } from './explore_media.tsx';
import { AdWall, appIcon, DayRiver, DaySteps, DayStrip, Dossiers, type FirstCard, firstCards, firstKey, FirstShelves, FirstsRibbon, KindsBar, Medal, shade, useDayInView } from './explore_more.tsx';
import { ListeningShareSheet } from './share_listening.tsx';
import { PeopleShareSheet } from './share_people.tsx';
import { JourneysShareSheet } from './share_journeys.tsx';
import { PlacesShareSheet, TripShareSheet } from './share_places.tsx';
import { CoreTile, CoreView } from './explore_core.tsx';
import { CountryTrail, DeparturesBoard, JourneyNumbers, KmByYear, legCard, Legend, PlacesBody, PlacesHero, TripDays, TripStamp } from './explore_places.tsx';
import { usePhotoHover } from './photo_hover.tsx';
import { Glyph, SourceIcon, useHasLogo } from './icons.tsx';
import { AgainLanes, AiApps, HourClock as SearchClock, MadeCalendar, MadeLegend, MonthRiver, ProjectLanes, QuestionBubbles, RabbitHoles, TopicBubbles, TripRunways, TypingSearch,
  typingItems, WritingShelf, YearStacks } from './explore_curiosity.tsx';
import { ThumbCache } from './thumb_cache.ts';
import { TimeLeft } from './ready.tsx';
import { YearWidgets } from './year_widgets.tsx';
import { YearShareSheet } from './share_year.tsx';
import { sharesYear } from '../shared/share_year.ts';
import { animate, Button, canAnimate, ProgressBar, reducedMotion, scrollBack, Sheet, sheetOpen, Spinner, useBackKeys } from './ui.tsx';

// year: the year it opens on (from Your Year); kind: what Your Rhythms starts with.
export type View = { id: 'home' } | { id: 'on-this-day' } | { id: 'people' } | { id: 'person'; key: string; name: string }
  | { id: 'trip'; trip: Trip } | { id: 'rhythms'; year?: string; kind?: string }
  | { id: 'places' | 'firsts' | 'made' | 'journeys' | 'listening' | 'movement' | 'curiosity' | 'watching'; year?: string }
  | { id: 'year' } | { id: 'groups' } | { id: 'group'; key: string; name: string } | { id: 'stream'; month?: string; day?: string }
  | { id: 'they-know' } | { id: 'core' } | { id: 'locked'; tile: HomeId };

const TITLES: Record<View['id'], string> = {
  home: 'Explore', 'on-this-day': 'On This Day', people: 'Your People', person: '', places: 'Places and Trips', trip: 'Trip',
  rhythms: 'Your Rhythms', firsts: 'Firsts', made: 'What You Made', year: 'Your Year', journeys: 'Journeys', groups: 'Group Chats', group: '',
  stream: 'Your Stream', listening: 'Listening', movement: 'Moving and Sleep', curiosity: 'Curiosity', watching: 'Watching', locked: '',
  'they-know': 'What They Know', core: 'Core Memories',
};

// The home tile an artifact page zooms back into.
let returnTo: string | null = null;

// Where Explore is: the pages you came through (Back's history), each with what you chose on it (a year, a slide,
// a search, a sort, Show All) and how far down it was scrolled, so Back lands exactly where you were. It's kept out
// here, so leaving Explore for another part of the window and coming back reopens it where you left it.
interface Entry { view: View; kept: Map<string, unknown>; scroll: number; n: number }
let entries = 0;
const entryOf = (view: View): Entry => {
  const kept = new Map<string, unknown>();
  if ('year' in view && view.year) kept.set(view.id === 'places' ? 'places-year' : 'year', view.year);
  if ('kind' in view && view.kind) kept.set('kind', view.kind);
  return { view, kept, scroll: 0, n: ++entries };
};
let history: Entry[] = [entryOf({ id: 'home' })];
const onHome = new Set<() => void>();

// Explore back to its home page (the sidebar's Explore, clicked on Explore), now or the next time it opens.
export function exploreHome() {
  history = [entryOf({ id: 'home' })];
  returnTo = null;
  for (const f of onHome) f();
}

export type ExplorePage = 'on-this-day' | 'people' | 'places' | 'listening' | 'movement' | 'curiosity' | 'watching' | 'made' | 'stream' | 'rhythms' | 'groups' | 'they-know';
export const explorePageTitle = (id: ExplorePage) => TITLES[id];

// Into one of Explore's pages from another part of the window (what Home found, a source's page), by way of Explore's
// home, so it's plain where you've gone and Back comes as no surprise: Explore opens on its home with the page's tile in
// sight, what was clicked (from) flying to it and the sidebar's selection sliding to Explore; then the tile opens. At
// once, with Reduce Motion. show turns the window to Explore. kept: what the page opens with (a year, a memory).
export interface Visit { tile: HomeId; view?: View; kept?: Record<string, unknown> }
let passing: Entry | null = null; // Explore's home, while a visit is on its way through it
const VISIT_REST = 90; // ms Explore's home is still, before the tile opens
export async function exploreVisit({ tile, view = { id: tile }, kept }: Visit, show: (how?: 'visit') => Promise<void>, from?: HTMLElement | null) {
  const home = entryOf({ id: 'home' }), page = entryOf(view);
  for (const [k, v] of Object.entries(kept ?? {})) page.kept.set(k, v);
  const at = (entries: Entry[]) => {
    history = entries;
    for (const f of onHome) f();
  };
  returnTo = tile;
  if (!canAnimate()) {
    passing = null;
    at([home, page]);
    return show();
  }
  at([home]);
  passing = home;
  from?.classList.add('morph');
  await show('visit');
  await new Promise((r) => setTimeout(r, VISIT_REST));
  // Gone somewhere else meanwhile (another part of the window, another tile): left there.
  const here = passing === home && history.length === 1 && history[0] === home;
  if (passing === home) passing = null;
  if (here) await animate(() => at([home, page]), 'zoom');
}
// What a page does once it's open and still: scrolling to what it was opened at, or opening it.
export const onceOpen = (f: () => void) => {
  const t = setTimeout(f, reducedMotion() ? 0 : 700);
  return () => clearTimeout(t);
};

// Explore on a person's page or a group chat's, with Back to Your People or Group Chats, then home (a conversation
// opened from Ask).
export function exploreOpenAt(at: ExploreAt) {
  history = [entryOf({ id: 'home' }), entryOf({ id: at.page === 'person' ? 'people' : 'groups' }), entryOf({ id: at.page, key: at.key, name: at.name })];
  returnTo = null;
  for (const f of onHome) f();
}

// Explore on a person's page, a trip's, a day of Your Stream or What They Know, from something Ask showed: with Back to
// the page it's part of, then home.
export type ExploreLink = { page: 'person'; key: string; name: string } | { page: 'trip'; trip: Trip } | { page: 'stream'; day: string } | { page: 'they-know' };
export function exploreShow(l: ExploreLink) {
  if (l.page === 'person') return exploreOpenAt({ page: 'person', key: l.key, name: l.name });
  const path: View[] = l.page === 'trip' ? [{ id: 'places' }, { id: 'trip', trip: l.trip }] : l.page === 'stream' ? [{ id: 'stream', month: l.day.slice(0, 7), day: l.day }] : [{ id: 'they-know' }];
  history = [entryOf({ id: 'home' }), ...path.map(entryOf)];
  returnTo = null;
  for (const f of onHome) f();
}

// A page's choice, kept in its entry in Back's history under a name unique on the page: useState that comes back as
// it was. No name: not kept.
const Kept = createContext<Map<string, unknown> | null>(null);
export function useKept<T>(name: string | null, initial: T | (() => T)): [T, (v: T | ((prev: T) => T)) => void] {
  const ctx = useContext(Kept);
  const bag = name === null ? null : ctx;
  const [v, setV] = useState<T>(() => (bag?.has(name!) ? (bag.get(name!) as T) : typeof initial === 'function' ? (initial as () => T)() : initial));
  const set = useCallback((x: T | ((prev: T) => T)) => setV((prev) => {
    const next = typeof x === 'function' ? (x as (prev: T) => T)(prev) : x;
    bag?.set(name!, next);
    return next;
  }), [bag, name]);
  return [v, set];
}

// Example data in place of the corpus (the welcome page's tour): every artifact comes from `data`, every photo is
// `thumb`, and nothing opens a record, so no real record or photo can show up in an example.
export interface ExampleSet { data: Record<string, unknown>; thumb: (rowid: number) => string }
const Examples = createContext<ExampleSet | null>(null);
export const useIsExample = () => !!useContext(Examples);

// Opens the page you're on again, asking for what it shows afresh (one that couldn't be made: Try Again).
const Reopen = createContext<() => void>(() => {});

// onSource: show a source in the main window (a locked tile's "Add It…").
// onAi: AI Settings (what Core Memories' colors need).
export function ExplorePage({ snap, toolbar, example, onSource, onAi }: { snap?: Snapshot; toolbar?: ReactNode; example?: ExampleSet; onSource?: (id: string) => void; onAi?: () => void }) {
  // The welcome tour's Explore keeps its own history, apart from yours.
  const [stack, setStackNow] = useState<Entry[]>(() => (example ? [entryOf({ id: 'home' })] : history));
  const setStack = (f: (s: Entry[]) => Entry[]) => setStackNow((s) => {
    const next = f(s);
    if (!example) history = next;
    return next;
  });
  const [record, setRecord] = useState<number | null>(null);
  const [conversation, setConversation] = useState<number | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [pinned, setPinned] = useState<HomeId[] | null>(pinsNow);
  const scroller = useRef<HTMLDivElement>(null);
  const top = stack[stack.length - 1];
  const view = top.view;
  const depth = stack.length;
  // From home, the tile you clicked zooms into the page; deeper pages push in from the side, like System Settings.
  const move: typeof animate = (change, how) => (example ? Promise.resolve(startTransition(change)) : animate(change, how)); // the welcome tour moves its own window (welcome.tsx), not the whole page, and doesn't stop while a page is made
  const open = (v: View, from?: HTMLElement) => {
    const zoom = depth === 1 && !!from;
    if (zoom) {
      for (const el of document.querySelectorAll('.explore-tile.morph')) el.classList.remove('morph');
      from.classList.add('morph');
      returnTo = v.id;
    }
    void move(() => setStack((s) => [...s, entryOf(v)]), zoom ? 'zoom' : 'forward');
  };
  const back = () => move(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), depth === 2 ? 'zoom' : 'back');
  const reopen = () => setStack((s) => [...s.slice(0, -1), { ...s[s.length - 1], n: ++entries }]);
  useBackKeys(!example && depth > 1 ? back : null);
  useEffect(() => {
    if (example) return;
    const home = () => setStackNow(history);
    onHome.add(home);
    return () => {
      onHome.delete(home);
      passing = null;
    };
  }, []);
  // Each page opens where it was left: at the top the first time, else where it was scrolled to.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const tile = passing === top && el.querySelector('.explore-tile.morph');
    if (tile) { // on the way through to a page: its tile in sight
      const r = tile.getBoundingClientRect(), box = el.getBoundingClientRect();
      if (r.bottom > box.bottom - 12) tile.scrollIntoView({ block: 'center' });
      top.scroll = el.scrollTop;
      return;
    }
    return scrollBack(el, top.scroll, (at) => { top.scroll = at; });
  }, [top.n]);
  const title = view.id === 'person' || view.id === 'group' ? view.name : view.id === 'trip' ? tripTitle(view.trip) : view.id === 'locked' ? ART[view.tile].title : TITLES[view.id];
  const none = () => {};
  // Pinned tiles, first pinned first. Not in an example: it shows Explore as it comes.
  const ids = [...new Set(pinned ?? snap?.settings.explorePins ?? [])].filter(isHome);
  const pins: Pins | undefined = example ? undefined : {
    ids,
    toggle: (id) => {
      const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
      pinsNow = next;
      // On the home, the tiles glide to their new places.
      if (view.id === 'home') animate(() => setPinned(next), 'reorder');
      else setPinned(next);
      void api.settings({ explorePins: next });
    },
  };
  const pinnable = pins && isHome(view.id) ? view.id : null;
  const ctx: Ctx = { open, onRecord: example ? none : setRecord, onConversation: example ? none : setConversation, snap, onSource: example ? undefined : onSource, onAi, pins };
  const page = (
    <div className="column grouped" data-testid={example ? 'explore-example' : 'explore'}>
      <div className={`toolbar ${example ? '' : 'drag'}`}>
        {depth > 1 && <button className="icon-btn no-drag" onClick={back} title={depth === 2 ? 'Back to Explore' : 'Back'} aria-label="Back" data-testid="explore-back"><Glyph name="chevronLeft" size={16} /></button>}
        {/* The page's own large title shows until you scroll past it; then this one fades in. */}
        <h1 className={`explore-title ${scrolled ? '' : 'faded'}`}>{title}</h1>
        <div className="spacer" />
        {pinnable && <PinButton on={ids.includes(pinnable)} title={ART[pinnable].title} onClick={() => pins!.toggle(pinnable)} />}
        {toolbar}
      </div>
      <div className="scroll explore-scroll" ref={scroller} onScroll={(e) => {
        top.scroll = e.currentTarget.scrollTop;
        setScrolled(e.currentTarget.scrollTop > 72);
      }}>
        <Kept.Provider value={top.kept}><Reopen.Provider value={reopen}>
        <div className="explore" key={top.n} data-view={view.id} data-depth={depth}>
          <PageOf view={view} ctx={ctx} />
        </div>
        </Reopen.Provider></Kept.Provider>
      </div>
      {conversation !== null && <ConversationSheet rowid={conversation} onClose={() => setConversation(null)} onRecord={setRecord} />}
      {record !== null && <RecordSheet rowid={record} onClose={() => setRecord(null)} />}
    </div>
  );
  return example ? <Examples.Provider value={example}><NumScope.Provider value="example:">{page}</NumScope.Provider></Examples.Provider> : page;
}

// The page a view shows. One without enough to show yet is its locked page, however it was come to (Home, a source's page),
// and opens by itself once there's enough.
function PageOf({ view, ctx }: { view: View; ctx: Ctx }) {
  if (view.id === 'locked') return <Gate id={view.tile} ctx={ctx}><PageOf view={{ id: view.tile }} ctx={ctx} /></Gate>;
  const page = view.id === 'home' ? <Home ctx={ctx} />
    : view.id === 'on-this-day' ? <OnThisDayView ctx={ctx} />
    : view.id === 'people' ? <PeopleView ctx={ctx} />
    : view.id === 'person' ? <PersonView ctx={ctx} k={view.key} />
    : view.id === 'places' ? <PlacesView ctx={ctx} />
    : view.id === 'trip' ? <TripView ctx={ctx} trip={view.trip} />
    : view.id === 'rhythms' ? <RhythmsView />
    : view.id === 'firsts' ? <FirstsView ctx={ctx} />
    : view.id === 'year' ? <YearView ctx={ctx} />
    : view.id === 'journeys' ? <JourneysView ctx={ctx} />
    : view.id === 'groups' ? <GroupsView ctx={ctx} />
    : view.id === 'group' ? <GroupView ctx={ctx} k={view.key} />
    : view.id === 'stream' ? <StreamView ctx={ctx} month={view.month} day={view.day} />
    : view.id === 'listening' ? <ListeningView ctx={ctx} />
    : view.id === 'movement' ? <MovementView ctx={ctx} />
    : view.id === 'curiosity' ? <CuriosityView ctx={ctx} />
    : view.id === 'watching' ? <WatchingView ctx={ctx} />
    : view.id === 'they-know' ? <TheyKnowView ctx={ctx} />
    : view.id === 'core' ? <CoreView ctx={ctx} />
    : <MadeView ctx={ctx} />;
  // From a year's widget: it has something of that year to show, however little there is in all.
  const some = 'year' in view && !!view.year;
  return isHome(view.id) && NEEDS[view.id] && !some ? <Gate id={view.id} ctx={ctx}>{page}</Gate> : page;
}

function Gate({ id, ctx, children }: { id: HomeId; ctx: Ctx; children: ReactNode }) {
  const example = !!useContext(Examples);
  const a = useArtifact<unknown>(id);
  const locked = !example && lockedBy(id, a.data);
  const open = !!a.data && !locked;
  // Home's things to try: Your People, once there was someone to see (never from an example).
  useEffect(() => {
    if (!example && open && id === 'people') markTried('people');
  }, [open, id, example]);
  return locked ? <LockedView ctx={ctx} id={id} /> : <>{children}</>;
}

// onRecord opens a record; onConversation opens the conversation a message is in, both sides, around it. open's
// `from` is the tile the page zooms out of. snap and onSource: the sources a locked tile needs, and showing one.
// pins: the tiles pinned to the top of the home, and pinning or unpinning one.
export interface Ctx { open: (v: View, from?: HTMLElement) => void; onRecord: (rowid: number) => void; onConversation: (rowid: number) => void;
  snap?: Snapshot; onSource?: (id: string) => void; onAi?: () => void; pins?: Pins }

// The tiles pinned to the top of Explore's home (Settings.explorePins). Kept out here too, so leaving Explore and
// coming back shows them at once, and so they last while the app is open in a read-only library, which saves no settings.
interface Pins { ids: HomeId[]; toggle: (id: HomeId) => void }
let pinsNow: HomeId[] | null = null;
const isHome = (id: string): id is HomeId => Object.hasOwn(HOME_TILES, id);

// Pin or unpin a tile from its page (the toolbar's pin, filled while it's pinned) or from the tile itself.
function PinButton({ on, title, onClick, className = 'icon-btn no-drag', testId = 'explore-pin', size = 15 }: { on: boolean; title: string; onClick: () => void;
  className?: string; testId?: string; size?: number }) {
  return (
    <button className={`${className} ${on ? 'pinned' : ''}`} title={on ? 'Unpin' : 'Pin to Top'} aria-label={on ? `Unpin ${title}` : `Pin ${title} to the top of Explore`}
      aria-pressed={on} data-testid={testId} onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}><Glyph name={on ? 'pushpinFill' : 'pushpin'} size={size} /></button>
  );
}

// ---------------------------------------------------------------- data

// Results by "op:args" (main explore.ts uses the same key for progress), and the requests still on their way, so a
// card and the page it opens share one build.
const cache = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();
const keyOf = (op: string, args: string[]) => `${op}:${JSON.stringify(args)}`;

// Asked for again when the library changes; what's shown stays until then.
export function useArtifact<T>(op: string, args: string[] = []): { data: T | null; error: string | null; loading: boolean; k: string } {
  const examples = useContext(Examples);
  const example = op === 'world' ? null : examples; // the coastlines come with the app: no one's data
  const k = keyOf(op, args);
  const at = useLibraryAt(!example);
  const [state, setState] = useState<{ k: string; data: T | null; error: string | null }>(() => ({ k, data: (cache.get(k) as T) ?? null, error: null }));
  useEffect(() => {
    if (example) return;
    if (cache.has(k)) {
      setState({ k, data: cache.get(k) as T, error: null });
      return;
    }
    let live = true;
    setState((s) => ({ ...s, k })); // keep the last render while the next one loads
    if (!inflight.has(k)) {
      const asked = api.explore<T>(op, args).then((r) => {
        if (inflight.get(k) !== asked) return r; // from before the library changed
        inflight.delete(k);
        if (!isError(r)) cache.set(k, r);
        return r;
      });
      inflight.set(k, asked);
    }
    void inflight.get(k)!.then((r) => {
      if (!live) return;
      if (isError(r)) setState({ k, data: null, error: r.error });
      else setState({ k, data: r as T, error: null });
    });
    return () => {
      live = false;
    };
  }, [k, example, at]);
  if (example) {
    const d = (example.data[op] as T | undefined) ?? null;
    return { data: d, error: d ? null : 'There’s no example of this.', loading: false, k };
  }
  return { data: state.data, error: state.error, loading: !cache.has(k) && !state.error, k };
}

// How far each artifact being built has got (main sends "explore-progress"), and when the library changes. Listened
// to from the first time Explore opens: before that, nothing's here to go out of date. Explore can open while they're
// being built (ahead, as the app starts), so it asks then where each one stands (main explore.ts status).
const progress = new Map<string, ExploreProgress>();
const listeners = new Set<() => void>();
let listening = false;
let libraryAt = 0; // how many times the library has changed since the window opened
const changes = new Set<() => void>();
function listenForProgress() {
  if (!listening) {
    listening = true;
    api.onExploreProgress((p) => {
      // The library changed: what's here is built again (main has it built ahead, or builds it when asked).
      if (p.changed) {
        cache.clear();
        inflight.clear();
        progress.clear();
        thumbCache.clear();
        thumbsComing.clear();
        videoSeconds.clear();
        faceCache.clear();
        facesWanted.clear();
        for (const f of thumbsArrived) f();
        for (const f of facesArrived) f();
        libraryAt++;
        for (const f of changes) f();
        return;
      }
      progress.set(p.key, p);
      for (const l of listeners) l();
    });
    void api.exploreStatus().then((all) => {
      for (const s of all) if (!progress.has(s.key)) progress.set(s.key, s); // what came since is newer
      for (const l of listeners) l();
    });
  }
}
// The library's changes, counted: what's on screen looks again at each.
export function useLibraryAt(on: boolean): number {
  const [n, setN] = useState(libraryAt);
  useEffect(() => {
    if (!on) return;
    listenForProgress();
    const f = () => setN(libraryAt);
    f();
    changes.add(f);
    return () => void changes.delete(f);
  }, [on]);
  return n;
}
function useProgress(k: string): ExploreProgress | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    listenForProgress();
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return progress.get(k);
}

type ArtifactId = 'on-this-day' | 'people' | 'person' | 'places' | 'rhythms' | 'firsts' | 'made' | 'year' | 'journeys' | 'groups' | 'group' | 'stream'
  | 'listening' | 'movement' | 'curiosity' | 'watching' | 'they-know' | 'core';
export type HomeId = Exclude<ArtifactId, 'person' | 'group'>;
export const ART: Record<ArtifactId, { glyph: string; tone: string; title: string }> = {
  'on-this-day': { glyph: 'calendar', tone: 'red', title: 'On This Day' },
  people: { glyph: 'people', tone: 'green', title: 'Your People' },
  person: { glyph: 'person', tone: 'green', title: 'This Person' },
  places: { glyph: 'globe', tone: 'teal', title: 'Places and Trips' },
  rhythms: { glyph: 'clock', tone: 'indigo', title: 'Your Rhythms' },
  firsts: { glyph: 'sparkle', tone: 'orange', title: 'Firsts' },
  made: { glyph: 'code', tone: 'purple', title: 'What You Made' },
  year: { glyph: 'hourglass', tone: 'pink', title: 'Your Year' },
  journeys: { glyph: 'airplane', tone: 'yellow', title: 'Journeys' },
  groups: { glyph: 'bubbles', tone: 'blue', title: 'Group Chats' },
  group: { glyph: 'bubbles', tone: 'blue', title: 'This Chat' },
  stream: { glyph: 'stream', tone: 'teal', title: 'Your Stream' },
  listening: { glyph: 'music', tone: 'pink', title: 'Listening' },
  movement: { glyph: 'heart', tone: 'red', title: 'Moving and Sleep' },
  curiosity: { glyph: 'search', tone: 'yellow', title: 'Curiosity' },
  watching: { glyph: 'play', tone: 'purple', title: 'Watching' },
  'they-know': { glyph: 'eye', tone: 'graphite', title: 'What They Know' },
  core: { glyph: 'orb', tone: 'yellow', title: 'Core Memories' },
};
export const tone = (t: string) => ({ '--tone': `var(--${t})` } as CSSProperties);

// While an artifact is on its way: a ring that turns while it waits, and fills as it's built. One that couldn't be made
// says so, and can be tried again.
export function Building({ k, what, error, name }: { k: string; what: ArtifactId; error: string | null; name?: string }) {
  const p = useProgress(k);
  const reopen = useContext(Reopen);
  const a = ART[what];
  const waiting = !!p?.place;
  // The page you're on goes next, ahead of the rest of the line.
  useEffect(() => {
    if (waiting && (p?.place ?? 1) > 1) void api.exploreFirst(k);
  }, [k, waiting]);
  if (error) {
    return (
      <div className="empty" data-testid="explore-failed">
        <h2>{name ?? a.title}</h2>
        {error}
        <div className="empty-actions"><Button onClick={reopen} testAction="explore-again">Try Again</Button></div>
      </div>
    );
  }
  return (
    <div className="building appear-soft" data-testid="explore-building" data-state={waiting ? 'waiting' : p?.started ? 'building' : 'loading'} style={tone(a.tone)}>
      <Ring value={p?.part}><Glyph name={a.glyph} size={34} strokeWidth={1.6} /></Ring>
      <h2>Getting {name ?? (what === 'person' ? 'this page' : a.title)} ready…</h2>
    </div>
  );
}

// An Activity-style ring: fills to `value` (0 to 1), or spins when there's no telling yet.
function Ring({ value, size = 108, children }: { value?: number; size?: number; children?: ReactNode }) {
  const r = (size - 12) / 2, c = 2 * Math.PI * r;
  return (
    <div className={`build-ring ${value === undefined ? 'spin' : ''}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className="build-ring-track" />
        <circle cx={size / 2} cy={size / 2} r={r} className="build-ring-fill" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.02, value ?? 0.28))} />
      </svg>
      <div className="build-ring-in">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

const thumbCache = new ThumbCache(); // "size:rowid" -> data URL ('' when there's no picture); the latest 2,000 and what's on screen
const thumbsComing = new Set<string>(); // asked for, not here yet
export const photosComing = () => thumbsComing.size > 0;
const thumbsArrived = new Set<() => void>();
const videoSeconds = new Map<number, number>(); // the photos that are videos (rowid -> seconds), as their thumbnails said
type ThumbsReply = Record<string, string | Record<string, number>>; // rowid -> data URL; "videos": {rowid: seconds}

// Photos' thumbnails, asked for sixty at a time (one after another, so a long grid doesn't start a crowd of them),
// and shared: every grid showing a photo hears when it arrives. Each says whether it's a video, and how long.
export type Thumbed = { get(r: number): string | undefined; has(r: number): boolean; video(r: number): number | undefined };
export function useThumbs(rowids: number[], size = 240): Thumbed {
  const example = useContext(Examples);
  const [, bump] = useState(0);
  const grid = useRef({}).current;
  useEffect(() => {
    if (!example) listenForProgress();
    const f = () => bump((n) => n + 1);
    thumbsArrived.add(f);
    return () => {
      thumbsArrived.delete(f);
      thumbCache.showing(grid, null);
    };
  }, []);
  const generation = thumbCache.generation;
  const pending = (r: number) => `${generation}:${size}:${r}`;
  thumbCache.showing(grid, rowids.map((r) => `${size}:${r}`)); // these stay while this grid shows them
  const want = rowids.filter((r) => !thumbCache.has(`${size}:${r}`) && !thumbsComing.has(pending(r)));
  const k = `${generation}:${want.join(',')}`;
  useEffect(() => {
    if (example || !want.length) return;
    let live = true;
    for (const id of want) thumbsComing.add(pending(id));
    void (async () => {
      for (let i = 0; i < want.length; i += 60) {
        const part = want.slice(i, i + 60);
        if (!live) {
          for (const id of part) thumbsComing.delete(pending(id));
          continue;
        }
        const r = await api.explore<ThumbsReply>('thumbs', [part.join(','), String(size)]);
        const videos = !isError(r) && r.videos && typeof r.videos === 'object' ? r.videos : {};
        for (const id of part) {
          thumbsComing.delete(pending(id));
          if (generation !== thumbCache.generation || isError(r)) continue;
          const pic = r[String(id)];
          thumbCache.set(`${size}:${id}`, typeof pic === 'string' ? pic : '');
          if (typeof videos[String(id)] === 'number') videoSeconds.set(id, videos[String(id)]);
        }
        for (const f of thumbsArrived) f();
      }
    })();
    return () => {
      live = false;
    };
  }, [k]);
  if (example) return { get: (r) => example.thumb(r), has: () => true, video: () => undefined };
  return { get: (r) => thumbCache.get(`${size}:${r}`) || undefined, has: (r) => thumbCache.has(`${size}:${r}`), video: (r) => videoSeconds.get(r) };
}

// On a video's thumbnail, as Photos marks one: a play mark and how long it is.
function VideoMark({ s }: { s: number | undefined }) {
  if (s === undefined) return null;
  return <span className="video-mark" data-testid="video-mark"><Glyph name="play" size={9} />{s > 0 ? videoLength(s) : null}</span>;
}

// A Photos-style grid: square, tight, edge to edge. A long one is drawn as you scroll down to it, a few rows at a time,
// with the pictures on screen, or nearly.
export function Thumbs({ rowids, onRecord, size = 96, keep = null }: { rowids: number[]; onRecord: (n: number) => void; size?: number; keep?: string | null }) {
  const [upto, setUpto] = useKept(keep && `${keep}-drawn`, 120);
  const grid = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState<ReadonlySet<number>>(new Set());
  const shown = rowids.length > upto ? rowids.slice(0, upto) : rowids;
  const t = useThumbs(shown.filter((r) => near.has(r)));
  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => setNear((was) => {
      const now = new Set(was);
      for (const e of es) now[e.isIntersecting ? 'add' : 'delete'](Number((e.target as HTMLElement).dataset.rowid));
      return now;
    }), { root: el.closest('.browse-list, .scroll'), rootMargin: '800px' });
    for (const cell of el.children) io.observe(cell);
    return () => io.disconnect();
  }, [shown.join(',')]);
  useEffect(() => {
    const el = end.current;
    if (!el || rowids.length <= upto) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setUpto((n) => n + 120), { root: el.closest('.scroll'), rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [rowids.length, upto]);
  if (!rowids.length) return null;
  return (
    <>
      <div className="thumbs" ref={grid} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
        {shown.map((r) => (
          <button key={r} data-rowid={r} className="thumb" onClick={() => onRecord(r)} title={t.video(r) !== undefined ? 'Open this video' : 'Open this photo'} data-testid="explore-thumb">
            {!near.has(r) ? null : t.get(r) ? <img src={t.get(r)} alt="" draggable={false} /> : t.has(r) ? <Glyph name="photo" size={18} /> : null}
            <VideoMark s={t.video(r)} />
          </button>
        ))}
      </div>
      {rowids.length > upto && <div ref={end} className="thumbs-more" aria-hidden />}
    </>
  );
}

// A photo grid that shows the first rows, and every photo on request.
export function PhotoGrid({ rowids, onRecord, size, first = 60, keep }: { rowids: number[]; onRecord: (n: number) => void; size?: number; first?: number; keep: string }) {
  const [all, setAll] = useKept(keep, false);
  return (
    <>
      <Thumbs rowids={all ? rowids : rowids.slice(0, first)} onRecord={onRecord} size={size} keep={keep} />
      {!all && rowids.length > first && <div className="more-row"><Button onClick={() => setAll(true)} testAction={`${keep}-all`}>Show All {count(rowids.length)}</Button></div>}
    </>
  );
}

// One big photo and a few small ones, like a Memories cover.
export function Mosaic({ ids, size = 480 }: { ids: number[]; size?: number }) {
  const shown = ids.slice(0, 5);
  const t = useThumbs(shown, size);
  return (
    <div className={`mosaic n${shown.length}`}>
      {shown.map((r) => <div key={r} className="mosaic-cell">{t.get(r) && <img src={t.get(r)} alt="" draggable={false} />}</div>)}
    </div>
  );
}

// A row of photos the width of the page, the first one wider; the last says how many more there are.
function Strip({ ids, total, onRecord, onMore }: { ids: number[]; total: number; onRecord: (n: number) => void; onMore: () => void }) {
  const shown = ids.slice(0, 6);
  const t = useThumbs(shown, 360);
  const extra = total - shown.length;
  return (
    <div className={`strip n${shown.length}`}>
      {shown.map((r, i) => {
        const more = i === shown.length - 1 && extra > 0;
        return (
          <button key={r} className={`strip-cell ${i === 0 ? 'lead' : ''}`} data-testid="explore-thumb"
            onClick={() => (more && ids.length > shown.length ? onMore() : onRecord(r))} title={more ? 'Show more' : t.video(r) !== undefined ? 'Open this video' : 'Open this photo'}>
            {t.get(r) ? <img src={t.get(r)} alt="" draggable={false} /> : t.has(r) ? <Glyph name="photo" size={18} /> : null}
            {!more && <VideoMark s={t.video(r)} />}
            {more && <span className="strip-more">+{count(extra + 1)}</span>}
          </button>
        );
      })}
    </div>
  );
}

// People's pictures (py/faces.py: the photo on their contact card, else their face from a photo Photos names them in),
// by their key in Your People or, for someone with no page here, their name. Asked for together, forty at a time, one
// ask after another; '' is "none" (initials). Kept until the library changes.
const faceCache = new Map<string, string>();
const facesWanted = new Set<string>(); // asked for, not here yet
const facesArrived = new Set<() => void>();
let facesGoing = false;
let facesSoon: ReturnType<typeof setTimeout> | null = null;
function askFaces() {
  facesSoon = null;
  const part = [...facesWanted].filter((w) => !faceCache.has(w)).slice(0, 40);
  if (facesGoing || !part.length) return;
  facesGoing = true;
  void api.explore<Record<string, string>>('faces', part).then((r) => {
    for (const w of part) {
      if (!facesWanted.has(w)) continue; // the library changed meanwhile: asked again
      facesWanted.delete(w);
      faceCache.set(w, !isError(r) && typeof r[w] === 'string' ? r[w] : '');
    }
  }, () => {
    for (const w of part) {
      facesWanted.delete(w);
      faceCache.set(w, '');
    }
  }).finally(() => {
    facesGoing = false;
    for (const f of facesArrived) f();
    if ([...facesWanted].some((w) => !faceCache.has(w))) askFaces();
  });
}

// A person's picture, when there is one: undefined while it's coming, or when there's none.
function useFace(who: string | null | undefined): string | undefined {
  const example = useContext(Examples);
  const [, bump] = useState(0);
  const want = !example && who ? who : null;
  useEffect(() => {
    if (!want) return;
    const f = () => bump((n) => n + 1);
    facesArrived.add(f);
    if (!faceCache.has(want) && !facesWanted.has(want)) {
      facesWanted.add(want);
      facesSoon ??= setTimeout(askFaces, 30); // everyone on the page, in one ask
    }
    return () => void facesArrived.delete(f);
  }, [want]);
  return want ? faceCache.get(want) || undefined : undefined;
}

// A person as Contacts shows them: their picture (useFace) when there is one, else their initials on a soft gradient,
// the color fixed by the name (shared/avatar.ts). who: their key in Your People, or their name, to find a picture by;
// left out, initials only (an artist, a channel).
export function Avatar({ name, size = 32, who }: { name: string; size?: number; who?: string | null }) {
  const pic = useFace(who);
  const ini = initials(name);
  return (
    <span className={`avatar${pic ? ' pictured' : ''}`} style={{ width: size, height: size, fontSize: size * 0.4, ...tone(toneOf(name)) }} aria-hidden data-pictured={pic ? 'yes' : undefined}>
      {pic ? <img src={pic} alt="" draggable={false} /> : ini || <Glyph name="person" size={Math.round(size * 0.56)} />}
    </span>
  );
}

// A number that counts up to its value (and from one value to the next). `id` remembers what was last shown, so going
// back to a page doesn't count it up again.
const shownNums = new Map<string, number>();
function useCountUp(to: number, id?: string, ms = 900): number {
  const instant = () => reducedMotion() || document.visibilityState !== 'visible';
  const start = id && shownNums.has(id) ? shownNums.get(id)! : instant() ? to : 0;
  const [v, setV] = useState(start);
  const cur = useRef(start);
  useEffect(() => {
    if (instant() || cur.current === to) {
      cur.current = to;
      setV(to);
      if (id) shownNums.set(id, to);
      return;
    }
    const a = cur.current, t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      cur.current = a + (to - a) * (1 - (1 - k) ** 4);
      setV(cur.current);
      if (k < 1) raf = requestAnimationFrame(tick);
      else if (id) shownNums.set(id, to);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return v;
}
// Numbers under a scope remember what they showed apart from Explore's own (the welcome page's example tiles).
const NumScope = createContext('');
export function Num({ value, id, format = (n) => count(Math.round(n)) }: { value: number; id?: string; format?: (n: number) => string }) {
  const scope = useContext(NumScope);
  return <span className="tnum">{format(useCountUp(value, id && scope + id))}</span>;
}
const pct = (n: number) => `${Math.round(n)}%`;
// "1 trip", "2 trips", "1,240 people": a number and the word that goes with it.
export const counted = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const word = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);
// A chart's unit for one: "messages" -> "message", "searches" -> "search", "steps on average" -> "step on average".
export function unitOf(n: number, unit: string): string {
  if (n !== 1 || unit === 'km') return unit;
  const [w, ...rest] = unit.split(' ');
  return [w.replace(/ies$/, 'y').replace(/(ch|sh|x)es$/, '$1').replace(/(?<!s)s$/, ''), ...rest].join(' ');
}
// "Pacific time" for "America/Los_Angeles"; "your time zone" when it has no plain name.
export function zoneName(tz: string): string {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value;
    if (!name || /^GMT/.test(name)) return tz === 'UTC' ? 'UTC' : 'your time zone';
    return name === 'Coordinated Universal Time' ? 'UTC' : name.replace(/ Time$/, ' time');
  } catch {
    return 'your time zone';
  }
}

// Big numbers with small labels over them, the way Health and Fitness show a summary.
export type BigStat = { label: string; value: number | string; id?: string; format?: (n: number) => string; sub?: string; onClick?: () => void };
export function BigStats({ items }: { items: (BigStat | false | null | undefined)[] }) {
  return (
    <div className="big-stats">
      {items.filter((s): s is BigStat => !!s).map((s) => {
        const body = (
          <>
            <div className="big-label">{s.label}</div>
            <div className="big-value">{typeof s.value === 'number' ? <Num value={s.value} id={s.id} format={s.format} /> : s.value}</div>
            {s.sub && <div className="big-sub">{s.sub}</div>}
          </>
        );
        return s.onClick ? <button key={s.label} className="big-stat clickable" onClick={s.onClick}>{body}</button> : <div key={s.label} className="big-stat">{body}</div>;
      })}
    </div>
  );
}

export function Eyebrow({ glyph, children }: { glyph: string; children: ReactNode }) {
  return <div className="art-eyebrow"><Glyph name={glyph} size={13} strokeWidth={2.1} />{children}</div>;
}

// A rounded card for a chart or a list, with its title (and a short note) above.
export function Panel({ title, note, right, children, testId, className = '' }: { title?: string; note?: ReactNode; right?: ReactNode; children: ReactNode; testId?: string; className?: string }) {
  return (
    <section className={`panel ${className}`} data-testid={testId}>
      {(title || right) && (
        <header className="panel-head">
          <div>{title && <h3>{title}</h3>}{note && <p>{note}</p>}</div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

// A segmented control whose selection slides from one choice to the next.
export function Segmented<T extends string>({ items, value, onChange, glass }: { items: { id: T; label: ReactNode; testId?: string }[]; value: T; onChange: (v: T) => void; glass?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  const measure = () => {
    const el = ref.current?.querySelector<HTMLElement>('button[aria-selected=true]');
    setThumb(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
  };
  useLayoutEffect(() => {
    measure();
    // In a row that scrolls, keep the chosen one in sight.
    const box = ref.current, el = box?.querySelector<HTMLElement>('button[aria-selected=true]');
    if (box && el && (el.offsetLeft < box.scrollLeft || el.offsetLeft + el.offsetWidth > box.scrollLeft + box.clientWidth)) {
      box.scrollTo({ left: el.offsetLeft - box.clientWidth / 2 + el.offsetWidth / 2, behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
  }, [value, items.map((i) => i.id).join()]);
  useEffect(() => { // and again when the control changes size (a window resized, a count's digits changed)
    if (!ref.current) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [value]);
  return (
    <div className={`segmented sliding ${glass ? 'glass' : ''}`} role="tablist" ref={ref}>
      {thumb && <span className="seg-thumb" style={{ transform: `translateX(${thumb.x - 2}px)`, width: thumb.w }} />}
      {items.map((it) => (
        <button key={it.id} role="tab" aria-selected={value === it.id} className={value === it.id ? 'on' : ''} onClick={() => onChange(it.id)} data-testid={it.testId}>{it.label}</button>
      ))}
    </div>
  );
}

// The one year picker, on every page that has years: the year before and after, and a menu of them all, newest
// first, after "All Years" where the page also shows all of them at once. From All Years, the year before is the
// latest.
export function YearPicker({ years, value, onChange, all, testId }: { years: string[]; value: string; onChange: (y: string) => void; all?: boolean; testId: string }) {
  // The year picked, at once: some pages' value is the year they show, which follows once it's loaded, and the next click
  // goes on from the one picked.
  const [picked, setPicked] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) { // changed on the page (a year's column clicked): shown with it, not a moment after
    setWas(value);
    setPicked(value);
  }
  const at = years.indexOf(picked);
  const earlier = picked === 'all' ? years[0] : at >= 0 ? years[at + 1] : undefined;
  const later = at > 0 ? years[at - 1] : undefined;
  const choose = (y: string) => {
    setPicked(y);
    onChange(y);
  };
  return (
    <div className="year-picker" role="group" aria-label="Year">
      <button className="icon-btn" disabled={!earlier} onClick={() => earlier && choose(earlier)} title="The year before" aria-label="The year before" data-testid={`${testId}-prev`}>
        <Glyph name="chevronLeft" size={14} />
      </button>
      <select className="select" value={picked} onChange={(e) => choose(e.target.value)} aria-label="Year" data-testid={testId}>
        {all && <option value="all">All Years</option>}
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
      <button className="icon-btn" disabled={!later} onClick={() => later && choose(later)} title="The year after" aria-label="The year after" data-testid={`${testId}-next`}>
        <Glyph name="chevronRight" size={14} />
      </button>
    </div>
  );
}

// Horizontal bars with the value at the end: few enough rows that each can carry its number. A row with `hover` (a
// photo card's handlers) shows that instead of a tooltip.
function HBars({ rows, unit }: { rows: { key: string; label: string; value: number; onClick?: () => void; on?: boolean; hover?: object }[]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="hbars">
      {rows.map((r, i) => {
        const El = r.onClick ? 'button' : 'div';
        return (
          <El key={r.key} className={`hbar ${r.on ? 'on' : ''}`} onClick={r.onClick} title={r.hover ? undefined : `${r.label}: ${count(r.value)} ${unitOf(r.value, unit)}`}
            aria-label={`${r.label}: ${count(r.value)} ${unitOf(r.value, unit)}`} {...r.hover}>
            <span className="hbar-label">{r.label}</span>
            <span className="hbar-track"><span className="hbar-fill" style={{ width: `${Math.min(100, Math.max(1.5, (r.value / max) * 100))}%`, animationDelay: `${i * 45}ms` }} /></span>
            <span className="hbar-value">{count(r.value)}</span>
          </El>
        );
      })}
    </div>
  );
}

// Countries as flags: Photos gives a country's English name, and the region names the system knows map back to
// their two-letter codes.
let FLAGS: Map<string, string> | null = null;
const FLAG_ALIAS: Record<string, string> = {
  'hong kong': 'HK', macao: 'MO', macau: 'MO', 'czech republic': 'CZ', turkey: 'TR', 'côte d\'ivoire': 'CI', 'ivory coast': 'CI',
  myanmar: 'MM', burma: 'MM', congo: 'CG', 'democratic republic of the congo': 'CD', 'palestinian territories': 'PS', 'vatican city': 'VA',
};
export function flagOf(country: string): string | null {
  const norm = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/’/g, '\'').trim();
  if (!FLAGS) {
    FLAGS = new Map(Object.entries(FLAG_ALIAS));
    try {
      const dn = new Intl.DisplayNames(['en'], { type: 'region' });
      for (let a = 65; a < 91; a++) {
        for (let b = 65; b < 91; b++) {
          const code = String.fromCharCode(a, b);
          if (Intl.getCanonicalLocales(`und-${code}`)[0] !== `und-${code}`) continue; // a country's old code (East Germany's reads "Germany"), which has no flag
          const n = dn.of(code);
          if (n && n !== code && !FLAGS.has(norm(n))) FLAGS.set(norm(n), code);
        }
      }
    } catch {
      /* no region names: no flags */
    }
  }
  const code = FLAGS.get(norm(country));
  return code ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : null;
}

// ---------------------------------------------------------------- home

// The day's covers: one photo from each year that has any, the most recent years first.
function otdCovers(d: OnThisDay | null, n: number): number[] {
  if (!d) return [];
  const out = d.years.filter((y) => y.photos.sample.length).map((y) => y.photos.sample[0]);
  for (const y of d.years) for (const r of y.photos.sample.slice(1)) if (out.length < n && !out.includes(r)) out.push(r);
  return out.slice(0, n);
}

let homeSeen = false;

// A bento of tiles that show up at once and fill in as each artifact is built (one at a time, in this order), showing
// how far each has got until then. Opening a tile mid-build joins that build.
function Home({ ctx }: { ctx: Ctx }) {
  const today = new Date();
  const md = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const otd = useArtifact<OnThisDay>('on-this-day', [md]);
  const people = useArtifact<People>('people');
  const places = useArtifact<Places>('places');
  const core = useArtifact<CoreMemories>('core'); // at the top, so built right after what it reads (people, places)
  const rhythms = useArtifact<Rhythms>('rhythms');
  const firsts = useArtifact<Firsts>('firsts');
  const made = useArtifact<Made>('made');
  const groupChats = useArtifact<GroupChats>('groups');
  const journeys = useArtifact<Journeys>('journeys');
  const yearStory = useArtifact<YearStory>('year');
  const stream = useArtifact<Stream>('stream');
  const listening = useArtifact<Listening>('listening');
  const movement = useArtifact<Movement>('movement');
  const curiosity = useArtifact<Curiosity>('curiosity');
  const watching = useArtifact<Watching>('watching');
  const theyKnow = useArtifact<TheyKnow>('they-know');
  const world = useArtifact<World>('world').data;
  const example = !!useContext(Examples);
  const [enter, setEnter] = useState(() => example || (!homeSeen && !passing)); // the tiles rise in the first time only (an example's always), and not under a visit
  useEffect(() => {
    if (!example) homeSeen = true;
    // Once they have, a tile pinned or unpinned moves without rising in again.
    const t = setTimeout(() => setEnter(false), 2000);
    return () => clearTimeout(t);
  }, []);
  const covers = useMemo(() => otdCovers(otd.data, 4), [otd.data]);
  if ([otd, people].some((x) => x.error === NOTHING_YET)) return <EmptyLibrary ctx={ctx} />;
  // A tile without enough to say opens what it needs instead (never an example's: they have it all).
  const lock = (id: HomeId, a: { data: unknown }) => !example && lockedBy(id, a.data);
  const go = (id: HomeId, a: { data: unknown }) => (el: HTMLElement) => ctx.open(lock(id, a) ? { id: 'locked', tile: id } : { id }, el);
  const tiles: HomeTile[] = [
    { id: 'core', a: core, look: 'night', body: core.data && <CoreTile d={core.data} /> },
    { id: 'year', a: yearStory, look: yearStory.data && yearShots(yearStory.data).length ? 'photo' : 'mesh', body: yearStory.data && <YearTile d={yearStory.data} /> },
    { id: 'on-this-day', a: otd, look: covers.length > 0 ? 'photo' : undefined, body: otd.data && <OtdTile d={otd.data} covers={covers} /> },
    { id: 'people', a: people, body: people.data && <PeopleTile d={people.data} /> },
    { id: 'places', a: places, body: places.data && <PlacesTile d={places.data} world={world} /> },
    { id: 'they-know', a: theyKnow, body: theyKnow.data && <TheyKnowTile d={theyKnow.data} /> },
    { id: 'listening', a: listening, body: listening.data && <ListeningTile d={listening.data} /> },
    { id: 'movement', a: movement, body: movement.data && <MovementTile d={movement.data} /> },
    { id: 'curiosity', a: curiosity, body: curiosity.data && <CuriosityTile d={curiosity.data} /> },
    { id: 'journeys', a: journeys, look: 'night', body: journeys.data && <JourneysTile d={journeys.data} world={world} /> },
    { id: 'watching', a: watching, body: watching.data && <WatchingTile d={watching.data} /> },
    { id: 'rhythms', a: rhythms, body: rhythms.data && <RhythmsTile d={rhythms.data} /> },
    { id: 'groups', a: groupChats, body: groupChats.data && <GroupsTile d={groupChats.data} /> },
    { id: 'firsts', a: firsts, body: firsts.data && <FirstsTile d={firsts.data} /> },
    { id: 'made', a: made, body: made.data && <MadeTile d={made.data} /> },
    { id: 'stream', a: stream, body: stream.data && <StreamTile d={stream.data} /> },
  ];
  // Pinned tiles first, under their own heading, then the rest in their usual order: each a bento of its own, its tiles
  // sized to leave no gaps (shared/bento.ts) in three columns and in two.
  const pins = ctx.pins;
  const pinned = (pins?.ids ?? []).map((id) => tiles.find((t) => t.id === id)).filter((t): t is HomeTile => !!t);
  const rest = tiles.filter((t) => !pinned.includes(t));
  const bento = (list: HomeTile[], from: number, testId: string) => {
    const wide = pack(list.map((t) => HOME_TILES[t.id]), 3), narrow = pack(list.map((t) => HOME_TILES[t.id]), 2);
    return (
      <div className={`bento ${enter ? 'enter' : ''}`} data-testid={testId}>
        {list.map((t, j) => (
          <Tile key={t.id} id={t.id} i={from + j} a={t.a} onOpen={go(t.id, t.a)} look={t.look} locked={lock(t.id, t.a)} size={[wide[j], narrow[j]]} snap={ctx.snap}
            pin={pins && { on: pinned.includes(t), toggle: () => pins.toggle(t.id) }}>{t.body}</Tile>
        ))}
      </div>
    );
  };
  return (
    <div className="explore-home" data-testid="explore-home">
      <header className="large-title">
        <div className="large-eyebrow">{today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <h2>Explore</h2>
      </header>
      {pinned.length > 0 && <h3 className="bento-head">Pinned</h3>}
      {pinned.length > 0 && bento(pinned, 0, 'explore-pinned')}
      {pinned.length > 0 && rest.length > 0 && <h3 className="bento-head">Everything Else</h3>}
      {rest.length > 0 && bento(rest, pinned.length, 'explore-tiles')}
      <p className="explore-foot"><Glyph name="lock" size={11} /> Made on this Mac. Nothing here leaves it unless you ask your assistant.</p>
    </div>
  );
}

// Before anything is read: what Explore will be, and the sources that bring the most of it, each one a click away. While
// this Mac is read the first time, that it's on its way.
const FIRST_SOURCES = ['imessage', 'photos', 'iphone_backup', 'browser_history', 'google_takeout', 'spotify'];
function EmptyLibrary({ ctx }: { ctx: Ctx }) {
  const reading = firstRead(ctx.snap?.sources ?? []).length > 0;
  const here = FIRST_SOURCES.filter((id) => ctx.snap?.sources.find((v) => v.id === id)?.section !== 'unavailable');
  return (
    <div className="stagger" data-testid="explore-empty">
      <section className="locked-hero">
        <div className="lock-ring"><Glyph name="compass" size={34} strokeWidth={1.6} /></div>
        <h2>{reading ? 'Reading this Mac' : 'Nothing to explore yet'}</h2>
        <p>{reading ? 'Your people, places and years show up here when it’s done.' : 'Once a source is read, your people, places and years show up here.'}</p>
        {reading && ctx.snap && <p><TimeLeft snap={ctx.snap} /></p>}
      </section>
      <SourceRows ids={here} ctx={ctx} title={reading ? 'What brings the most' : 'Where to start'} note={reading ? '' : 'These bring the most.'} />
    </div>
  );
}

// Sources, each with how it's doing and a button that shows it in the main window.
function SourceRows({ ids, ctx, title, note }: { ids: string[]; ctx: Ctx; title: string; note?: string }) {
  const sources = ids.map((s) => ctx.snap?.sources.find((v) => v.id === s)).filter((v): v is NonNullable<typeof v> => !!v);
  if (!sources.length) return null;
  return (
    <Panel title={title} note={note}>
      {sources.map((v) => (
        <div key={v.id} className="person-row lock-source" data-testid={`unlock-${v.id}`}>
          <SourceIcon id={v.id} size={30} />
          <span className="person-main"><span className="truncate person-name">{v.name}</span><span className="person-sub">{v.status}</span></span>
          {ctx.onSource && v.section !== 'unavailable' && <Button onClick={() => ctx.onSource!(v.id)} testAction={`unlock-${v.id}`}>{v.section === 'done' || v.section === 'working' ? 'Show' : 'Add It…'}</Button>}
        </div>
      ))}
    </Panel>
  );
}

// look: 'photo' (a photo behind it), 'mesh' (a bright gradient) and 'night' (a dark map) carry white text; the rest keep the
// card's own, each with a picture of what it holds: faces, a map, logos, medals, words.
// locked: built, but without enough to say: greyed, with what it needs.
type HomeTile = { id: HomeId; a: { k: string; error: string | null; data: unknown }; look?: 'photo' | 'mesh' | 'night'; body: ReactNode };

// size: columns and rows, in three columns and in two. pin: its pin, which shows when the pointer is over it.
// It's a button that holds a button (its pin), so it's a button by its role.
function Tile({ id, i, a, onOpen, look, locked, size, pin, snap, children }: { id: HomeId; i: number; a: HomeTile['a']; onOpen: (el: HTMLElement) => void;
  look?: HomeTile['look']; locked?: boolean; size: [Placed, Placed]; pin?: { on: boolean; toggle: () => void }; snap?: Snapshot; children?: ReactNode }) {
  const art = ART[id];
  const [wide, narrow] = size;
  return (
    <div role="button" tabIndex={0} className={`explore-tile t-${id} ${look && !locked ? `photo ${look}` : ''} ${locked ? 'locked' : ''} ${returnTo === id ? 'morph' : ''}`}
      style={{ ...tone(art.tone), '--i': i, '--w3': wide.w, '--h3': wide.h, '--w2': narrow.w, '--h2': narrow.h, '--vt': `tile-${id}` } as CSSProperties}
      onClick={(e) => onOpen(e.currentTarget)} onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onOpen(e.currentTarget);
      }}
      data-testid={`explore-card-${id}`} data-ready={a.data ? 'yes' : 'no'} data-locked={locked ? 'yes' : undefined} data-pinned={pin?.on ? 'yes' : undefined}>
      <Eyebrow glyph={art.glyph}>{art.title}</Eyebrow>
      {pin && <PinButton on={pin.on} title={art.title} onClick={pin.toggle} className="tile-pin" testId={`explore-pin-${id}`} size={13} />}
      {a.data ? <div className="tile-body appear-soft">{locked ? <LockedTile id={id} data={a.data} snap={snap} /> : children}</div> : a.error ? <div className="tile-note">{a.error}</div> : <TileProgress k={a.k} />}
    </div>
  );
}

// A tile while its artifact is on its way: a bar not yet started while it waits its turn, then how far it is.
function TileProgress({ k }: { k: string }) {
  const p = useProgress(k);
  const waiting = !!p?.place;
  return (
    <div className="tile-progress" data-testid="tile-progress" data-state={waiting ? 'waiting' : p?.started ? 'building' : 'loading'}>
      <div className="shimmer" />
      <div className="tile-note">Getting ready…</div>
      <ProgressBar value={waiting ? 0 : p?.part} small />
    </div>
  );
}

function TileNum({ value, unit, id, text }: { value?: number; unit: string; id?: string; text?: string }) {
  return <div className="tile-num"><b>{text ?? <Num value={value ?? 0} id={id} />}</b> <span>{unit}</span></div>;
}

function OtdTile({ d, covers }: { d: OnThisDay; covers: number[] }) {
  const faces = [...new Map(d.years.flatMap((y) => y.messages.threads).map((t) => [t.key ?? t.name, t])).values()].slice(0, 10);
  const ys = d.years.length, photos = d.years.reduce((a, y) => a + y.photos.count, 0), videos = d.years.reduce((a, y) => a + (y.photos.videos ?? 0), 0);
  return (
    <>
      {covers.length > 0 ? <div className="tile-bg settle"><Mosaic ids={covers} /></div>
        // No photos that day: the faces of who you wrote to; with nothing at all, the day's own picture.
        : faces.length > 0 ? <TileBubbles items={faces} value={(t) => t.messages ** 0.6} testId="otd-faces" render={(t, size) => <Avatar name={t.name} who={t.key ?? (t.group ? null : t.name)} size={size} />} />
          : <div className="otd-none" aria-hidden><Glyph name="calendar" size={54} strokeWidth={1.2} /></div>}
      <div className="tile-front bottom">
        <div className="tile-title">{d.label}</div>
        <div className="tile-sub">
          {ys ? <><Num value={ys} id="home-otd-years" /> {word(ys, 'year')}</> : 'Nothing yet on this day'}
          {photos > videos && <> · <Num value={photos - videos} id="home-otd-photos" /> {word(photos - videos, 'photo')}</>}
          {videos > 0 && <> · <Num value={videos} id="home-otd-videos" /> {word(videos, 'video')}</>}
        </div>
      </div>
    </>
  );
}

// A tile's circles, packed into the room left in it (explore_media's packCircles, sized by area): its people's faces,
// or its artists. Only a picture: the tile opens its page.
function TileBubbles<T>({ items, value, render, testId, cap: most = 0.3 }: { items: T[]; value: (x: T) => number; render: (x: T, d: number, i: number) => ReactNode; testId?: string; cap?: number }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const values = items.map(value);
  const placed = useMemo(() => {
    // A few circles would each be huge: none wider than three fifths of the room, drawn in toward the middle.
    const out = packCircles(values, size.w, size.h);
    const big = Math.max(0, ...out.map((c) => c.r)), cap = Math.min(size.w, size.h) * most;
    if (big <= cap) return out;
    const k = cap / big, cx = size.w / 2, cy = size.h / 2;
    return out.map((c) => ({ x: cx + (c.x - cx) * k, y: cy + (c.y - cy) * k, r: c.r * k }));
  }, [values.join(','), size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className="tile-bubbles" data-testid={testId} aria-hidden>
      {placed.map((c, i) => (
        <span key={i} className="tile-bubble" style={{ left: c.x - c.r, top: c.y - c.r, width: 2 * c.r, height: 2 * c.r, animationDelay: `${120 + i * 45}ms` }}>
          {render(items[i], 2 * c.r, i)}
        </span>
      ))}
    </div>
  );
}

// Your people: everyone you talk to most as a cluster of faces, the more messages the bigger, over the top three.
function PeopleTile({ d }: { d: People }) {
  return (
    <>
      <TileNum value={d.people.length} unit={d.people.length === 1 ? 'person' : 'people'} id="home-people" />
      <TileBubbles items={d.people.slice(0, 12)} value={(p) => p.messages ** 0.6} testId="tile-faces"
        render={(p, size) => <Avatar name={p.name} who={p.key} size={size} />} />
      <div className="tile-people">
        {d.people.slice(0, 3).map((p, i) => (
          <div key={p.key} className="tp" style={{ animationDelay: `${120 + i * 60}ms` }} title={`${p.name}: ${counted(p.messages, 'message')}`}>
            <Avatar name={p.name} who={p.key} size={28} /><span className="truncate">{short(p.name)}</span><span className="num">{count(p.messages)}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function PlacesTile({ d, world }: { d: Places; world: World | null }) {
  const n = Object.keys(d.countries).length;
  return (
    <>
      {d.points.length > 0 && <div className="tile-bg map-bg"><MapView points={d.points} world={world} mini pins /></div>}
      <div className="tile-front">
        <TileNum value={n} unit={n === 1 ? 'country' : 'countries'} id="home-countries" />
        <div className="tile-sub"><Num value={d.trips.length} id="home-trips" /> {word(d.trips.length, 'trip')} · <Num value={d.places} id="home-places" /> {word(d.places, 'place')}</div>
      </div>
    </>
  );
}

function RhythmsTile({ d }: { d: Rhythms }) {
  const r = d.kinds.messages ?? Object.values(d.kinds)[0];
  if (!r) return <div className="tile-note">Not enough yet.</div>;
  return (
    <>
      <TileNum text={hourLabel(r.peak_hour)} unit="busiest hour" />
      <div className="tile-sub">{r.label}, by day and hour</div>
      <MiniHeat grid={r.grid} />
    </>
  );
}

// Firsts: a few of your medals, as the page draws them (explore_more's Medal): the newest of each kind, the newest biggest.
const MEDAL_KINDS: FirstKind[] = ['person', 'country', 'app', 'place', 'project', 'milestone'];
function FirstsTile({ d }: { d: Firsts }) {
  const picks = useMemo(() => {
    const newest = [...d.items].sort((a, b) => msOf(b.ts) - msOf(a.ts));
    const out = MEDAL_KINDS.map((k) => newest.find((x) => x.kind === k)).filter((x): x is FirstItem => !!x);
    for (const x of newest) if (out.length < 5 && !out.includes(x)) out.push(x);
    return out.slice(0, 5).sort((a, b) => msOf(b.ts) - msOf(a.ts));
  }, [d.items]);
  return (
    <>
      <TileNum value={d.items.length} unit={word(d.items.length, 'first')} id="home-firsts" />
      {picks.length > 0 && <TileBubbles items={picks} value={(x) => (x === picks[0] ? 1.8 : 1)} testId="tile-medals" cap={0.42}
        render={(x, size) => <span className="tile-medal" title={`${x.what}, ${dayLabel(x.ts.slice(0, 10))}`}><Medal c={{ i: x, also: [] }} size={size} /></span>} />}
    </>
  );
}

// Apps, as their icons, packed into a tile's room: the more, the bigger (What You Made's, the stream's).
// Those with a logo of their own, when there are enough of them; else every one, a letter for those without.
function TileLogos({ apps, testId, most = 9 }: { apps: { name: string; n: number }[]; testId: string; most?: number }) {
  const has = useHasLogo();
  const pictured = apps.filter((a) => has(appIcon(a.name)));
  const shown = (pictured.length >= 4 ? pictured : apps).slice(0, most);
  return (
    <TileBubbles items={shown} value={(a) => Math.log2(2 + a.n)} testId={testId}
      render={(a, size) => <span className="tile-logo" title={`${a.name}: ${count(a.n)}`}><SourceIcon id={appIcon(a.name)} name={a.name} size={Math.round(size * 0.84)} /></span>} />
  );
}

// What you made things in: Git for commits, each AI app, and Notes, Notion or Documents for writing.
function madeApps(d: Made): { name: string; n: number }[] {
  const n = new Map<string, number>();
  const add = (name: string, k: number) => k > 0 && n.set(name, (n.get(name) ?? 0) + k);
  add('Git', (d.projects ?? []).reduce((a, p) => a + p.commits, 0));
  for (const apps of Object.values(d.ai ?? {})) for (const [app, k] of Object.entries(apps)) if (app !== 'Other') add(app, k);
  for (const w of d.writing ?? []) add(w.from, 1);
  return [...n].map(([name, k]) => ({ name, n: k })).sort((a, b) => b.n - a.n).slice(0, 8);
}

function MadeTile({ d }: { d: Made }) {
  const apps = useMemo(() => madeApps(d), [d]);
  const active = Object.values(d.days).filter((c) => Object.entries(c).some(([k, n]) => k !== 'photos' && n)).length;
  return (
    <div className="tile-split">
      <div>
        {d.streak.days > 1 ? <TileNum value={d.streak.days} unit="days in a row, your longest" id="home-streak" /> : <TileNum value={active} unit={`${word(active, 'day')} you made something`} id="home-made-days" />}
        <div className="tile-sub">{d.streak.days > 1 ? `Your longest streak${d.streak.start ? `, in ${monthYear(d.streak.start)}` : ''}` : 'Code, writing and posts'}</div>
        {d.streak.days > 1 && <div className="tile-sub"><Num value={active} id="home-made-active" /> {word(active, 'day')} you made something</div>}
      </div>
      {apps.length > 1 && <div className="tile-logos-room"><TileLogos apps={apps} testId="tile-made-apps" /></div>}
      <MiniCalendar days={d.days} weeks={22} />
    </div>
  );
}

// Tile previews, in the tile's own color: lighter is less.
function toneBin(values: number[]) {
  const b = binner(values);
  return (v: number) => `mini-${b(v)}`;
}

function MiniHeat({ grid }: { grid: number[][] }) {
  const bin = toneBin(grid.flat());
  return (
    <div className="mini-heat" aria-hidden>
      {grid.flatMap((row, w) => row.map((v, h) => <i key={`${w}-${h}`} className={bin(v)} style={{ animationDelay: `${120 + (w + h) * 14}ms` }} />))}
    </div>
  );
}

function MiniCalendar({ days, weeks }: { days: Made['days']; weeks: number }) {
  const end = new Date();
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - ((end.getDay() + 6) % 7) - (weeks - 1) * 7);
  const cells: { d: string; v: number; col: number }[] = [];
  for (let t = new Date(start), i = 0; t <= end; t.setDate(t.getDate() + 1), i++) {
    const c = days[iso(t)];
    cells.push({ d: iso(t), col: Math.floor(i / 7), v: c ? Object.entries(c).reduce((a, [k, n]) => a + (k === 'photos' ? 0 : n ?? 0), 0) : 0 });
  }
  const bin = toneBin(cells.map((c) => c.v));
  return (
    <div className="mini-cal" style={{ gridTemplateColumns: `repeat(${weeks}, 1fr)` }} aria-hidden>
      {cells.map((c) => <i key={c.d} className={bin(c.v)} style={{ animationDelay: `${120 + c.col * 22}ms` }} />)}
    </div>
  );
}

// ---------------------------------------------------------------- on this day

function OnThisDayView({ ctx }: { ctx: Ctx }) {
  const [shown, setShown] = useKept('day', () => iso(new Date()));
  const day = new Date(`${shown}T12:00:00`);
  const setDay = (d: Date) => setShown(iso(d));
  const md = `${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const { data, error, loading, k } = useArtifact<OnThisDay>('on-this-day', [md]);
  const away = (n: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);
  const shift = (n: number) => setDay(away(n));
  const near = data && !data.years.length && data.date === md ? data.nearest : undefined;
  const covers = useMemo(() => otdCovers(data, 5), [data]);
  const today = new Date();
  const isToday = day.getMonth() === today.getMonth() && day.getDate() === today.getDate();
  const ys = data?.years.length ?? 0;
  const example = useIsExample();
  // Opened from Home's picture of a year: down to that year, once, when the page is open.
  const [at, setAt] = useKept<string | null>('year', null);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at || !ys) return;
    return onceOpen(() => {
      page.current?.querySelector(`[data-testid=otd-year][data-year="${at}"]`)?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
      setAt(null);
    });
  }, [at, ys]);
  useEffect(() => {
    if (!example && ys) markTried('day'); // one of Home's things to try, once there was a day to look back on
  }, [ys, example]);
  return (
    <div className="stagger" ref={page} data-testid="explore-on-this-day">
      <section className={`explore-hero otd-hero ${covers.length ? 'photo' : 'tinted'}`} style={tone('red')}>
        {covers.length > 0 && <div className="hero-bg settle"><Mosaic ids={covers} /></div>}
        <Eyebrow glyph="calendar">On This Day</Eyebrow>
        <div className="hero-front">
          <div className="otd-switch">
            <h2 className="hero-title">{day.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</h2>
            <button className="glass-btn" onClick={() => shift(-1)} aria-label="The day before"><Glyph name="chevronLeft" size={15} strokeWidth={2.2} /></button>
            <button className="glass-btn" onClick={() => shift(1)} aria-label="The day after"><Glyph name="chevronRight" size={15} strokeWidth={2.2} /></button>
            {loading && data && <Spinner size={14} />}
          </div>
          <div className="hero-sub">
            {data && (ys ? `${counted(ys, 'year')} of this day` : 'Nothing on this day')}
            {!isToday && <button className="glass-pill" onClick={() => setDay(new Date())}>Today</button>}
          </div>
        </div>
      </section>
      {!data ? <Building k={k} what="on-this-day" error={error} /> : !data.years.length
        ? (
          <div className="empty" data-testid="otd-none"><h2>Nothing on {data.label}</h2>No photos, messages or anything else on this day in your data.
            {near && (near.before || near.after) && (
              <div className="empty-actions">
                {near.before && <Button onClick={() => shift(-near.before!)} testAction="otd-nearest-before"><Glyph name="chevronLeft" size={12} /> {monthDay(away(-near.before))}</Button>}
                {near.after && <Button onClick={() => shift(near.after!)} testAction="otd-nearest-after">{monthDay(away(near.after))} <Glyph name="chevronRight" size={12} /></Button>}
              </div>
            )}
          </div>
        )
        : <div className="memories stagger" key={data.date} style={{ opacity: loading ? 0.5 : 1 }}>{data.years.map((y) => <Memory key={y.year} y={y} ctx={ctx} />)}</div>}
    </div>
  );
}

const MADE_ONE: Record<MadeKind, string> = { code: 'Commit', ai: 'AI conversation', writing: 'Note or document', posts: 'Post', photos: 'Photo' };
const monthDay = (d: Date) => d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
// A call's length the way Phone shows it: "17 min", "1 min" for less.
const callLength = (min: number) => (min > 0 ? `${Math.max(1, Math.round(min))} min` : 'missed');

// Chips, the first few and the rest a click away.
function MoreChips<T>({ items, first, keep, render }: { items: T[]; first: number; keep: string; render: (x: T) => ReactNode }) {
  const [all, setAll] = useKept(keep, false);
  return (
    <div className="chips">
      {(all ? items : items.slice(0, first)).map(render)}
      {!all && items.length > first && <button className="chip more" onClick={() => setAll(true)}>{count(items.length - first)} more</button>}
    </div>
  );
}
const MADE_GLYPH: Record<MadeKind, string> = { code: 'code', ai: 'sparkle', writing: 'note', posts: 'bubble', photos: 'photo' };
const MADE_TONE: Record<MadeKind, string> = { code: 'purple', ai: 'orange', writing: 'yellow', posts: 'pink', photos: 'blue' };

// What was made of one kind (or what was in Calendar) that day: the first few, then how many more, a click away.
function MadeOfKind({ g, keep, onRecord }: { g: MadeGroup; keep: string; onRecord: (rowid: number) => void }) {
  const [all, setAll] = useKept(keep, false);
  const event = g.kind === 'event';
  const one = g.kind === 'event' ? 'Calendar' : MADE_ONE[g.kind];
  const badge = <span className="glyph-badge small" style={tone(g.kind === 'event' ? 'red' : MADE_TONE[g.kind])}><Glyph name={g.kind === 'event' ? 'calendar' : MADE_GLYPH[g.kind]} size={12} /></span>;
  return (
    <>
      {[...g.first, ...(all ? g.rest : [])].map((m) => (
        <button key={m.rowid} className="made-item" data-testid="otd-made" data-kind={g.kind} onClick={() => onRecord(m.rowid)} title={m.title || (event ? undefined : one)}>
          {badge}<span className="truncate">{m.title || (event ? '' : one)}</span><em>{one}</em>
        </button>
      ))}
      {g.rest.length > 0 && (
        <button className="made-item more" data-testid="otd-made-more" data-kind={g.kind} aria-expanded={all} onClick={() => setAll(!all)}>
          <span>{all ? 'Show Less' : `${count(g.rest.length)} more ${g.kind === 'event' ? word(g.rest.length, 'event', 'events') : word(g.rest.length, ...MADE_UNIT[g.kind])}`}</span>
          <Glyph name="chevronRight" size={10} strokeWidth={2.4} />
        </button>
      )}
    </>
  );
}

// One year of the day, like a memory: its photos, then the people as faces and everything else as chips.
// "12 photos and 2 videos", "1 video": a day's pictures, of which `videos` are videos.
function photosAndVideos(all: number, videos: number): string {
  const photos = all - videos;
  return [photos && counted(photos, 'photo'), videos && counted(videos, 'video')].filter(Boolean).join(' and ');
}

function Memory({ y, ctx }: { y: OnThisDayYear; ctx: Ctx }) {
  const [all, setAll] = useKept(`photos-${y.date}`, false);
  const [allFaces, setAllFaces] = useKept(`faces-${y.date}`, false);
  const when = new Date(`${y.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const now = new Date();
  const head = y.ago === 0 ? (y.date === iso(now) ? 'Today' : y.date === iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)) ? 'Yesterday' : 'This year')
    : y.ago === 1 ? 'A year ago' : `${y.ago} years ago`;
  const ids = y.photos.ids ?? y.photos.sample;
  const faces = allFaces ? y.messages.threads : y.messages.threads.slice(0, 12);
  return (
    <section className="memory" data-testid="otd-year" data-year={y.year}>
      <header className="memory-head">
        <h3>{head}</h3>
        <span>{when}{y.photos.places.length ? ` · ${y.photos.places.slice(0, 2).join(', ')}` : ''}</span>
      </header>
      {y.photos.sample.length > 0 && (all
        ? <Thumbs rowids={ids} onRecord={ctx.onRecord} size={120} keep={`photos-${y.date}`} />
        : <Strip ids={y.photos.sample} total={y.photos.count} onRecord={ctx.onRecord} onMore={() => setAll(true)} />)}
      <div className="pills">
        {y.photos.count > 0 && <span className="pill" style={tone('yellow')} data-testid="otd-photos-pill"><Glyph name="photo" size={13} />{photosAndVideos(y.photos.count, y.photos.videos ?? 0)}</span>}
        {y.messages.count > 0 && <span className="pill" style={tone('green')}><Glyph name="bubble" size={13} />{counted(y.messages.count, 'message')}</span>}
        {y.calls.length > 0 && <span className="pill" style={tone('green')}><Glyph name="phone" size={13} />{counted(y.calls.length, 'call')}</span>}
        {y.search_count > 0 && <span className="pill" style={tone('blue')}><Glyph name="search" size={13} />{count(y.search_count)} {y.search_count === 1 ? 'search' : 'searches'}</span>}
        {y.watch_count > 0 && <span className="pill" style={tone('red')}><Glyph name="video" size={13} />{count(y.watch_count)} {y.watch_count === 1 ? 'video' : 'videos'} watched</span>}
        {y.steps ? <span className="pill" style={tone('orange')}><Glyph name="wave" size={13} />{counted(y.steps, 'step')}</span> : null}
      </div>
      <div className="memory-grid">
        {y.messages.threads.length > 0 && (
          <div className="memory-part wide">
            <h4>Talking to</h4>
            <div className="faces">
              {faces.map((t, i) => (
                <button key={t.rowid} className="face" data-testid="otd-thread" data-group={t.group ? 'yes' : undefined} onClick={() => ctx.onConversation(t.rowid)}
                  title={`${t.name}${t.group ? ' (a group)' : ''}: ${counted(t.messages, 'message')}${t.apps?.length ? ` in ${andList(t.apps)}` : ''}`}
                  style={{ animationDelay: `${Math.min(i, 12) * 50}ms` }}>
                  <span className="face-pic">{t.group ? <GroupAvatar names={(t.members?.length ?? 0) >= 2 ? t.members! : []} size={48} /> : <Avatar name={t.name} who={t.key ?? t.name} size={48} />}<span className="face-count">{count(t.messages)}</span></span>
                  <span className="face-name">{short(t.name)}</span>
                </button>
              ))}
              {faces.length < y.messages.threads.length && (
                <button className="face more" onClick={() => setAllFaces(true)}><span className="face-pic"><span className="face-more">+{count(y.messages.threads.length - faces.length)}</span></span><span className="face-name">More</span></button>
              )}
            </div>
          </div>
        )}
        {y.calls.length > 0 && (
          <div className="memory-part">
            <h4>Calls</h4>
            <MoreChips items={y.calls} first={6} keep={`calls-${y.date}`} render={(c) => (
              <button key={c.rowid} className="chip" onClick={() => ctx.onRecord(c.rowid)} title={c.name}><Glyph name="phone" size={12} /><span className="truncate">{short(c.name)}</span><em>{callLength(c.minutes)}</em></button>)} />
          </div>
        )}
        {y.searches.length > 0 && (
          <div className="memory-part">
            <h4>You searched</h4>
            <MoreChips items={y.searches} first={8} keep={`searches-${y.date}`} render={(s) => (
              <button key={s.rowid} className="chip" onClick={() => ctx.onRecord(s.rowid)} title={s.text}><Glyph name="search" size={12} /><span className="truncate">{s.text}</span></button>)} />
          </div>
        )}
        {(y.made.length > 0 || y.events.length > 0) && (
          <div className="memory-part">
            <h4>Made and planned</h4>
            <div className="made-list">
              {madeGroups(y).map((g) => <MadeOfKind key={g.kind} g={g} keep={`made-${g.kind}-${y.date}`} onRecord={ctx.onRecord} />)}
            </div>
          </div>
        )}
        {y.watch_count > 0 && (
          <div className="memory-part">
            <h4>Watched on YouTube</h4>
            {y.watched.length ? <MoreChips items={y.watched} first={5} keep={`watched-${y.date}`} render={(w) => (
              <button key={w.rowid} className="chip" onClick={() => ctx.onRecord(w.rowid)} title={w.title}><Glyph name="video" size={12} /><span className="truncate">{w.title}</span></button>)} />
              : <div className="chips"><span className="chip muted">No titles</span></div>}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- people

function PeopleView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<People>('people');
  const [q, setQ] = useKept('q', '');
  const [sort, setSort] = useKept<'messages' | 'recent' | 'longest'>('sort', 'messages');
  const [all, setAll] = useKept('all', false);
  const [orbitYear, setOrbitYear] = useKept('orbit-year', 'all');
  const [sharing, setSharing] = useState(false);
  const examples = useContext(Examples);
  const list = useMemo(() => {
    if (!data) return [];
    const f = q.trim().toLowerCase();
    const xs = data.people.filter((p) => !f || p.name.toLowerCase().includes(f));
    if (sort === 'recent') xs.sort((a, b) => msOf(b.last?.ts) - msOf(a.last?.ts));
    else if (sort === 'longest') xs.sort((a, b) => (msOf(a.first?.ts) || Infinity) - (msOf(b.first?.ts) || Infinity));
    else xs.sort((a, b) => b.messages - a.messages || b.calls - a.calls);
    return xs;
  }, [data, q, sort]);
  if (!data) return <Building k={k} what="people" error={error} />;
  const years = Object.keys(data.circle).sort().reverse();
  const openP = (p: { key: string; name: string }) => ctx.open({ id: 'person', key: p.key, name: p.name });
  const shown = all || q ? list : list.slice(0, 60);
  const apps = new Set(data.people.flatMap((p) => Object.keys(p.apps)));
  const lifeYears = [...years].reverse();
  return (
    <div className="stagger" data-testid="explore-people">
      <section className="explore-hero tinted people-hero" style={tone('green')}>
        <Eyebrow glyph="people">Your People</Eyebrow>
        <div className="hero-split">
          <div>
            <div className="hero-num"><b><Num value={data.people.length} id="people-count" /></b> <span>{word(data.people.length, 'person', 'people')}</span></div>
            <div className="hero-sub"><Num value={data.total_messages} id="people-messages" /> one-on-one {word(data.total_messages, 'message')}, across {counted(apps.size, 'app')} and your calls</div>
          </div>
          <div className="avatar-stack" aria-hidden>
            {data.people.slice(0, 7).map((p, i) => <span key={p.key} style={{ zIndex: 10 - i, animationDelay: `${200 + i * 60}ms` }}><Avatar name={p.name} who={p.key} size={46} /></span>)}
          </div>
        </div>
      </section>
      <div className="section-row">
        <h3 className="section-title">Your circle</h3>
        <div className="spacer" />
        {!examples && years.length > 0 && <Button testAction="share-people" title="A picture of who you talked to most each year, to send to friends" onClick={() => setSharing(true)}><Glyph name="share" size={13} />Share…</Button>}
      </div>
      <p className="section-note">Everyone you've talked to one on one, around you: the more you talked, the nearer. Drag along the years, or play them, to watch people come and go.</p>
      {sharing && <PeopleShareSheet data={data} onClose={() => setSharing(false)} />}
      <PeopleOrbit people={data.people} year={orbitYear} onYear={setOrbitYear} onOpen={openP} />
      <h3 className="section-title">Everyone</h3>
      <div className="explore-bar">
        <div className="search-wrap"><Glyph name="search" size={13} /><input className="search-field" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} data-testid="people-search" /></div>
        <Segmented value={sort} onChange={setSort} items={[{ id: 'messages', label: 'Most Messages' }, { id: 'recent', label: 'Most Recent' }, { id: 'longest', label: 'Known Longest' }]} />
      </div>
      <div className="panel list-panel">
        {shown.length > 0 && <div className="list-axis"><span>Your years together</span><LifelineAxis years={lifeYears} /></div>}
        {shown.map((p) => <PersonRow key={p.key} p={p} years={lifeYears} onOpen={() => openP(p)} />)}
        {!shown.length && <div className="list-empty">No one matches “{q}”</div>}
      </div>
      {!all && !q && list.length > shown.length && <div className="more-row"><Button onClick={() => setAll(true)}>Show All {count(list.length)}</Button></div>}
    </div>
  );
}

function PersonRow({ p, years, onOpen }: { p: Person; years: string[]; onOpen: () => void }) {
  const since = p.first ? p.first.ts.slice(0, 4) : null;
  return (
    <button className="person-row" data-testid="person-row" onClick={onOpen} title={p.name}>
      <Avatar name={p.name} who={p.key} size={34} />
      <span className="person-main">
        <span className="truncate person-name">{p.name}</span>
        <span className="person-sub">{counted(p.messages, 'message')}{p.calls ? ` · ${counted(p.calls, 'call')}` : ''}{p.photos ? ` · ${counted(p.photos, 'photo')} together` : ''}{since ? ` · since ${since}` : ''}</span>
      </span>
      <Lifeline years={years} by={p.years} tint={toneOf(p.name)} />
      <Glyph name="chevronRight" size={12} className="row-chevron" />
    </button>
  );
}

function PersonView({ ctx, k }: { ctx: Ctx; k: string }) {
  const { data, error, k: building } = useArtifact<PersonDetail>('person', [k]);
  const people = useArtifact<People>('people').data;
  const p = people?.people.find((x) => x.key === k || x.aliases?.includes(k)); // by any name Your People made them one by
  if (!data || !p) return <Building k={building} what="person" error={error} name={p?.name} />;
  // The story of you two, month by month: yours and theirs (or, from an older library, every message as one).
  const story = data.story ?? Object.fromEntries(Object.entries(data.months).map(([m, apps]) => [m, [Object.values(apps).reduce((x, y) => x + y, 0), 0, 0]]));
  const ms = Object.keys(story).sort();
  const up = Object.fromEntries(ms.map((m) => [m, story[m][0]])), down = Object.fromEntries(ms.map((m) => [m, story[m][1]]));
  const sides = ms.some((m) => story[m][1] > 0) && ms.some((m) => story[m][0] > 0);
  const peak = ms.reduce((best, m) => (!best || story[m][0] + story[m][1] > story[best][0] + story[best][1] ? m : best), '');
  const both = p.starts_me + p.starts_them;
  const apps = Object.keys(p.apps).map((a) => APP_LABEL[a] ?? a);
  if (p.calls) apps.push('Phone');
  const firstTs = p.first?.ts, lastTs = p.last?.ts;
  const them = p.name.split(/\s+/)[0] || p.name;
  const lc = data.longest_call;
  const span = firstTs && lastTs ? Math.max(0, Number(lastTs.slice(0, 4)) - Number(firstTs.slice(0, 4))) : 0;
  return (
    <div className="stagger" data-testid="explore-person">
      <section className="explore-hero tinted person-hero" style={tone(toneOf(p.name))}>
        <Avatar name={p.name} who={p.key} size={88} />
        <h2 className="hero-title">{p.name}</h2>
        {firstTs && <div className="person-since">Since {monthYear(firstTs)}{span > 0 ? ` · ${counted(span, 'year')}` : ''}</div>}
        <div className="app-chips">{apps.map((a) => <span key={a} className="app-chip">{a}</span>)}</div>
        <div className="hero-actions">
          {data.first && <button className="glass-pill big" onClick={() => ctx.onConversation(data.first!)}><Glyph name="bubble" size={13} />First Conversation{firstTs && <>{' '}<em>{monthYear(firstTs)}</em></>}</button>}
          {data.last && <button className="glass-pill big" onClick={() => ctx.onConversation(data.last!)}><Glyph name="bubble" size={13} />Latest Conversation{lastTs && <>{' '}<em>{monthYear(lastTs)}</em></>}</button>}
        </div>
      </section>
      <BigStats items={[
        { label: 'Messages', value: p.messages, sub: p.first ? `since ${monthYear(p.first.ts)}` : undefined },
        p.calls > 0 && { label: 'Calls', value: p.calls, sub: p.call_minutes >= 120 ? `${count(Math.round(p.call_minutes / 60))} hours` : counted(p.call_minutes, 'minute') },
        p.photos > 0 && { label: 'Photos together', value: p.photos },
        !!lc && { label: 'Longest call', value: Math.round(lc.minutes) >= 60 ? `${Math.floor(Math.round(lc.minutes) / 60)}h${Math.round(lc.minutes) % 60 ? ` ${Math.round(lc.minutes) % 60}m` : ''}` : `${Math.max(1, Math.round(lc.minutes))} min`, sub: monthYear(lc.ts), onClick: () => ctx.onRecord(lc.rowid) },
      ]} />
      {ms.length > 0 && (
        <Panel title="The story of you two" note={`${sides ? `Yours above the line, ${them}'s below, month by month` : 'Month by month'}${data.photo_count ? ', with photos together as dots' : ''}. Click a month to read it.`} className="story-panel">
          <StoryWave months={ms} up={up} down={sides ? down : undefined} upLabel={sides ? 'from you' : 'messages'} downLabel={`from ${them}`}
            photos={data.photo_months} marks={peak ? [{ month: peak, label: `Busiest: ${monthLabel(peak)}`, glyph: 'sparkle' }] : []}
            onMonth={data.story ? (m) => ctx.onConversation(story[m][2]) : undefined} />
        </Panel>
      )}
      <div className="two-col">
        <Panel title="Who reaches out" note="Who starts, and who writes more">
          <div className="seesaws">
            {both > 0 && <Seesaw title="Starts the conversation" left={p.starts_me} right={p.starts_them} leftName="You" rightName={p.name} rightWho={p.key} verb="start" testId="seesaw-starts" />}
            <Seesaw title="Writes more" left={p.sent} right={p.messages - p.sent} leftName="You" rightName={p.name} rightWho={p.key} verb="write" testId="seesaw-writes" />
          </div>
        </Panel>
        <Panel title="When you talk" note="Around the clock, your time">
          <HourClock hours={data.hours} />
        </Panel>
      </div>
      {((data.words?.length ?? 0) > 0 || (data.emoji?.length ?? 0) > 0) && (
        <Panel title="Words you both use" note="Click one for the first time either of you said it.">
          <WordDuet words={data.words ?? []} emoji={data.emoji ?? []} them={p.name} onWord={(r) => ctx.onConversation(r)} />
        </Panel>
      )}
      {data.photos.length > 0 && (
        <Panel title="Photos together" note={`${counted(data.photo_count, 'photo')} they're named in, the latest first`}>
          <PhotoGrid rowids={[...data.photos].reverse()} onRecord={ctx.onRecord} size={92} first={24} keep="photos" />
        </Panel>
      )}
      {data.busiest_days.length > 0 && (
        <Panel title="Your biggest days" note="The days you talked most. Click one to read it">
          <DayCards days={data.busiest_days} onOpen={ctx.onConversation} />
        </Panel>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- places and trips

function PlacesView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<Places>('places');
  const world = useArtifact<World>('world').data;
  const example = useIsExample();
  const [sharing, setSharing] = useState(false);
  if (!data) return <Building k={k} what="places" error={error} />;
  if (!data.points.length) return <div className="empty"><h2>No photos with a place</h2>Places come from where your photos were taken.</div>;
  // The map through the years, home and away, every trip, and a passport (explore_places.tsx).
  return (
    <div className="stagger" data-testid="explore-places">
      <PlacesHero data={data} world={world} onRecord={ctx.onRecord}
        share={!example && <Button testAction="share-places" title="A map of where you've been, or your passport, as a picture to send to friends" onClick={() => setSharing(true)}><Glyph name="share" size={13} />Share…</Button>} />
      {sharing && <PlacesShareSheet data={data} world={world} onClose={() => setSharing(false)} />}
      <PlacesBody data={data} onOpen={(t) => ctx.open({ id: 'trip', trip: t })} onRecord={ctx.onRecord} />
    </div>
  );
}

// A trip by its places: "Kyoto and Tokyo, Japan"; one across countries by its cities alone ("Paris and London"), or by
// its countries when no city is known.
export function tripTitle(t: { places: string[]; countries: string[] }) {
  const cs = t.countries.filter(Boolean);
  if (!t.places[0]) return cs.length ? andList(cs.slice(0, 3)) : 'A trip';
  const where = andList(t.places.slice(0, 2));
  return cs.length === 1 ? `${where}, ${cs[0]}` : where;
}
// "Mar 3 to 5, 2025", "Dec 30, 2024 to Jan 2, 2025"
export function shortRange(a: string, b: string) {
  if (a === b) return dayLabel(a);
  const da = new Date(`${a}T12:00:00`), db = new Date(`${b}T12:00:00`);
  if (da.getFullYear() !== db.getFullYear()) return rangeLabel(a, b);
  const sameMonth = da.getMonth() === db.getMonth();
  return `${da.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} to ${db.toLocaleDateString(undefined, sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}, ${db.getFullYear()}`;
}

function TripView({ ctx, trip: t }: { ctx: Ctx; trip: Trip }) {
  const world = useWorld();
  const example = useIsExample();
  const [sharing, setSharing] = useState(false);
  return (
    <div className="stagger" data-testid="explore-trip">
      {sharing && <TripShareSheet t={t} world={world} onClose={() => setSharing(false)} />}
      <section className={`explore-hero trip-hero ${t.sample.length ? 'photo' : 'tinted'}`} style={tone('teal')}>
        {t.sample.length > 0 && <div className="hero-bg settle"><Mosaic ids={t.sample} /></div>}
        <TripStamp t={t} />
        <Eyebrow glyph="pin">Trip</Eyebrow>
        <div className="hero-front">
          <h2 className="hero-title">{tripTitle(t)}</h2>
          <div className="hero-sub">{shortRange(t.start, t.end)} · {counted(t.days, 'day')}</div>
        </div>
        {!example && <span className="trip-share"><Button testAction="share-trip" title="This trip as a postcard, or day by day, as a picture to send to friends" onClick={() => setSharing(true)}><Glyph name="share" size={13} />Share…</Button></span>}
      </section>
      <BigStats items={[
        { label: 'Days', value: t.days },
        { label: 'Photos', value: t.photos },
        { label: 'Farthest from home', value: t.farthest_km, format: (n) => `${count(Math.round(n))} km` },
        t.money > 0 && { label: 'Splitwise and Venmo', value: t.money, sub: `${word(t.money, 'record')} those days` },
      ]} />
      <TripDays t={t} world={world} onRecord={ctx.onRecord} />
      <PhotoGrid rowids={t.photo_ids ?? t.sample} onRecord={ctx.onRecord} size={140} first={48} keep="photos" />
      <div className="two-col">
        {!t.route?.length && <Panel title="Places">
          <div className="chips">
            {t.countries.map((c) => <span key={`c-${c}`} className="chip static"><span className="flag-sm">{flagOf(c) ?? '🌐'}</span>{c}</span>)}
            {t.places.map((p) => <span key={`p-${p}`} className="chip static"><Glyph name="pin" size={12} />{p}</span>)}
          </div>
        </Panel>}
        {t.people.length > 0 && (
          <Panel title="Who you talked to">
            <div className="faces">
              {t.people.map((p, i) => (
                <button key={p.key} className="face" onClick={() => ctx.open({ id: 'person', key: p.key, name: p.name })} title={`${p.name}: ${counted(p.messages, 'message')}`} style={{ animationDelay: `${Math.min(i, 12) * 50}ms` }}>
                  <span className="face-pic"><Avatar name={p.name} who={p.key} size={48} /><span className="face-count">{count(p.messages)}</span></span>
                  <span className="face-name">{short(p.name)}</span>
                </button>
              ))}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

// A Mercator map of where your photos were taken, drawn from bundled coastlines (data/world_land.json): no tiles,
// nothing fetched. Dots are places (about 10 km across), sized by photos. `mini` is the home tile's: no controls,
// filling its box.
// pins (a mini map's): a photo pinned at the three places with the most, far enough apart to each be seen.
export function MapView({ points, world, onRecord, mini, inset, pins }: { points: Places['points']; world: World | null; onRecord?: (n: number) => void; mini?: boolean; inset?: boolean; pins?: boolean }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [zoom, setZoom] = useKept<'yours' | 'world'>(mini || inset ? null : 'map-zoom', 'yours');
  const hover = usePhotoHover();
  const width = size.w;
  const height = mini ? size.h : inset ? 230 : Math.round(Math.min(500, Math.max(320, width * 0.5)));
  const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * Math.PI) / 360)) * (180 / Math.PI);
  const view = useMemo(() => {
    let [x0, x1, y0, y1] = [-180, 180, merc(-58), merc(78)];
    let un = (lon: number) => lon;
    if (zoom === 'yours' && points.length) {
      // Fit the places where 98% of the photos are, so one far-off stray doesn't zoom the map out to the world.
      const sorted = [...points].sort((a, b) => b.photos - a.photos);
      const total = points.reduce((a, p) => a + p.photos, 0);
      let acc = 0;
      const core = sorted.filter((p) => (acc += p.photos) - p.photos < total * 0.98);
      un = overDateLine(core.map((p) => p.lon));
      x0 = Math.min(...core.map((p) => un(p.lon))); x1 = Math.max(...core.map((p) => un(p.lon)));
      y0 = Math.min(...core.map((p) => merc(p.lat))); y1 = Math.max(...core.map((p) => merc(p.lat)));
      const pad = Math.max(2, (x1 - x0) * 0.08, (y1 - y0) * 0.08);
      [x0, x1, y0, y1] = [x0 - pad, x1 + pad, y0 - pad, y1 + pad];
    }
    // Keep the aspect: grow the shorter side.
    const aspect = width / height || 2;
    const w = x1 - x0, h = y1 - y0;
    if (w / h > aspect) { const g = (w / aspect - h) / 2; y0 -= g; y1 += g; } else { const g = (h * aspect - w) / 2; x0 -= g; x1 += g; }
    return { x0, x1, y0, y1, un };
  }, [zoom, points, width, height]);
  const sx = (lon: number) => ((lon - view.x0) / (view.x1 - view.x0)) * width;
  const sy = (lat: number) => ((view.y1 - merc(lat)) / (view.y1 - view.y0)) * height;
  const rings = useMemo(() => (world ? world.rings.flatMap(atDateLine) : []), [world]);
  const land = useMemo(() => {
    if (!rings.length || !width || !height) return '';
    // The land a world over too, for a map past the date line.
    return [0, -360, 360].filter((s) => !s || (s < 0 ? view.x0 < -180 : view.x1 > 180))
      .flatMap((s) => rings.map((r) => `M${r.map(([lon, lat]) => `${sx(lon + s).toFixed(1)},${sy(lat).toFixed(1)}`).join('L')}Z`)).join('');
  }, [rings, view, width, height]);
  const maxP = Math.max(...points.map((p) => p.photos));
  const radius = (n: number) => (mini ? 1.6 + 4.5 * Math.sqrt(n / maxP) : 3 + 10 * Math.sqrt(n / maxP));
  // An inset names its three biggest places (one a name), the way Maps labels a few towns.
  const labelled = useMemo(() => {
    const seen = new Set<string>();
    return [...points].sort((a, b) => b.photos - a.photos).filter((p) => p.place && !seen.has(p.place) && seen.add(p.place)).slice(0, 3);
  }, [points]);
  // Biggest first in the pop-in, smallest drawn last on top.
  const order = useMemo(() => new Map([...points].sort((a, b) => b.photos - a.photos).map((p, i) => [p, i])), [points]);
  const pinned = useMemo(() => {
    if (!pins || !width || !height) return [];
    const out: { p: Places['points'][number]; x: number; y: number }[] = [];
    for (const p of [...points].sort((a, b) => b.photos - a.photos)) {
      const x = sx(view.un(p.lon)), y = sy(p.lat);
      // Clear of the map's faded left side and its edges, and of the pins already placed.
      if (x < width * 0.42 || x > width - 28 || y < 80 || y > height - 8) continue;
      if (out.every((q) => Math.hypot(q.x - x, q.y - y) > 86)) out.push({ p, x, y });
      if (out.length === 3) break;
    }
    return out;
  }, [pins, points, view, width, height]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className={`viz map ${mini ? 'mini' : ''}`} style={mini ? undefined : { height }}>
      {!mini && !inset && (
        <div className="map-bar">
          <Segmented glass value={zoom} onChange={setZoom} items={[{ id: 'yours', label: 'Where You\'ve Been' }, { id: 'world', label: 'World' }]} />
        </div>
      )}
      {width > 0 && height > 0 && (
        <svg width={width} height={height} role="img" aria-label={`Map of ${counted(points.length, 'place')}`}>
          {!mini && <rect width={width} height={height} className="map-sea" />}
          <path d={land} className="map-land" />
          {[...points].reverse().map((p) => {
            const x = sx(view.un(p.lon)), y = sy(p.lat);
            if (x < -20 || x > width + 20 || y < -20 || y > height + 20) return null;
            const delay = { animationDelay: `${150 + Math.min(700, (order.get(p) ?? 0) * 2)}ms` };
            if (mini) return <circle key={`${p.lat},${p.lon}`} cx={x} cy={y} r={radius(p.photos)} className="dot pop" style={delay} />;
            return (
              <g key={`${p.lat},${p.lon}`} className="map-dot" onClick={() => onRecord?.(p.rowid)}
                {...hover.bind({ key: `${p.lat},${p.lon}`, photos: p.sample ?? [p.rowid], title: p.place ?? 'A place', sub: rangeLabel(p.first, p.last),
                  rows: [[count(p.photos), p.photos === 1 ? 'photo' : 'photos'], [count(p.days), p.days === 1 ? 'day' : 'days']], hint: onRecord ? 'Click to open the first photo there' : undefined })}>
                <circle cx={x} cy={y} r={Math.max(12, radius(p.photos))} fill="transparent" />
                <circle cx={x} cy={y} r={radius(p.photos)} className="dot pop" style={delay} />
              </g>
            );
          })}
          {inset && labelled.map((p) => {
            // Beside its dot, or on the other side where it would run off the map.
            const x = sx(view.un(p.lon)), r = radius(p.photos) + 4, left = x + r + p.place!.length * 6.4 > width;
            return <text key={`l-${p.lat},${p.lon}`} x={left ? x - r : x + r} y={sy(p.lat) + 4} textAnchor={left ? 'end' : 'start'} className="map-label">{p.place}</text>;
          })}
        </svg>
      )}
      {pinned.map(({ p, x, y }, i) => <MapPin key={`${p.lat},${p.lon}`} p={p} x={x} y={y} i={i} />)}
      {!mini && hover.card}
    </div>
  );
}

// A photo from a place, pinned on a mini map the way Photos' map shows one, its name over it.
function MapPin({ p, x, y, i }: { p: Places['points'][number]; x: number; y: number; i: number }) {
  const t = useThumbs([p.rowid], 240);
  const src = t.get(p.rowid);
  return (
    <span className="map-pin" style={{ left: x, top: y, animationDelay: `${450 + i * 120}ms` }} data-testid="map-pin">
      {p.place && <span className="map-pin-name">{p.place.split(',')[0]}</span>}
      <span className="map-pin-pic">{src ? <img src={src} alt="" draggable={false} /> : <Glyph name="photo" size={13} />}</span>
    </span>
  );
}

// A coastline that crosses the date line jumps from 180° to -180° and back; drawn as one ring, those jumps would be
// lines across the whole map. Cut it there into pieces, each closing along the date line (Wrangel Island, Chukotka).
export function atDateLine(r: [number, number][]): [number, number][][] {
  const jump = (i: number) => Math.abs(r[i][0] - r[i - 1][0]) > 180;
  const first = r.findIndex((_, i) => i > 0 && jump(i));
  if (first < 0) return [r];
  const rot = [...r.slice(first), ...r.slice(0, first)];
  const out: [number, number][][] = [[rot[0]]];
  for (let i = 1; i < rot.length; i++) {
    if (Math.abs(rot[i][0] - rot[i - 1][0]) > 180) out.push([]);
    out[out.length - 1].push(rot[i]);
  }
  return out.filter((x) => x.length > 2);
}

// The coastlines (they come with the app), for a map outside Explore.
export const useWorld = () => useArtifact<World>('world').data;

// ---------------------------------------------------------------- rhythms

// The page itself is in explore_rhythms.tsx.
function RhythmsView() {
  return <RhythmsPage />;
}

// ---------------------------------------------------------------- firsts

const FIRST_TABS: [FirstKind | 'all', string][] = [['all', 'All'], ['person', 'People'], ['place', 'Places'], ['country', 'Countries'], ['project', 'Projects'], ['app', 'Apps']];
// What kind of first, over the thing itself: "First photo in" / "Japan".
export const FIRST_LEAD: Record<FirstKind, (i: FirstItem) => string> = {
  person: () => 'First message with',
  place: (i) => (/^(home|work)$/i.test(i.what) ? 'First photo at' : 'First photo in'), // Photos names your own addresses
  country: () => 'First photo in',
  project: () => 'First commit to',
  app: () => 'First seen',
  milestone: () => 'Milestone',
};
export const FIRST_GLYPH: Record<FirstKind, string> = { person: 'person', place: 'pin', country: 'globe', project: 'code', app: 'layers', milestone: 'sparkle' };
export const FIRST_TONE: Record<FirstKind, string> = { person: 'green', place: 'red', country: 'teal', project: 'purple', app: 'blue', milestone: 'orange' };

export function FirstBadge({ i }: { i: FirstItem }) {
  if (i.kind === 'person') return <Avatar name={i.what} who={i.what} size={38} />;
  const flag = i.kind === 'country' ? flagOf(i.what) : null;
  if (flag) return <span className="glyph-badge flag-badge">{flag}</span>;
  return <span className="glyph-badge" style={tone(FIRST_TONE[i.kind])}><Glyph name={FIRST_GLYPH[i.kind]} size={17} strokeWidth={2} /></span>;
}

function FirstsView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<Firsts>('firsts');
  const [tab, setTab] = useKept<FirstKind | 'all'>('tab', 'all');
  const [flipped, setFlipped] = useKept<string | null>('flipped', null);
  const [year, setYear] = useKept<string | null>('year', null); // opened from a year: its shelf, once
  const cards = useMemo(() => firstCards(data?.items ?? []), [data]);
  const is = (kind: FirstKind) => tab === 'all' || kind === tab || (tab === 'app' && kind === 'milestone');
  // The shelves of one kind hold every one of that kind, a day's places too when they came with a new country.
  const shelved = useMemo(() => (tab === 'all' ? cards : firstCards((data?.items ?? []).filter((i) => is(i.kind)))), [cards, tab]);
  useEffect(() => {
    if (!data || !year) return;
    document.getElementById(`fx-year-${year}`)?.scrollIntoView({ block: 'start' });
    setYear(null);
  }, [data, year]);
  const [first, setFirst] = useKept<FirstItem | null>('first', null); // opened from Home at one: down to it and turned over, once
  useEffect(() => {
    if (!data || !first) return;
    return onceOpen(() => {
      const c = cards.find((x) => firstKey(x.i) === firstKey(first)) ?? cards.find((x) => x.i.ts.slice(0, 10) === first.ts.slice(0, 10) && x.also.includes(first.what));
      if (c) pick(c);
      setFirst(null);
    });
  }, [data, first]);
  const pick = (c: FirstCard) => {
    const key = firstKey((shelved.find((x) => firstKey(x.i) === firstKey(c.i)) ?? shelved.find((x) => x.i.ts.slice(0, 10) === c.i.ts.slice(0, 10)) ?? c).i);
    setFlipped(key);
    requestAnimationFrame(() => document.getElementById(`fx-${key}`)?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }));
  };
  if (!data) return <Building k={k} what="firsts" error={error} />;
  const on = (c: FirstCard) => is(c.i.kind) || (tab === 'place' && c.i.kind === 'country' && c.also.length > 0);
  const since = data.items[0]?.ts;
  return (
    <div className="stagger" data-testid="explore-firsts">
      <section className="explore-hero tinted" style={tone('orange')}>
        <Eyebrow glyph="sparkle">Firsts</Eyebrow>
        <div className="hero-num"><b><Num value={data.items.length} id="firsts-count" /></b> <span>{word(data.items.length, 'first')}</span></div>
        <div className="hero-sub">{since ? `Since ${monthYear(since)}` : ''}</div>
        <FirstsRibbon cards={cards} on={on} onPick={pick} />
      </section>
      <div className="explore-bar">
        <Segmented value={tab} onChange={(t) => { setTab(t); setFlipped(null); }} items={FIRST_TABS.flatMap(([id, label]) => {
          const n = id === 'all' ? data.items.length : (data.counts[id] ?? 0) + (id === 'app' ? data.counts.milestone ?? 0 : 0);
          return n ? [{ id, label: <>{id !== 'all' && <i className="fx-key" style={tone(FIRST_TONE[id])} />}{label} <span>{count(n)}</span></>, testId: `firsts-${id}` }] : [];
        })} />
      </div>
      <p className="section-note">Click an award to turn it over.</p>
      <FirstShelves key={tab} cards={shelved} ctx={ctx} flipped={flipped} setFlipped={setFlipped} />
    </div>
  );
}

// ---------------------------------------------------------------- what you made

const MADE_TABS: (MadeKind | 'all')[] = ['all', 'code', 'writing', 'posts', 'ai', 'photos'];
const MADE_UNIT: Record<MadeKind | 'all', [string, string]> = { all: ['thing you made', 'things you made'], code: ['commit', 'commits'], ai: ['AI conversation', 'AI conversations'],
  writing: ['note or document', 'notes and documents'], posts: ['post', 'posts'], photos: ['photo', 'photos'] };

function MadeView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<Made>('made');
  const [kind, setKind] = useKept<MadeKind | 'all'>('kind', 'all');
  const years = useMemo(() => (data ? Object.keys(data.totals).sort().reverse() : []), [data]);
  const [year, setYear] = useKept<string | null>('year', null);
  if (!data) return <Building k={k} what="made" error={error} />;
  if (!years.length) return <div className="empty"><h2>Nothing yet</h2>Commits, notes, documents, posts and photos show up here.</div>;
  const y = year && years.includes(year) ? year : years[0];
  const value = (c: Partial<Record<MadeKind, number>> | undefined) =>
    !c ? 0 : kind === 'all' ? Object.entries(c).reduce((a, [k, n]) => a + (k === 'photos' ? 0 : n ?? 0), 0) : c[kind] ?? 0;
  const [one, many] = MADE_UNIT[kind];
  const days = Object.entries(data.days).filter(([d]) => d.startsWith(y));
  const active = days.filter(([, c]) => value(c) > 0).length;
  const kinds = MADE_TABS.filter((k) => k === 'all' || Object.values(data.totals).some((t) => t[k]));
  const made = kinds.filter((k): k is MadeKind => k !== 'all');
  const busiest = kind !== 'all' ? data.busiest[kind] : undefined;
  const everActive = Object.values(data.days).filter((c) => Object.entries(c).some(([k, n]) => k !== 'photos' && n)).length;
  return (
    <div className="stagger" data-testid="explore-made">
      <section className="explore-hero tinted" style={tone('purple')}>
        <Eyebrow glyph="code">What You Made</Eyebrow>
        <div className="hero-split">
          <div>
            {data.streak.days > 1
              ? <div className="hero-num"><b><Num value={data.streak.days} id="made-streak" /></b> <span>days in a row, your longest</span></div>
              : <div className="hero-num"><b><Num value={everActive} id="made-ever" /></b> <span>{word(everActive, 'day')} you made something</span></div>}
            <div className="hero-sub">{data.streak.days > 1 && data.streak.start ? `Your longest streak: ${rangeLabel(data.streak.start, data.streak.end!)}` : 'Code, writing, posts and AI conversations'}</div>
          </div>
          <div className="hero-aside"><b><Num value={everActive} id="made-ever-2" /></b><span>{word(everActive, 'day')} you made something</span></div>
        </div>
      </section>
      <div className="explore-bar">
        <Segmented value={kind} onChange={setKind} items={kinds.map((k) => ({ id: k, label: k === 'all' ? (made.includes('photos') ? 'All but Photos' : 'Everything') : data.labels[k], testId: `made-${k}` }))} />
        <YearPicker years={years} value={y} onChange={setYear} testId="made-year" />
      </div>
      <BigStats items={[
        { label: `Days in ${y}`, value: active, id: `made-days-${kind}`, sub: `with ${many}` },
        { label: `In ${y}`, value: value(data.totals[y]), id: `made-total-${kind}`, sub: word(value(data.totals[y]), one, many) },
        busiest && { label: 'Busiest day ever', value: busiest.count, sub: dayLabel(busiest.date), onClick: () => ctx.onRecord(busiest.rowid) },
      ]} />
      <Panel title={`${y}, day by day`} note="Click a day to see it in Your Stream.">
        <MadeCalendar year={Number(y)} days={data.days} kind={kind} kinds={made} streak={data.streak} onDay={(d) => ctx.open({ id: 'stream', month: d.slice(0, 7), day: d })} />
        <div className="viz-foot"><MadeLegend kinds={made} kind={kind} /></div>
      </Panel>
      {(kind === 'all' || kind === 'code') && !!data.projects?.length && (
        <Panel title="Your projects" note="Each from its first commit to its last, darker in busier months. Click one to open its latest commit." testId="made-projects-panel">
          <ProjectLanes projects={data.projects} year={y} onRecord={ctx.onRecord} />
        </Panel>
      )}
      {(kind === 'all' || kind === 'writing') && !!data.writing?.length && (
        <Panel title={`What you wrote in ${y}`} note="Every note and document, oldest first, as tall as it is long" testId="made-writing-panel">
          <WritingShelf key={y} pieces={data.writing} year={y} onRecord={ctx.onRecord} />
        </Panel>
      )}
      {(kind === 'all' || kind === 'ai') && !!data.ai?.[y] && (
        <Panel title={`Which AI you talked with in ${y}`} testId="made-ai-panel">
          <AiApps apps={data.ai[y]} />
        </Panel>
      )}
      <Panel title="Every year" note="Click a year to see it.">
        <YearStacks totals={data.totals} kinds={made} kind={kind} year={y} labels={data.labels} onYear={setYear} />
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- the stream

// Whether an event is still to come this month: one starting after now (an all-day one, after today), such as a plan
// in your calendar. The stream shows those apart, as coming up, after what happened.
function upcoming(e: StreamEvent, now: Date): boolean {
  if (e.all_day) return e.start.slice(0, 10) > iso(now);
  const t = Date.parse(e.start);
  return Number.isFinite(t) && t > now.getTime();
}

function StreamTile({ d }: { d: Stream }) {
  const now = new Date();
  const past = d.events.filter((e) => !upcoming(e, now));
  const coming = d.events.length - past.length;
  // Every day of the month, quiet ones too, as on the page.
  const by = new Map(streamDays(past).map((x) => [x.date, x.events.length]));
  const [y, m] = d.month.split('-').map(Number);
  const days = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => {
    const date = `${d.month}-${String(i + 1).padStart(2, '0')}`;
    return { date, n: by.get(date) ?? 0 };
  });
  const max = Math.max(1, ...days.map((x) => x.n));
  const apps = useMemo(() => {
    const n = new Map<string, number>();
    for (const e of past) n.set(e.app, (n.get(e.app) ?? 0) + 1);
    return [...n].map(([name, k]) => ({ name, n: k })).sort((a, b) => b.n - a.n);
  }, [d.events]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="tile-front">
        <div className="tile-title">{d.label}, as it happened</div>
        <div className="tile-sub">
          {d.months.length ? <>
            <Num value={past.length} id="home-stream" /> {word(past.length, 'event')}{coming > 0 && <> · {count(coming)} coming up</>}
          </> : d.anything ? 'Nothing from this month or earlier' : 'Nothing in your library yet'}
        </div>
      </div>
      {apps.length > 1 && <div className="tile-logos-room stream-logos"><TileLogos apps={apps} testId="tile-stream-apps" most={10} /></div>}
      <div className={`stream-mini ${apps.length > 1 ? 'beside' : ''}`} aria-hidden="true">
        {days.map((x) => <i key={x.date} className={x.n ? '' : 'none'} style={{ height: `${x.n ? Math.max(8, (x.n / max) * 100) : 3}%` }} />)}
      </div>
    </>
  );
}

const dayHead = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const keyOfEvent = (e: StreamEvent) => `${e.start}|${e.kind}|${e.rowids[0]}`;
// A preview line that only says the title again ("Searched “ramen”" under "Searched for “ramen”").
const SMALL_WORDS = new Set(['a', 'an', 'the', 'for', 'to', 'by', 'in', 'of', 'on', 'at', 'and', 'with']);
const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
function repeats(line: string, title: string): boolean {
  const t = new Set(wordsOf(title));
  const ws = wordsOf(line).filter((w) => !SMALL_WORDS.has(w));
  return ws.length > 0 && ws.every((w) => t.has(w));
}

// To a day in the list: at once, not smoothly, and again until it stays there, as the days on the way are drawn for the
// first time and take their real height (content-visibility).
function toDay(date: string) {
  const el = document.getElementById(`stream-day-${date}`);
  if (!el) return;
  let n = 0, was = NaN;
  const go = () => {
    el.scrollIntoView({ block: 'start' });
    const at = el.getBoundingClientRect().top;
    if (++n < 20 && (n < 4 || Math.abs(at - was) > 1)) requestAnimationFrame(go);
    was = at;
  };
  go();
}

// Which of a month's records say each word of a search: an event shows only its first few lines. Null while it looks.
// events: the month as it was last built, so a record that came in since is looked for too.
const NOTHING_SAID: ReadonlyMap<string, Set<number>> = new Map();
function useStreamSaid(month: string | undefined, q: string, events: unknown): ReadonlyMap<string, Set<number>> | null {
  const typed = q.trim();
  const [found, setFound] = useState<{ month: string; typed: string; said: ReadonlyMap<string, Set<number>> } | null>(null);
  useEffect(() => {
    if (!month || !typed) return;
    let live = true;
    const t = setTimeout(() => void api.explore<{ said: Record<string, number[]> }>('stream-find', [month, typed]).then((r) => {
      if (live) setFound({ month, typed, said: isError(r) ? NOTHING_SAID : new Map(Object.entries(r.said).map(([w, ids]) => [w, new Set(ids)])) });
    }), 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [month, typed, events]);
  if (!month || !typed) return NOTHING_SAID;
  return found?.month === month && found.typed === typed ? found.said : null;
}

// A month as it happened: every event in order, day by day, and after them what's still to come. Filter by kind,
// search, jump to a day (the month, the kinds and the days stay at the top as you scroll); open an event to see all
// of it and everything in it. `month` and `day`: the day to open at (a day in What You Made).
function StreamView({ ctx, month: start, day }: { ctx: Ctx; month?: string; day?: string }) {
  const example = !!useContext(Examples); // the welcome tour: made-up events, so nothing here may touch real records
  const [month, setMonth] = useKept<string | null>('month', start ?? null);
  const { data, error, k, loading } = useArtifact<Stream>('stream', month ? [month] : []);
  const [group, setGroup] = useKept('group', 'all');
  const [q, setQ] = useKept('q', '');
  const [openKeys, setOpenKeys] = useKept<Set<string>>('open', () => new Set());
  const [jumped, setJumped] = useKept('jumped', !day);
  const [records, setRecords] = useState<StreamEvent | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(0); // the controls' height: day headings stick below them
  useLayoutEffect(() => {
    const el = controls.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStuck(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!data]);
  const now = useMemo(() => new Date(), [data]);
  // The kinds count what the search finds; the kind chosen narrows that.
  const said = useStreamSaid(example ? undefined : data?.month, q, data);
  const found = useMemo(() => (data?.events ?? []).filter((e) => streamMatches(e, q, said ?? undefined)), [data, q, said]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of found) c[GROUP_OF[e.kind]?.id ?? 'other'] = (c[GROUP_OF[e.kind]?.id ?? 'other'] ?? 0) + 1;
    return c;
  }, [found]);
  const shown = useMemo(() => found.filter((e) => group === 'all' || GROUP_OF[e.kind]?.id === group), [found, group]);
  const days = useMemo(() => streamDays(shown.filter((e) => !upcoming(e, now))), [shown, now]);
  const later = useMemo(() => streamDays(shown.filter((e) => upcoming(e, now))), [shown, now]);
  const allDays = useMemo(() => streamDays(data?.events ?? []), [data]);
  const past = useMemo(() => (data?.events ?? []).filter((e) => !upcoming(e, now)).length, [data, now]);
  // Every day of the month, quiet ones too.
  const monthDays = useMemo(() => {
    if (!data) return [];
    const [y, m] = data.month.split('-').map(Number);
    const n = new Date(y, m, 0).getDate();
    const by = new Map(allDays.map((d) => [d.date, d.events.length]));
    return Array.from({ length: n }, (_, i) => {
      const date = `${data.month}-${String(i + 1).padStart(2, '0')}`;
      return { date, total: by.get(date) ?? 0 };
    });
  }, [data, allDays]);
  const perDay = useMemo(() => {
    const m = new Map<string, Map<string, number>>();
    for (const e of data?.events ?? []) {
      const d = e.start.slice(0, 10), g = GROUP_OF[e.kind]?.id ?? 'other';
      if (!m.has(d)) m.set(d, new Map());
      m.get(d)!.set(g, (m.get(d)!.get(g) ?? 0) + 1);
    }
    return m;
  }, [data]);
  const here = useDayInView(stuck, `${data?.month}|${group}|${q}`);
  // Opened at a day: there, once its month is here.
  useEffect(() => {
    if (jumped || !data || !day || data.month !== day.slice(0, 7)) return;
    setJumped(true);
    requestAnimationFrame(() => toDay(day));
  }, [data, jumped]);
  if (!data) return <Building k={k} what="stream" error={error} />;
  // The month picked, at once: what's shown follows once it's loaded, and the next click goes on from the one picked.
  const chosen = data.months.some((m) => m.month === month) ? month! : data.month;
  const at = data.months.findIndex((m) => m.month === chosen);
  const older = data.months[at + 1], newer = at > 0 ? data.months[at - 1] : undefined;
  const go = (m: string) => {
    setMonth(m);
    setOpenKeys(new Set());
  };
  const toggle = (e: StreamEvent) => setOpenKeys((s) => {
    const n = new Set(s);
    const key = keyOfEvent(e);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  });
  const coming = data.events.length - past;
  const shownOn = new Map([...days, ...later].map((d) => [d.date, d.events.length]));

  // From a day's river: the event opened in the list, brought to the middle and flashed.
  const pick = (e: StreamEvent) => {
    setOpenKeys((s) => new Set(s).add(keyOfEvent(e)));
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-ev="${CSS.escape(keyOfEvent(e))}"]`);
      el?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
      el?.classList.remove('flash');
      requestAnimationFrame(() => el?.classList.add('flash'));
    });
  };
  const listed = [...days, ...later].map((d) => d.date);
  const today = iso(now);
  const dayList = (ds: { date: string; events: StreamEvent[] }[]) => ds.map((d) => (
    <section key={d.date} id={`stream-day-${d.date}`} className="stream-day" data-testid="stream-day">
      <h3 className="stream-day-head"><span>{dayHead(d.date)}</span><span className="stream-day-n">{counted(d.events.length, 'event')}
        <DaySteps prev={listed[listed.indexOf(d.date) - 1]} next={listed[listed.indexOf(d.date) + 1]} onJump={toDay} /></span></h3>
      <DayRiver date={d.date} events={d.events} today={today} onPick={pick} />
      {d.events.map((e) => <EventRow key={keyOfEvent(e)} e={e} open={openKeys.has(keyOfEvent(e))} onToggle={() => toggle(e)} ctx={ctx}
        onRecords={example ? undefined : () => setRecords(e)} />)}
    </section>
  ));
  return (
    <div className="stagger stream-page" data-testid="explore-stream" style={{ '--stream-top': `${stuck}px` } as CSSProperties}>
      <section className="explore-hero tinted" style={tone('teal')}>
        <Eyebrow glyph="stream">Your Stream</Eyebrow>
        <div className="hero-num"><b><Num value={past} id={`stream-n-${data.month}`} /></b> <span>{word(past, 'event')} in {data.label}{coming ? ' so far' : ''}</span></div>
        {coming > 0 && <div className="hero-sub">{count(coming)} coming up</div>}
        <KindsBar events={found} group={group} onGroup={setGroup} />
      </section>
      <div className="stream-controls" ref={controls} data-testid="stream-controls">
        <div className="explore-bar stream-bar">
          <div className="stream-month">
            <button className="icon-btn" disabled={!older} onClick={() => older && go(older.month)} title="Earlier month" aria-label="Earlier month" data-testid="stream-prev"><Glyph name="chevronLeft" size={14} /></button>
            <select className="select" value={chosen} onChange={(e) => go(e.target.value)} aria-label="Month" data-testid="stream-month">
              {(data.months.some((m) => m.month === data.month) ? data.months : [{ month: data.month, records: 0 }, ...data.months])
                .map((m) => <option key={m.month} value={m.month}>{monthLabel(m.month)}</option>)}
            </select>
            <button className="icon-btn" disabled={!newer} onClick={() => newer && go(newer.month)} title="Later month" aria-label="Later month" data-testid="stream-next"><Glyph name="chevronRight" size={14} /></button>
            {loading && <Spinner size={13} />}
          </div>
          <label className="search-wrap"><Glyph name="search" size={13} />
            <input type="search" className="search-field" placeholder="Search this month" value={q} onChange={(e) => setQ(e.target.value)} data-testid="stream-search" />
          </label>
        </div>
        <div className="stream-chips" role="tablist" aria-label="Kinds of events">
          <button role="tab" aria-selected={group === 'all'} className={group === 'all' ? 'on' : ''} onClick={() => setGroup('all')} data-testid="stream-kind-all">Everything <span>{count(found.length)}</span></button>
          {STREAM_GROUPS.filter((g) => counts[g.id] || group === g.id).map((g) => (
            <button key={g.id} role="tab" aria-selected={group === g.id} className={group === g.id ? 'on' : ''} style={shade(g.id)} onClick={() => setGroup(group === g.id ? 'all' : g.id)} data-testid={`stream-kind-${g.id}`}>
              <Glyph name={g.glyph} size={12} /> {g.label} <span>{count(counts[g.id] ?? 0)}</span>
            </button>
          ))}
        </div>
        <DayStrip days={monthDays} perDay={perDay} shownOn={shownOn} group={group} today={iso(now)} here={here} onJump={toDay} />
      </div>
      {!shown.length && !said ? <div className="empty"><Spinner /></div> : !shown.length && <div className="empty" data-testid="stream-none"><h2>No events</h2>{found.length && q ? <>
        Nothing of this kind matches your search. <button className="link" onClick={() => setGroup('all')} data-testid="stream-show-found">Show the {count(found.length)} of other kinds</button></>
        : q ? 'Nothing this month matches your search.' : group !== 'all' ? 'Nothing of this kind this month.'
        : data.months.length ? 'Nothing in your data this month.' : data.anything ? 'Nothing in your library is from this month or earlier.' : 'Nothing in your library yet.'}</div>}
      <div className="stream-list" key={`${data.month}|${group}`}>
        {dayList(days)}
        {later.length > 0 && (
          <div className="stream-later" data-testid="stream-later">
            <h3 className="section-title">Coming up</h3>
            {dayList(later)}
          </div>
        )}
      </div>
      {records && <RecordsSheet e={records} ctx={ctx} onClose={() => setRecords(null)} />}
    </div>
  );
}

function EventRow({ e, open, onToggle, ctx, onRecords }: { e: StreamEvent; open: boolean; onToggle: () => void; ctx: Ctx; onRecords?: () => void }) {
  const g = GROUP_OF[e.kind] ?? STREAM_GROUPS[STREAM_GROUPS.length - 1];
  const glyph = e.kind === 'app' ? (e.device === 'Mac' ? 'laptop' : 'iphone') : e.kind === 'search' ? 'search' : e.kind === 'maps' ? 'pin'
    : e.kind === 'watch' ? 'video' : e.kind === 'ai' ? 'sparkle' : e.kind === 'sleep' ? 'clock' : e.kind === 'mail' ? 'inbox' : g.glyph;
  const until = endOf(e, true);
  const sub = [e.app, e.device, until && `until ${until}`].filter(Boolean).join(' · ');
  const preview = e.lines.filter((l) => !repeats(l, e.title)).slice(0, 2);
  return (
    <div className={`stream-event ${open ? 'open' : ''}`} data-testid="stream-event" data-kind={e.kind} data-ev={keyOfEvent(e)}>
      <button className="stream-row" onClick={onToggle} aria-expanded={open}>
        <span className="stream-time">{e.all_day ? 'All day' : clockOf(e.start)}</span>
        <span className="stream-dot" style={tone(g.tone)}><Glyph name={glyph} size={13} strokeWidth={2} /></span>
        <span className="stream-main">
          <span className="stream-title">{e.title}</span>
          {sub && <span className="stream-sub">{sub}</span>}
          {!open && preview.length > 0 && <span className="stream-preview">{preview.join('  ·  ')}</span>}
        </span>
        <Glyph name="chevronRight" size={11} className="stream-chev" strokeWidth={2.4} />
      </button>
      {open && (
        <div className="stream-more" data-testid="stream-more">
          {e.photos && e.photos.length > 0 && <Thumbs rowids={e.photos} onRecord={ctx.onRecord} size={72} />}
          {e.lines.length > 0 && <ul className="stream-lines">{e.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
          {e.people.length > 0 && <div className="stream-people">With {andList(e.people)}</div>}
          {onRecords && (
            <div className="stream-actions">
              {e.kind === 'conversation' && <Button size="small" onClick={() => ctx.onConversation(e.rowids[0])} testAction="stream-conversation">Open the Conversation</Button>}
              {e.count === 1
                ? <Button size="small" onClick={() => ctx.onRecord(e.rowids[0])} testAction="stream-record">Open</Button>
                : <Button size="small" onClick={onRecords} testAction="stream-records">Show All {count(e.count)}</Button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Everything in an event, each thing opening on its own: a couple of hundred at a time, as you scroll down to them.
const RECORDS_AT_A_TIME = 200;
function RecordsSheet({ e, ctx, onClose }: { e: StreamEvent; ctx: Ctx; onClose: () => void }) {
  const [rows, setRows] = useState<RecordBrief[]>([]);
  const [got, setGot] = useState(0); // how many of the event's have been read
  const [near, setNear] = useState(true); // the end of the list is in sight
  const [failed, setFailed] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const more = got < e.rowids.length;
  const ends = endOf(e);
  // The day a row is the first of, when that isn't the day before it.
  const newDay = (i: number) => {
    const [was, is] = [i ? rows[i - 1].ts : e.start, rows[i].ts].map((t) => t?.slice(0, 10));
    return was && is && was !== is ? is : null;
  };
  useEffect(() => {
    if (!near || !more || failed) return;
    let live = true;
    void api.explore<RecordBrief[]>('records', [e.rowids.slice(got, got + RECORDS_AT_A_TIME).join(',')]).then((r) => {
      if (!live) return;
      if (isError(r)) return setFailed(true);
      setRows((x) => [...x, ...r]);
      setGot(got + RECORDS_AT_A_TIME);
      setNear(false); // until it's looked at again (below): these may have filled the list
    });
    return () => {
      live = false;
    };
  }, [near, got, failed]);
  useEffect(() => {
    const io = new IntersectionObserver((es) => setNear(es[es.length - 1].isIntersecting), { root: end.current!.closest('.stream-recs'), rootMargin: '400px' });
    io.observe(end.current!);
    return () => io.disconnect();
  }, [got]);
  return (
    <Sheet onClose={onClose} testId="stream-records" width={640}>
      <h2>{e.title}</h2>
      <p>{dayHead(e.start.slice(0, 10))}{e.all_day ? '' : `, ${clockOf(e.start)}${ends ? ` to ${ends}` : ''}`}</p>
      <div className="stream-recs">
        {rows.map((r, i) => (
          <Fragment key={r.rowid}>
            {newDay(i) && <h4 className="stream-rec-day" data-testid="stream-rec-day">{dayHead(newDay(i)!)}</h4>}
            <button className="stream-rec" data-testid="stream-rec" onClick={() => (r.message ? ctx.onConversation(r.rowid) : ctx.onRecord(r.rowid))}>
              <span className="stream-time">{r.ts ? clockOf(r.ts) : ''}</span>
              <span className="stream-main">
                <span className="stream-title">{r.title || r.text || kindName(r.kind)}</span>
                <span className="stream-sub">{[r.app, r.who, r.title && r.text ? r.text : null].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          </Fragment>
        ))}
        <div ref={end} className="browse-end">{failed ? <span className="note" data-testid="stream-records-failed"><span>The rest couldn’t be read.</span> <button className="link" onClick={() => setFailed(false)}>Try Again</button></span>
          : more && <Spinner size={12} />}</div>
      </div>
      <div className="sheet-actions"><Button kind="primary" onClick={onClose}>Done</Button></div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- your year

// The tile's pictures: the year's best photos (explore.py year_shots), or one a month from a library read before those.
export const yearShots = (d: YearStory) => (d.photos.best?.length ? d.photos.best : d.photos.months.map((m) => m.rowid));
const REEL_MOVES = 8; // this many photos or more are wider than the tile, and drift by; fewer stand still, side by side
const REEL_SECONDS = 16; // for a photo to go by

// A strip drifting by, without an end: what's in it, twice. It moves as if it always had, by the clock, so the tile
// opens on another part of the year each time (with Reduce Motion it's there, but still).
function Reel({ n, seconds, className = '', testId, children }: { n: number; seconds: number; className?: string; testId?: string; children: ReactNode }) {
  const [at] = useState(() => (Date.now() / 1000) % (n * seconds));
  return (
    <div className={`reel ${className}`} style={{ animationDuration: `${n * seconds}s`, animationDelay: `-${at}s`, transform: `translateX(${(-50 * at) / (n * seconds)}%)` }} data-testid={testId}>
      <div>{children}</div>
      <div>{children}</div>
    </div>
  );
}

// The year in your photos, in the order they were taken.
export function YearPhotos({ ids }: { ids: number[] }) {
  const th = useThumbs(ids, 480);
  const all = ids.every((r) => th.has(r));
  const pics = ids.map((r) => th.get(r)).filter((x): x is string => !!x);
  if (!all || !pics.length) return null; // shown once they've all come, so the strip never shifts
  const imgs = pics.map((src, i) => <img key={i} src={src} alt="" draggable={false} />);
  return pics.length < REEL_MOVES ? <div className="reel-still" data-testid="year-photos">{imgs}</div>
    : <Reel n={pics.length} seconds={REEL_SECONDS} testId="year-photos">{imgs}</Reel>;
}

// A year without photos: the faces of the people you talked to, drifting by; or, with hardly anyone, its days, a bar
// each, as tall as what you did in it.
function YearFaces({ d }: { d: YearStory }) {
  const people = d.people.circle ?? d.people.top;
  if (people.length >= 3) {
    const row = Array.from({ length: Math.ceil(16 / people.length) }, () => people).flat(); // enough of them to be wider than the tile
    return (
      <div className="year-faces" data-testid="year-faces">
        <Reel n={row.length} seconds={7}>{row.map((p, i) => <Avatar key={i} name={p.name} who={p.key} size={72} />)}</Reel>
      </div>
    );
  }
  const days = new Map<string, number>();
  for (const [k, by] of Object.entries(d.days ?? {})) for (const [day, n] of Object.entries(by)) days.set(day, (days.get(day) ?? 0) + (k === 'steps' ? n / 500 : n));
  const top = Math.log1p(Math.max(1, ...days.values()));
  const of = Date.UTC(Number(d.year), 0, 1);
  return (
    <svg className="year-days" viewBox="0 0 366 100" preserveAspectRatio="none" data-testid="year-days">
      {[...days].map(([day, n]) => {
        const i = Math.round((Date.parse(day) - of) / 86_400_000), h = 6 + 58 * (Math.log1p(n) / top);
        return <rect key={day} x={i + 0.15} width={0.7} y={100 - h} height={h} />;
      })}
    </svg>
  );
}

function YearTile({ d }: { d: YearStory }) {
  const shots = yearShots(d);
  const chips: [number, string, string][] = [
    [d.people.count, word(d.people.count, 'person', 'people'), 'people'], [d.trip_count, word(d.trip_count, 'trip'), 'trips'],
    [d.photos.count, word(d.photos.count, 'photo'), 'photos'], [d.travel.km, 'km', 'km'],
  ];
  return (
    <>
      <div className={`tile-bg ${shots.length ? '' : 'mesh-bg'}`} aria-hidden>{shots.length ? <YearPhotos ids={shots} /> : <YearFaces d={d} />}</div>
      <div className="year-tile">
        <div className="year-big"><span className="tnum">{d.year}</span>{d.so_far && <em>so far</em>}</div>
        <div className="year-chips">
          {chips.filter(([n]) => n > 0).map(([n, unit, id]) => <span key={id}><b><Num value={n} id={`home-year-${id}`} /></b> {unit}</span>)}
        </div>
      </div>
      <span className="year-play" aria-hidden><Glyph name="play" size={16} strokeWidth={2.2} /></span>
    </>
  );
}

type Slide = { id: string; tone: string; bg?: ReactNode; body: ReactNode };
const SLIDE_SECONDS = 6.5;

// Your year as a story, the way Replay or Memories plays one: a slide at a time, each a big number and a picture of
// it, moving on by itself (not with Reduce Motion). Click the right side or press → for the next, the left or ← for
// the one before; hold to pause. Below it, every number at once.
// Your Year's numbers, one or many.
export const YEAR_WORD: Record<string, [string, string]> = {
  'people you talked to': ['person you talked to', 'people you talked to'], 'new people': ['new person', 'new people'], trips: ['trip', 'trips'],
  'km traveled': ['km traveled', 'km traveled'], flights: ['flight', 'flights'], countries: ['country', 'countries'],
  'days you made something': ['day you made something', 'days you made something'], steps: ['step', 'steps'], firsts: ['first', 'firsts'],
  messages: ['message', 'messages'], photos: ['photo', 'photos'], videos: ['video', 'videos'], emails: ['email', 'emails'], searches: ['search', 'searches'],
  'pages visited': ['page visited', 'pages visited'], commits: ['commit', 'commits'], 'notes and documents': ['note or document', 'notes and documents'],
  posts: ['post', 'posts'], calls: ['call', 'calls'], 'voice memos': ['voice memo', 'voice memos'], 'AI conversations': ['AI conversation', 'AI conversations'],
  events: ['calendar event', 'calendar events'], payments: ['payment', 'payments'], 'videos watched': ['video watched', 'videos watched'], 'songs played': ['song played', 'songs played'],
};

function YearView({ ctx }: { ctx: Ctx }) {
  const [y, setY] = useKept<string | null>('year', null);
  const { data, error, loading, k } = useArtifact<YearStory>('year', y ? [y] : []);
  const places = useArtifact<Places>('places').data;
  const world = useArtifact<World>('world').data;
  const example = useIsExample();
  const [sharing, setSharing] = useState(false);
  if (!data) return <Building k={k} what="year" error={error} />;
  const openTrip = (id: string) => {
    const t = places?.trips.find((x) => x.id === id);
    if (t) ctx.open({ id: 'trip', trip: t });
  };
  const slides = yearSlides(data, world, ctx, openTrip);
  return (
    <div className="stagger" data-testid="explore-year">
      <Story key={`story-${data.year}`} slides={slides} keep={`slide-${data.year}`} />
      <div className="explore-bar">
        <YearPicker years={data.years.includes(data.year) ? data.years : [data.year, ...data.years]} value={data.year} onChange={setY} testId="year-picker" />
        {loading && <Spinner size={13} />}
        {!example && sharesYear(data) && <Button testAction="share-year" title={`A picture of your ${data.year}, to send to friends`} onClick={() => setSharing(true)}><Glyph name="share" size={13} />Share…</Button>}
      </div>
      {sharing && <YearShareSheet key={data.year} d={data} world={world} onClose={() => setSharing(false)} />}
      <h3 className="section-title">{data.year}{data.so_far ? ' so far' : ''}, at a glance</h3>
      <YearWidgets d={data} world={world} ctx={ctx} openTrip={openTrip} />
    </div>
  );
}

// `keep`: whose story this is (the year). Back returns to its slide; another year's starts at its beginning.
function Story({ slides, keep }: { slides: Slide[]; keep: string }) {
  const [at, setAt] = useKept('slide', { of: keep, i: 0 });
  const i = at.of === keep ? at.i : 0;
  const setI = (f: number | ((n: number) => number)) => setAt((a) => {
    const cur = a.of === keep ? a.i : 0;
    return { of: keep, i: typeof f === 'function' ? f(cur) : f };
  });
  useEffect(() => {
    if (at.of !== keep) setAt({ of: keep, i: 0 });
  }, [keep]);
  const [held, setHeld] = useState(false);
  const auto = !reducedMotion();
  const go = (n: number) => setI(Math.max(0, Math.min(slides.length - 1, n)));
  useEffect(() => {
    if (!auto || held || i >= slides.length - 1) return;
    const t = setTimeout(() => setI((n) => Math.min(slides.length - 1, n + 1)), SLIDE_SECONDS * 1000);
    return () => clearTimeout(t);
  }, [i, held, auto, slides.length]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select') || sheetOpen()) return;
      if (e.key === 'ArrowRight') setI((n) => Math.min(slides.length - 1, n + 1));
      if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [slides.length]);
  const s = slides[i];
  if (!s) return null;
  return (
    <section className="explore-hero story" style={tone(s.tone)} data-testid="year-story"
      onPointerDown={() => setHeld(true)} onPointerUp={() => setHeld(false)} onPointerLeave={() => setHeld(false)}>
      <div className="story-bg" key={`bg-${s.id}`}>{s.bg ?? <div className="mesh-bg" />}</div>
      <div className="story-bars" aria-hidden>
        {slides.map((x, j) => (
          <span key={x.id} className={j < i ? 'done' : j === i ? `on ${auto ? '' : 'still'} ${held ? 'held' : ''}` : ''}>
            <i style={{ animationDuration: `${SLIDE_SECONDS}s` }} />
          </span>
        ))}
      </div>
      <div className="story-slide" key={s.id} data-testid="year-slide" data-slide={s.id}>{s.body}</div>
      {i > 0 && <button className="story-nav prev" onClick={() => go(i - 1)} aria-label="Previous" data-testid="story-prev"><span><Glyph name="chevronLeft" size={16} strokeWidth={2.2} /></span></button>}
      {i < slides.length - 1 && <button className="story-nav next" onClick={() => go(i + 1)} aria-label="Next" data-testid="story-next"><span><Glyph name="chevronRight" size={16} strokeWidth={2.2} /></span></button>}
    </section>
  );
}

// The slides a year has data for, in order. Each is a few words over a big number, and a picture of it.
function yearSlides(d: YearStory, world: World | null, ctx: Ctx, openTrip: (id: string) => void): Slide[] {
  const out: Slide[] = [];
  const months = d.photos.months.map((m) => m.rowid);
  const range = d.so_far && d.through ? `January 1 to ${new Date(`${d.through}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}` : 'January to December';
  out.push({ id: 'intro', tone: 'pink', bg: months.length ? <div className="story-photos settle"><Mosaic ids={spreadIds(months, 5)} /></div> : <><div className="mesh-bg" /><YearFaces d={d} /></>,
    body: <div className="slide-center"><div className="slide-eyebrow">Your Year</div><div className="slide-year tnum">{d.year}</div><div className="slide-sub">{d.so_far ? `So far: ${range}` : range}</div></div> });
  if (d.people.count) {
    const [top, ...rest] = d.people.top;
    out.push({ id: 'people', tone: 'green', body: (
      <div className="slide-split">
        <div><div className="slide-eyebrow">Your people</div><div className="slide-num"><Num value={d.people.count} /></div><div className="slide-sub">{word(d.people.count, 'person', 'people')} you talked to one on one</div></div>
        {top && (
          <div className="slide-people">
            <button className="slide-top" onClick={() => ctx.open({ id: 'person', key: top.key, name: top.name })}>
              <Avatar name={top.name} who={top.key} size={96} /><b className="truncate" title={top.name}>{short(top.name)}</b><span>Your #1 · {counted(top.messages, 'message')}</span>
            </button>
            <div className="slide-rest">{rest.map((p, j) => (
              <button key={p.key} className="slide-face" style={{ animationDelay: `${300 + j * 80}ms` }} onClick={() => ctx.open({ id: 'person', key: p.key, name: p.name })}>
                <Avatar name={p.name} who={p.key} size={44} /><span className="truncate">{short(p.name)}</span>
              </button>
            ))}</div>
          </div>
        )}
      </div>) });
  }
  const msgs = d.messages.sent + d.messages.received;
  if (msgs) {
    const max = Math.max(1, ...d.messages.apps.map((a) => a.messages));
    out.push({ id: 'messages', tone: 'blue', body: (
      <div className="slide-split">
        <div><div className="slide-eyebrow">Messages</div><div className="slide-num"><Num value={msgs} /></div><div className="slide-sub">sent and received · {count(d.messages.sent)} of them yours</div></div>
        <div className="slide-bars">{d.messages.apps.map((a, j) => (
          <div key={a.app} className="slide-bar"><span>{a.app}</span><i style={{ width: `${Math.max(2, (a.messages / max) * 100)}%`, animationDelay: `${200 + j * 90}ms` }} /><b>{count(a.messages)}</b></div>
        ))}</div>
      </div>) });
  }
  if (d.people.new) {
    out.push({ id: 'new-people', tone: 'teal', body: (
      <div className="slide-split">
        <div><div className="slide-eyebrow">New this year</div><div className="slide-num"><Num value={d.people.new} /></div><div className="slide-sub">{d.people.new === 1 ? 'person' : 'people'} you talked to for the first time</div></div>
        <div className="slide-grid-faces">{d.people.new_top.map((p, j) => (
          <button key={p.key} className="slide-face" style={{ animationDelay: `${200 + j * 70}ms` }} onClick={() => ctx.open({ id: 'person', key: p.key, name: p.name })}>
            <Avatar name={p.name} who={p.key} size={56} /><span className="truncate">{short(p.name)}</span>
          </button>
        ))}</div>
      </div>) });
  }
  if (d.travel.km) {
    out.push({ id: 'travel', tone: 'yellow', bg: <div className="story-map"><ArcMap legs={d.travel.legs} world={world} mini /></div>, body: (
      <div className="slide-left">
        <div className="slide-eyebrow">On the move</div><div className="slide-num"><Num value={d.travel.km} /> <small>km</small></div>
        <div className="slide-sub">{[d.travel.flights && counted(d.travel.flights, 'flight'), counted(d.travel.countries.length, 'country', 'countries'),
          d.travel.km >= 40075 * 0.25 && `${(d.travel.km / 40075).toFixed(1)}× around the Earth`].filter(Boolean).join(' · ')}</div>
        {d.travel.new_countries.length > 0 && <div className="slide-flags">First time in {d.travel.new_countries.map((c) => <span key={c}>{flagOf(c) ?? ''} {c}</span>)}</div>}
      </div>) });
  }
  if (d.trips.length) {
    out.push({ id: 'trips', tone: 'orange', body: (
      <div className="slide-split">
        <div><div className="slide-eyebrow">Trips</div><div className="slide-num"><Num value={d.trip_count} /></div><div className="slide-sub">{word(d.trip_count, 'trip')} away from home{d.trip_count > 1 ? `, the longest ${counted(d.trips[0].days, 'day')}` : `, ${counted(d.trips[0].days, 'day')}`}</div></div>
        <div className="slide-trips">{d.trips.slice(0, 4).map((t, j) => <SlideTrip key={t.id} t={t} j={j} onOpen={() => openTrip(t.id)} />)}</div>
      </div>) });
  }
  if (d.photos.count) {
    out.push({ id: 'photos', tone: 'purple', body: (
      <div className="slide-split">
        <div><div className="slide-eyebrow">Photos</div><div className="slide-num"><Num value={d.photos.count} /></div><div className="slide-sub">{word(d.photos.count, 'photo or video', 'photos and videos')}{d.photos.months.length > 1 ? ', one from each month here' : ''}</div></div>
        <MonthWall months={d.photos.months} onRecord={ctx.onRecord} />
      </div>) });
  }
  if (d.made.days) {
    const MADE_LABEL: Record<string, [string, string]> = { code: ['commit', 'commits'], writing: ['note or document', 'notes and documents'], posts: ['post', 'posts'], ai: ['AI conversation', 'AI conversations'] };
    out.push({ id: 'made', tone: 'indigo', body: (
      <div className="slide-left">
        <div className="slide-eyebrow">What you made</div><div className="slide-num"><Num value={d.made.days} /> <small>{word(d.made.days, 'day')}</small></div>
        <div className="slide-sub">you made something{d.made.streak.days > 1 ? `, ${d.made.streak.days} of them in a row` : ''}</div>
        <div className="slide-chips">{Object.entries(d.made.totals).filter(([, n]) => n).map(([kk, n]) => <span key={kk}><b>{count(n)}</b> {MADE_LABEL[kk] ? word(n, ...MADE_LABEL[kk]) : kk}</span>)}</div>
      </div>) });
  }
  if (d.rhythm.peak_hour !== null) {
    out.push({ id: 'rhythm', tone: 'indigo', body: (
      <div className="slide-center">
        <div className="slide-eyebrow">Your rhythm</div><div className="slide-num">{hourLabel(d.rhythm.peak_hour)}</div>
        <div className="slide-sub">was when you messaged most{d.rhythm.bedtime !== null ? `; busy days wound down around ${hourLabel(d.rhythm.bedtime)}` : ''}</div>
      </div>) });
  }
  if (d.steps) {
    out.push({ id: 'steps', tone: 'red', body: (
      <div className="slide-center">
        <div className="slide-eyebrow">Steps</div><div className="slide-num"><Num value={d.steps.total} /></div>
        <div className="slide-sub">{count(d.steps.average)} a day · your best, {count(d.steps.best.steps)}, on {dayLabel(d.steps.best.date)}</div>
      </div>) });
  }
  if (d.firsts.count) {
    out.push({ id: 'firsts', tone: 'orange', body: (
      <div className="slide-split">
        <div><div className="slide-eyebrow">Firsts</div><div className="slide-num"><Num value={d.firsts.count} /></div><div className="slide-sub">{word(d.firsts.count, 'thing', 'things')} you did for the first time</div></div>
        <div className="slide-firsts">{d.firsts.highlights.slice(0, 6).map((f, j) => (
          <button key={`${f.kind}${f.what}${f.rowid}`} className="slide-first" style={{ animationDelay: `${200 + j * 70}ms` }} onClick={() => (f.kind === 'person' ? ctx.onConversation(f.rowid) : ctx.onRecord(f.rowid))}>
            <FirstBadge i={f} /><span><em>{FIRST_LEAD[f.kind](f)}</em><b className="truncate">{f.what}</b></span>
          </button>
        ))}</div>
      </div>) });
  }
  if (d.busiest) {
    const b = d.busiest;
    out.push({ id: 'busiest', tone: 'pink', bg: b.photo ? <div className="story-photos settle"><Mosaic ids={[b.photo]} /></div> : undefined, body: (
      <div className="slide-left">
        <div className="slide-eyebrow">Your biggest day</div><div className="slide-num">{new Date(`${b.date}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</div>
        <div className="slide-sub">{new Date(`${b.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' })}: {Object.entries(b.kinds).slice(0, 3).map(([kk, n]) => (YEAR_WORD[kk] ? counted(n, ...YEAR_WORD[kk]) : `${count(n)} ${kk}`)).join(', ')}</div>
      </div>) });
  }
  return out;
}

const spreadIds = (ids: number[], n: number) => (ids.length <= n ? ids : Array.from({ length: n }, (_, i) => ids[Math.floor((i * ids.length) / n)]));

function SlideTrip({ t, j, onOpen }: { t: YearStory['trips'][number]; j: number; onOpen: () => void }) {
  const th = useThumbs(t.sample.slice(0, 1), 360);
  const flag = t.countries.map(flagOf).find(Boolean);
  return (
    <button className="slide-trip" onClick={onOpen} style={{ animationDelay: `${200 + j * 90}ms` }}>
      {th.get(t.sample[0]) && <img src={th.get(t.sample[0])} alt="" draggable={false} />}
      <span><b className="truncate" title={tripTitle(t)}>{flag} {tripTitle(t)}</b><em>{shortRange(t.start, t.end)}</em></span>
    </button>
  );
}

function MonthWall({ months, onRecord }: { months: YearStory['photos']['months']; onRecord: (n: number) => void }) {
  const th = useThumbs(months.map((m) => m.rowid), 360);
  return (
    <div className="month-wall">
      {months.map((m, j) => (
        <button key={m.month} onClick={() => onRecord(m.rowid)} style={{ animationDelay: `${150 + j * 50}ms` }} title={counted(m.count, 'photo')}>
          {th.get(m.rowid) && <img src={th.get(m.rowid)} alt="" draggable={false} />}
          <span>{new Date(`${m.month}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short' })}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- journeys

function JourneysTile({ d, world }: { d: Journeys; world: World | null }) {
  if (!d.legs.length) return <div className="tile-note">Journeys come from where your photos were taken.</div>;
  return (
    <>
      <div className="tile-bg arc-bg"><ArcMap legs={d.legs} world={world} mini /></div>
      <div className="tile-front">
        <TileNum value={d.km} unit="km traveled" id="home-km" />
        <div className="tile-sub"><Num value={d.flights} id="home-flights" /> {d.flights === 1 ? 'flight' : 'flights'} · {(d.km / 40075).toFixed(1)}× around the Earth</div>
      </div>
    </>
  );
}

const placeName = (p: JourneyPlace) => p.place ?? p.country ?? 'Somewhere';

function JourneysView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<Journeys>('journeys');
  const world = useArtifact<World>('world').data;
  const [picked, setY] = useKept('year', 'all');
  const hover = usePhotoHover();
  const example = useIsExample();
  const [sharing, setSharing] = useState(false);
  if (!data) return <Building k={k} what="journeys" error={error} />;
  if (!data.legs.length) return <div className="empty"><h2>No journeys yet</h2>Journeys come from where your photos (or anything else with a location) were made.</div>;
  const years = Object.keys(data.by_year).filter((yy) => data.by_year[yy].legs).sort().reverse();
  const y = picked === 'all' || years.includes(picked) ? picked : 'all';
  const yd = y === 'all' ? null : data.by_year[y];
  const legs = y === 'all' ? data.legs : data.legs.filter((l) => l.arrived.startsWith(y));
  const countries = yd ? yd.order ?? [] : data.countries;
  const cities = yd ? yd.cities ?? [] : data.cities;
  const km = legs.reduce((a, l) => a + l.km, 0), flights = legs.filter((l) => l.flew).length;
  return (
    <div className="stagger" data-testid="explore-journeys">
      {hover.card}
      <section className="explore-hero night-hero" style={tone('yellow')}>
        <ArcMap legs={legs} world={world} onLeg={(l) => ctx.onRecord(l.to_rowid)} onRecord={ctx.onRecord} cities={[...cities, ...data.cities]} />
        <div className="map-overlay glass-panel night">
          <Eyebrow glyph="airplane">Journeys</Eyebrow>
          <div className="map-stats">
            <div><b><Num value={km} id={`j-km-${y}`} /></b><span>km</span></div>
            <div><b><Num value={flights} id={`j-fl-${y}`} /></b><span>{flights === 1 ? 'flight' : 'flights'}</span></div>
            <div><b><Num value={Math.round((km / 40075) * 10)} id={`j-earth-${y}`} format={(n) => (n / 10).toFixed(1)} />×</b><span>around the Earth</span></div>
          </div>
          <div className="map-note">{y !== 'all' ? y : data.first ? `Since ${data.first.slice(0, 4)}` : 'All years'}</div>
        </div>
      </section>
      <div className="explore-bar"><YearPicker years={years} value={y} onChange={setY} all testId="journeys-year" />
        {!example && legs.length > 0 && <Button testAction="share-journeys" title="These journeys on a night map, a departures board or a boarding pass, as a picture to send to friends" onClick={() => setSharing(true)}><Glyph name="share" size={13} />Share…</Button>}
      </div>
      {sharing && <JourneysShareSheet legs={legs} y={y} world={world} onClose={() => setSharing(false)} />}
      {/* How far, the longest and most often, a departures board, and the countries as a trail (explore_places.tsx). */}
      <JourneyNumbers legs={legs} y={y} onOpen={(l) => ctx.onRecord(l.to_rowid)} />
      <DeparturesBoard legs={legs} y={y} onOpen={(l) => ctx.onRecord(l.to_rowid)} />
      <Panel title="Countries, in the order you went" note={y === 'all' ? 'The first time you were in each' : `The first time you were in each in ${y}`} testId="journeys-countries">
        <CountryTrail key={y} countries={countries} onRecord={ctx.onRecord} />
      </Panel>
      <div className="two-col">
        <Panel title="Where your days were" note={`Days with photos in each place${y === 'all' ? '' : `, in ${y}`}`}>
          <HBars unit="days" rows={cities.slice(0, 10).map((c) => ({ key: `${c.place}${c.country}`, label: c.place, value: c.days, onClick: () => ctx.onRecord(c.rowid),
            hover: hover.bind({ key: `city ${c.place} ${c.country}`, photos: c.sample ?? [c.rowid], title: [c.place, c.country].filter(Boolean).join(', '),
              rows: [[count(c.days), c.days === 1 ? 'day with photos' : 'days with photos']], hint: 'Click to open the first photo there' }) }))} />
        </Panel>
        <Panel title="Kilometers by year" note="Click a year to see it" right={<Legend items={[['km-flown', 'Flown'], ['km-ground', 'On the ground']]} />}>
          <KmByYear data={data} years={years} y={y} onYear={setY} />
        </Panel>
      </div>
    </div>
  );
}

// Great-circle arcs between where you were, on a dark map, the way a flight tracker draws them. The map turns to put
// the seam where the fewest arcs cross it (the Pacific's middle, for someone who flies across it), arcs draw
// themselves in order, and the places glow by how often you came and went. `mini` is for a tile: no hover.
export function ArcMap({ legs, world, mini, onLeg, onRecord, cities }: { legs: Leg[]; world: World | null; mini?: boolean; onLeg?: (l: Leg) => void;
  onRecord?: (n: number) => void; cities?: JourneyCity[] }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const hover = usePhotoHover();
  const width = size.w;
  const height = mini ? size.h : Math.round(Math.min(520, Math.max(340, width * 0.5)));
  const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * Math.PI) / 360)) * (180 / Math.PI);
  const routes = useMemo(() => legs.map((l) => ({ leg: l, pts: greatCircle(l.from, l.to, 48) })), [legs]);
  const center = useMemo(() => {
    let best = 0, fewest = Infinity;
    for (const c of [0, 150, -150, 180, 120, -120, 90, -90, 60, -60]) {
      const n = routes.filter((r) => r.pts.some((p, i) => i > 0 && Math.abs(wrap(p[1] - c) - wrap(r.pts[i - 1][1] - c)) > 180)).length;
      if (n < fewest) [best, fewest] = [c, n];
    }
    return best;
  }, [routes]);
  const view = useMemo(() => {
    const all = routes.flatMap((r) => r.pts);
    let [x0, x1, y0, y1] = [-180, 180, merc(-58), merc(78)];
    if (all.length) {
      x0 = Math.min(...all.map((p) => wrap(p[1] - center))); x1 = Math.max(...all.map((p) => wrap(p[1] - center)));
      y0 = Math.min(...all.map((p) => merc(p[0]))); y1 = Math.max(...all.map((p) => merc(p[0])));
      const pad = Math.max(4, (x1 - x0) * 0.08, (y1 - y0) * 0.12);
      [x0, x1, y0, y1] = [x0 - pad, x1 + pad, y0 - pad, y1 + pad];
    }
    const aspect = width / height || 2;
    const w = x1 - x0, h = y1 - y0;
    if (w / h > aspect) { const g = (w / aspect - h) / 2; y0 -= g; y1 += g; } else { const g = (h * aspect - w) / 2; x0 -= g; x1 += g; }
    if (x1 - x0 > 360) { // wider than the world (a long, low box): show it all, and crop top and bottom around the arcs
      const yc = (y0 + y1) / 2, hh = 360 / aspect;
      [x0, x1, y0, y1] = [-180, 180, yc - hh / 2, yc + hh / 2];
    }
    return { x0, x1, y0, y1 };
  }, [routes, center, width, height]);
  const sx = (lon: number) => ((wrap(lon - center) - view.x0) / (view.x1 - view.x0)) * width;
  const sy = (lat: number) => ((view.y1 - merc(lat)) / (view.y1 - view.y0)) * height;
  const pathOf = (pts: [number, number][]) => {
    let d = '';
    pts.forEach((p, i) => {
      const jump = i > 0 && Math.abs(wrap(p[1] - center) - wrap(pts[i - 1][1] - center)) > 180;
      d += `${i === 0 || jump ? 'M' : 'L'}${sx(p[1]).toFixed(1)},${sy(p[0]).toFixed(1)}`;
    });
    return d;
  };
  const land = useMemo(() => {
    if (!world || !width || !height) return '';
    const shifted = world.rings.map((r) => r.map(([lon, lat]) => [wrap(lon - center), lat] as [number, number]));
    return shifted.flatMap(atDateLine).map((r) => `M${r.map(([x, lat]) => `${(((x - view.x0) / (view.x1 - view.x0)) * width).toFixed(1)},${sy(lat).toFixed(1)}`).join('L')}Z`).join('');
  }, [world, center, view, width, height]);
  // The places you came and went, each a light: how often, and the photos from when you got there and left (newest
  // first), or that place's own few when Journeys has them.
  const lights = useMemo(() => {
    const m = new Map<string, { lat: number; lon: number; n: number; name: string; country: string | null; came: number; went: number; photos: number[] }>();
    for (const l of legs) {
      for (const [p, arrived] of [[l.from, false], [l.to, true]] as [JourneyPlace, boolean][]) {
        const kk = `${Math.round(p.lat)},${Math.round(p.lon)}`;
        const e = m.get(kk) ?? { lat: p.lat, lon: p.lon, n: 0, name: placeName(p), country: p.country, came: 0, went: 0, photos: [] };
        e.n += 1;
        if (arrived) e.came += 1; else e.went += 1;
        const r = arrived ? l.to_rowid : l.from_rowid;
        if (e.photos.length < 4 && !e.photos.includes(r)) e.photos.push(r);
        m.set(kk, e);
      }
    }
    for (const e of m.values()) {
      const own = cities?.find((c) => c.place === e.name && (c.country ?? null) === e.country)?.sample;
      if (own?.length) e.photos = own;
    }
    return [...m.values()];
  }, [legs, cities]);
  const order = [...routes].reverse(); // oldest first, so they draw in the order you went
  return (
    <div ref={ref} className={`viz arc-map ${mini ? 'mini' : ''}`} style={mini ? undefined : { height }}>
      {width > 0 && height > 0 && (
        <svg width={width} height={height} role="img" aria-label={`Map of ${legs.length} journeys`}>
          {!mini && <rect width={width} height={height} className="night-sea" />}
          {/* The land once more either side, for a view that runs past the seam. */}
          {[-1, 0, 1].map((n) => <path key={n} d={land} className="night-land" transform={n ? `translate(${(n * 360 * width) / (view.x1 - view.x0)} 0)` : undefined} />)}
          <g className="arcs">
            {order.map((r, i) => (
              <path key={i} d={pathOf(r.pts)} className={`arc ${r.leg.flew ? 'flew' : 'went'}`} pathLength={1}
                style={{ animationDelay: `${200 + Math.round((i / Math.max(1, order.length)) * 1400)}ms` }} />
            ))}
          </g>
          {lights.map((p) => <circle key={`${p.lat},${p.lon}`} cx={sx(p.lon)} cy={sy(p.lat)} r={(mini ? 1.2 : 2) + Math.sqrt(p.n) * (mini ? 0.5 : 0.9)} className="city-light" />)}
          {!mini && order.map((r, i) => (
            <path key={`h${i}`} d={pathOf(r.pts)} className="arc-hit" data-testid="arc-hit" onClick={() => onLeg?.(r.leg)} {...hover.bind(legCard(r.leg))} />
          ))}
          {/* Over the arcs, so a place wins where its routes meet; bigger than the light, so a small one is easy to point at. */}
          {!mini && lights.map((p) => (
            <circle key={`hit${p.lat},${p.lon}`} cx={sx(p.lon)} cy={sy(p.lat)} r={Math.max(9, 6 + Math.sqrt(p.n) * 0.9)} fill="transparent" className="light-hit" data-testid="city-light"
              onClick={() => p.photos[0] !== undefined && onRecord?.(p.photos[0])}
              {...hover.bind({ key: `light ${p.lat},${p.lon}`, photos: p.photos, title: p.name, flag: p.country && flagOf(p.country),
                rows: [[count(p.came), p.came === 1 ? 'arrival' : 'arrivals'], [count(p.went), p.went === 1 ? 'departure' : 'departures']],
                hint: onRecord ? 'Click to open a photo from there' : undefined })} />
          ))}
        </svg>
      )}
      {!mini && hover.card}
    </div>
  );
}

export const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

// Points along the shortest path over the globe between two places, [lat, lon].
export function greatCircle(a: { lat: number; lon: number }, b: { lat: number; lon: number }, n: number): [number, number][] {
  const r = Math.PI / 180;
  const v = (p: { lat: number; lon: number }) => [Math.cos(p.lat * r) * Math.cos(p.lon * r), Math.cos(p.lat * r) * Math.sin(p.lon * r), Math.sin(p.lat * r)];
  const [p, q] = [v(a), v(b)];
  const w = Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
  if (w < 1e-6) return [[a.lat, a.lon], [b.lat, b.lon]];
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, s1 = Math.sin((1 - t) * w) / Math.sin(w), s2 = Math.sin(t * w) / Math.sin(w);
    const x = s1 * p[0] + s2 * q[0], y = s1 * p[1] + s2 * q[1], z = s1 * p[2] + s2 * q[2];
    return [Math.atan2(z, Math.hypot(x, y)) / r, Math.atan2(y, x) / r] as [number, number];
  });
}

// ---------------------------------------------------------------- group chats

// A group's picture, the way Messages draws one: two or three of its members' monograms together.
export function GroupAvatar({ names, size = 40 }: { names: string[]; size?: number }) {
  const ns = names.slice(0, 3);
  if (!ns.length) return <span className="avatar" style={{ width: size, height: size, ...tone('blue') }} aria-hidden><Glyph name="bubbles" size={Math.round(size * 0.5)} /></span>;
  if (ns.length === 1) return <Avatar name={ns[0]} who={ns[0]} size={size} />;
  const s = Math.round(size * (ns.length === 2 ? 0.66 : 0.56));
  const pos = ns.length === 2 ? [[0, 0], [size - s, size - s]] : [[(size - s) / 2, 0], [0, size - s], [size - s, size - s]];
  return (
    <span className="group-avatar" style={{ width: size, height: size }} aria-hidden>
      {ns.map((n, i) => <span key={i} style={{ left: pos[i][0], top: pos[i][1] }}><Avatar name={n} who={n} size={s} /></span>)}
    </span>
  );
}
const othersIn = (g: GroupChat) => g.members.filter((m) => m.name !== 'You').map((m) => m.name);
const yearsOf = (g: GroupChat) => { const a = g.first.ts.slice(0, 4), b = g.last.ts.slice(0, 4); return a === b ? a : `${a}–${b}`; };

function GroupsTile({ d }: { d: GroupChats }) {
  return (
    <>
      <TileNum value={d.groups.length} unit={d.groups.length === 1 ? 'group chat' : 'group chats'} id="home-groups" />
      <div className="tile-chat">
        {d.groups.slice(0, 2).map((g, i) => (
          <div key={g.key} className="chat-row" style={{ animationDelay: `${160 + i * 90}ms` }} title={`${g.name}: ${counted(g.messages, 'message')}`}>
            <GroupAvatar names={othersIn(g)} size={26} />
            <span className="chat-bubble"><b className="truncate">{g.name}</b><em>{counted(g.messages, 'message')}</em></span>
          </div>
        ))}
      </div>
    </>
  );
}

function GroupsView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<GroupChats>('groups');
  const [q, setQ] = useKept('q', '');
  const [sort, setSort] = useKept<'messages' | 'recent' | 'oldest'>('sort', 'messages');
  const [all, setAll] = useKept('all', false);
  const list = useMemo(() => {
    if (!data) return [];
    const f = q.trim().toLowerCase();
    const xs = data.groups.filter((g) => !f || g.name.toLowerCase().includes(f) || g.members.some((m) => m.name.toLowerCase().includes(f)));
    if (sort === 'recent') xs.sort((a, b) => msOf(b.last.ts) - msOf(a.last.ts));
    else if (sort === 'oldest') xs.sort((a, b) => msOf(a.first.ts) - msOf(b.first.ts));
    return xs;
  }, [data, q, sort]);
  if (!data) return <Building k={k} what="groups" error={error} />;
  if (!data.groups.length) return <div className="empty"><h2>No group chats</h2>Conversations with two or more other people show up here, from any app.</div>;
  const shown = all || q ? list : list.slice(0, 48);
  const gYears = [...new Set(data.groups.flatMap((g) => Object.keys(g.months).map((m) => m.slice(0, 4))))].sort();
  return (
    <div className="stagger" data-testid="explore-groups">
      <section className="explore-hero tinted" style={tone('blue')}>
        <Eyebrow glyph="bubbles">Group Chats</Eyebrow>
        <div className="hero-split">
          <div>
            <div className="hero-num"><b><Num value={data.groups.length} id="groups-count" /></b> <span>{word(data.groups.length, 'group chat')}</span></div>
            <div className="hero-sub"><Num value={data.messages} id="groups-messages" /> {word(data.messages, 'message')} with two or more others, in {andList(data.apps)}</div>
          </div>
          <div className="group-stack" aria-hidden>{data.groups.slice(0, 3).map((g, i) => <span key={g.key} style={{ animationDelay: `${200 + i * 80}ms` }}><FaceCluster members={g.members} size={68} max={6} /></span>)}</div>
        </div>
      </section>
      <div className="explore-bar">
        <div className="search-wrap"><Glyph name="search" size={13} /><input className="search-field" placeholder="Search chats and people" value={q} onChange={(e) => setQ(e.target.value)} data-testid="groups-search" /></div>
        <Segmented value={sort} onChange={setSort} items={[{ id: 'messages', label: 'Most Messages' }, { id: 'recent', label: 'Most Recent' }, { id: 'oldest', label: 'Oldest' }]} />
      </div>
      <div className="group-cards" key={`${sort}${q ? 'q' : ''}`}>
        {shown.map((g, i) => (
          <button key={g.key} className="group-card" data-testid="group-card" onClick={() => ctx.open({ id: 'group', key: g.key, name: g.name })} style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}
            title={`${g.name}: ${counted(g.messages, 'message')} in ${g.app}, ${yearsOf(g)}`}>
            <FaceCluster members={g.members} size={52} max={7} />
            <span className="group-main">
              <span className="truncate group-name">{g.name}</span>
              <span className="group-sub">{g.app} · {counted(g.messages, 'message')}</span>
              <span className="group-life"><Lifeline years={gYears} by={yearsBy(g.months)} /><em>{yearsOf(g)}</em></span>
            </span>
          </button>
        ))}
        {!shown.length && <div className="list-empty">No chat matches “{q}”</div>}
      </div>
      {!all && !q && list.length > shown.length && <div className="more-row"><Button onClick={() => setAll(true)}>Show All {count(list.length)}</Button></div>}
    </div>
  );
}

// A chat's months added up by year, for its lifeline.
const yearsBy = (months: Record<string, number>) => {
  const out: Record<string, number> = {};
  for (const [m, n] of Object.entries(months)) out[m.slice(0, 4)] = (out[m.slice(0, 4)] ?? 0) + n;
  return out;
};

// Someone in a group chat as one of your people, when they are: the way Your People's names compare.
const nameKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function usePersonOf(): (name: string) => Person | undefined {
  const people = useArtifact<People>('people').data;
  const by = useMemo(() => {
    const m = new Map<string, Person>();
    for (const p of people?.people ?? []) for (const kk of [p.key, ...(p.aliases ?? [])]) if (!m.has(kk)) m.set(kk, p);
    // By name too, unless more of your people than one have it (two Oren Halvorsens on Instagram; every "Instagram User"):
    // then only the one known by it, if there is one (the Oren Halvorsen in your Contacts).
    const named = new Map<string, Person[]>();
    for (const p of people?.people ?? []) named.set(nameKey(p.name), [...(named.get(nameKey(p.name)) ?? []), p]);
    for (const [n, ps] of named) if (!m.has(n) && ps.length === 1) m.set(n, ps[0]);
    return m;
  }, [people]);
  return (name) => (name === 'You' ? undefined : by.get(nameKey(name)));
}

function GroupView({ ctx, k }: { ctx: Ctx; k: string }) {
  const { data, error, k: building } = useArtifact<GroupChats>('groups');
  const personOf = usePersonOf();
  if (!data) return <Building k={building} what="groups" error={error} />;
  const g = data.groups.find((x) => x.key === k);
  if (!g) return <div className="empty"><h2>This chat isn't here any more</h2>Your library changed since it was opened.</div>;
  const openMember = (name: string) => {
    const p = personOf(name);
    return p ? () => ctx.open({ id: 'person', key: p.key, name: p.name }) : undefined;
  };
  const maxWord = Math.max(1, ...g.words.map((w) => w.count));
  const members = g.members.map((m) => ({ ...m, who: personOf(m.name)?.key ?? m.name, onOpen: openMember(m.name) }));
  return (
    <div className="stagger" data-testid="explore-group">
      <section className="explore-hero tinted person-hero" style={tone(toneOf(g.name))}>
        <FaceCluster members={members} size={104} max={9} />
        <h2 className="hero-title">{g.name}</h2>
        <div className="app-chips"><span className="app-chip">{g.app}</span><span className="app-chip">{g.member_count + 1} people</span><span className="app-chip">{yearsOf(g)}</span></div>
        <div className="hero-actions">
          <button className="glass-pill big" onClick={() => ctx.onConversation(g.first.rowid)}><Glyph name="bubble" size={13} />How It Started <em>{monthYear(g.first.ts)}</em></button>
          <button className="glass-pill big" onClick={() => ctx.onConversation(g.busiest.rowid)}><Glyph name="sparkle" size={13} />Busiest Day <em>{dayLabel(g.busiest.date)}</em></button>
          <button className="glass-pill big" onClick={() => ctx.onConversation(g.last.rowid)}><Glyph name="bubble" size={13} />Latest <em>{monthYear(g.last.ts)}</em></button>
        </div>
      </section>
      <BigStats items={[
        { label: 'Messages', value: g.messages },
        { label: 'From you', value: Math.round((g.mine / Math.max(1, g.messages)) * 100), format: pct, sub: `${count(g.mine)} sent` },
        { label: 'Busiest day', value: g.busiest.messages, sub: dayLabel(g.busiest.date), onClick: () => ctx.onConversation(g.busiest.rowid) },
      ]} />
      {g.superlatives.length > 0 && (
        <div className="superlatives">
          {g.superlatives.map((x, i) => {
            const open = openMember(x.name);
            const body = <><Avatar name={x.name} who={x.name} size={40} /><span><em>{x.title}</em><b className="truncate">{x.name}</b><span>{x.value}</span></span></>;
            return open
              ? <button key={x.title} className="superlative clickable" style={{ animationDelay: `${i * 60}ms` }} onClick={open} title={`${x.name}: open their page`}>{body}</button>
              : <div key={x.title} className="superlative" style={{ animationDelay: `${i * 60}ms` }} title={x.name}>{body}</div>;
          })}
        </div>
      )}
      <div className="two-col">
        <Panel title="Who talks" note="Each face as big as their share. Click someone for their page">
          <WhoTalks members={members} size={190} />
        </Panel>
        <Panel title="Its own words" note="Words you use more here than anywhere else">
          {g.words.length ? (
            <div className="word-cloud">
              {g.words.map((w, i) => <span key={w.word} title={counted(w.count, 'time')} style={{ fontSize: `${13 + Math.round((w.count / maxWord) * 13)}px`, animationDelay: `${i * 40}ms` }}>{w.word}</span>)}
            </div>
          ) : <p className="section-note">Not enough words to tell.</p>}
          {g.emoji.length > 0 && <div className="emoji-row">{g.emoji.map((e) => <span key={e.emoji} title={counted(e.count, 'time')}>{e.emoji}<em>{count(e.count)}</em></span>)}</div>}
        </Panel>
      </div>
      <Panel title="Over the years" note="Month by month, from the first message to the latest">
        <StoryWave months={Object.keys(g.months)} up={g.months} upLabel="messages" testId="group-story"
          marks={[{ month: g.busiest.date.slice(0, 7), label: `Busiest: ${dayLabel(g.busiest.date)}`, glyph: 'sparkle' }]} />
      </Panel>
      <div className="two-col">
        <Panel title="When you talk" note="Around the clock, your time">
          <HourClock hours={g.hours} testId="group-clock" />
        </Panel>
        {(g.liveliest?.length ?? 0) > 0 && (
          <Panel title="Liveliest days" note="Click one to read that day">
            <DayCards days={g.liveliest} onOpen={ctx.onConversation} testId="lively-day" />
          </Panel>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- a conversation

// The conversation a message is in, the way Messages shows it: your messages on the right, theirs on the left, the
// day's whole exchange and a little either side, with earlier and later a click away. The message you came from is
// marked and scrolled to. In a sheet of its own, or in the one an Ask citation opens (cited.tsx).
export function ConversationSheet({ rowid, onClose, onRecord, onExplore }: { rowid: number; onClose: () => void; onRecord: (n: number) => void; onExplore?: (at: ExploreAt) => void }) {
  return <Sheet onClose={onClose} testId="conversation" width={560}><Conversation rowid={rowid} onRecord={onRecord} onDone={onClose} onExplore={onExplore} /></Sheet>;
}

// A sheet's content: onRecord shows a message's details (and its picture), onExplore the page Explore has for the
// conversation (when it has one), onDone closes. onNone: it isn't a message in a conversation, and the caller shows
// something else in its place.
export function Conversation({ rowid, onRecord, onDone, onExplore, onNone }: {
  rowid: number; onRecord: (n: number) => void; onDone: () => void; onExplore?: (at: ExploreAt) => void; onNone?: () => void;
}) {
  const [t, setT] = useState<Thread | null>(null);
  const [none, setNone] = useState(false);
  const [busy, setBusy] = useState<'before' | 'after' | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const keep = useRef<number | null>(null); // scroll height before older messages went in on top
  useEffect(() => {
    void api.explore<Thread>('thread', [String(rowid)]).then((r) => (!isError(r) ? setT(r) : onNone ? onNone() : setNone(true)));
  }, [rowid]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !t) return;
    if (keep.current !== null) {
      el.scrollTop += el.scrollHeight - keep.current;
      keep.current = null;
    } else if (!el.dataset.placed) {
      el.dataset.placed = '1';
      el.querySelector(`[data-rowid="${rowid}"]`)?.scrollIntoView({ block: 'center' });
    }
  }, [t]);
  const more = (dir: 'before' | 'after') => {
    if (!t?.messages.length || busy) return;
    const edge = dir === 'before' ? t.messages[0] : t.messages[t.messages.length - 1];
    if (!edge.at) return;
    setBusy(dir);
    void api.explore<Thread>('thread', [String(rowid), dir, edge.at, edge.rowid]).then((r) => {
      setBusy(null);
      if (isError(r)) return;
      if (dir === 'before') keep.current = box.current?.scrollHeight ?? null;
      setT((p) => p && (dir === 'before' ? { ...p, messages: [...r.messages, ...p.messages], more_before: r.more_before }
        : { ...p, messages: [...p.messages, ...r.messages], more_after: r.more_after }));
    });
  };
  const images = useThumbs(t ? t.messages.filter((m) => m.image).map((m) => m.rowid) : []);
  const explore = t?.explore && onExplore ? t.explore : null;
  return (
    <>
      {!t ? (none ? <p>This conversation couldn't be opened.</p> : <div className="empty"><Spinner /></div>) : (
        <>
          <div className="convo-head">
            {t.group ? <GroupAvatar names={[...new Set(t.messages.filter((m) => !m.me && m.author).map((m) => m.author!))].slice(0, 3)} size={52} /> : <Avatar name={t.name} who={t.name} size={52} />}
            <h2 className="truncate">{t.name}</h2>
            <div className="convo-sub">{t.app} · {t.group ? 'group conversation' : 'one on one'}{t.one_sided ? ` · ${t.app} keeps only your side` : ''}</div>
          </div>
          <div className="convo" ref={box} data-testid="convo">
            {t.more_before && <div className="convo-more"><Button size="small" onClick={() => more('before')} disabled={!!busy} testAction="convo-earlier">{busy === 'before' ? 'Loading…' : 'Show Earlier'}</Button></div>}
            {t.messages.map((m, i) => {
              const prev = t.messages[i - 1];
              const dated = !!m.ts; // none that can be right: "No date", not a day in 1970
              const newDay = !prev || prev.ts?.slice(0, 10) !== m.ts?.slice(0, 10);
              const gap = prev && !newDay && Date.parse(m.ts ?? '') - Date.parse(prev.ts ?? '') > 3600_000;
              const who = m.me ? 'You' : m.author ?? t.name;
              const newSender = !prev || prev.me !== m.me || prev.author !== m.author || newDay || gap || prev.kind === 'reaction' || !!prev.unsent;
              const anchor = m.rowid === rowid ? 'anchor' : '';
              return (
                <div key={m.rowid}>
                  {newDay && <div className="convo-day">{dated ? byClock(m.ts, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) : 'No date'}</div>}
                  {(newDay || gap) && dated && <div className="convo-time">{byClock(m.ts, { hour: 'numeric', minute: '2-digit' })}</div>}
                  {m.kind === 'reaction' || m.unsent ? (
                    <div className={`convo-reaction ${anchor}`} data-rowid={m.rowid}>{who} {m.unsent ? 'unsent a message' : lowerFirst(m.text)}</div>
                  ) : (
                    <div className={`msg-row ${m.me ? 'me' : 'them'} ${newSender ? 'first' : ''} ${anchor}`} data-rowid={m.rowid}
                      title={dated ? byClock(m.ts, { dateStyle: 'medium', timeStyle: 'short' }) : 'No date'}>
                      {t.group && !m.me && newSender && <div className="msg-author">{who}</div>}
                      <MessageBody m={m} picture={images.has(m.rowid) ? images.get(m.rowid) ?? null : undefined} onRecord={onRecord} />
                    </div>
                  )}
                </div>
              );
            })}
            {t.more_after && <div className="convo-more"><Button size="small" onClick={() => more('after')} disabled={!!busy} testAction="convo-later">{busy === 'after' ? 'Loading…' : 'Show Later'}</Button></div>}
          </div>
        </>
      )}
      <div className="sheet-actions">
        {t && <Button onClick={() => onRecord(rowid)} testAction="convo-details">This Message's Details</Button>}
        {explore && <Button onClick={() => onExplore!(explore)} testAction="convo-explore" title={explore.page === 'person' ? `${explore.name}'s page in Explore` : `${explore.name} in Group Chats`}>Open in Explore</Button>}
        <span className="spacer" />
        <Button kind="primary" onClick={onDone}>Done</Button>
      </div>
    </>
  );
}

// One message's bubbles, as Messages draws them: its picture (picture: undefined while it comes, null when it isn't
// on this Mac), anything else that came with it by name, its text (up to three emoji alone, large), the reactions
// kept on it, and "Edited", which shows what it said before where that's kept. In a conversation, and in the few
// messages an Ask answer shows (embeds.tsx).
export function MessageBody({ m, picture, onRecord }: { m: ThreadMessage; picture: string | null | undefined; onRecord: (n: number) => void }) {
  const [earlier, setEarlier] = useState(false);
  const side = m.me ? 'me' : 'them';
  const attached = m.attachments ?? [];
  const reactions = m.reactions ?? [];
  return (
    <>
      {earlier && m.before?.map((x, i) => <div key={i} className={`bubble ${side} earlier`} data-testid="msg-earlier">{x}</div>)}
      {m.image && (picture === null
        ? <div className={`bubble ${side} attachment`}><Glyph name="photo" size={13} />Photo</div>
        : <button className="msg-image" onClick={() => onRecord(m.rowid)} title="Open this message">{picture ? <img src={picture} alt="" draggable={false} /> : <Glyph name="photo" size={20} />}</button>)}
      {attached.map((a) => <div key={a} className={`bubble ${side} attachment`} data-testid="msg-attachment"><Glyph name={PICTURE.test(a) ? 'photo' : 'doc'} size={13} /><span className="truncate">{a}</span></div>)}
      {(m.text || (!m.image && !attached.length)) && (emojiOnly(m.text) ? <div className="bubble-emoji">{m.text}</div>
        : <div className={`bubble ${side} ${m.text ? '' : 'attachment'}`}>{m.text || <><Glyph name="doc" size={13} />Attachment</>}</div>)}
      {reactions.length > 0 && (
        <div className="msg-reactions" data-testid="msg-reactions" title={reactions.map((x) => `${x.who ?? 'Someone'}: ${x.reaction}`).join('\n')}>
          {reactions.map((x, i) => <span key={i}>{x.reaction}</span>)}
        </div>
      )}
      {m.edited && (m.before?.length
        ? <button className="msg-edited" onClick={() => setEarlier(!earlier)} aria-expanded={earlier} data-testid="msg-edited">{earlier ? 'Hide Edits' : 'Edited'}</button>
        : <div className="msg-edited" data-testid="msg-edited">Edited</div>)}
    </>
  );
}

const PICTURE = /\.(heic|heif|jpe?g|png|gif|webp|tiff?)$/i;
// Up to three emoji and nothing else, which Messages draws large, without a bubble.
const emojiOnly = (s: string) => /^(\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(s) && /\p{Extended_Pictographic}/u.test(s)
  && [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s.trim())].filter((g) => g.segment.trim()).length <= 3;

// "Loved “ok”" -> "loved “ok”", after a name.
const lowerFirst = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);

// ---------------------------------------------------------------- charts

export type Tip = { x: number; y: number; title: string; rows: [string, string][] } | null;

export function tipAt(e: { clientX: number; clientY: number }, ref: RefObject<HTMLElement | null>, title: string, rows: [string, string][]): Tip {
  const r = ref.current?.getBoundingClientRect();
  return r ? { x: e.clientX - r.left, y: e.clientY - r.top, title, rows } : null;
}

export function TipBox({ tip }: { tip: Tip }) {
  if (!tip) return null;
  return (
    <div className="viz-tip" style={{ left: tip.x, top: tip.y }} role="status">
      {tip.rows.map(([v, l], i) => <div key={i}><b>{v}</b> {l}</div>)}
      <div className="viz-tip-title">{tip.title}</div>
    </div>
  );
}

export function useSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T | null>(null);
  const [s, setS] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setS({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, s];
}
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const [ref, s] = useSize<T>();
  return [ref, s.w];
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v)!;
}

// Columns: one series, one blue. Bars at most 24px wide with a 4px rounded cap, from one baseline, growing up from it
// in turn; the whole band is the hover target.
export function Columns({ data, height, unit, xTicks }: { data: { key: string; label: string; value: number; detail?: [string, string][] }[]; height: number; unit: string; xTicks?: { key: string; label: string }[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const [hover, setHover] = useState<string | null>(null);
  const left = 42, bottom = 18, top = 6;
  const plotW = Math.max(0, width - left), plotH = height - bottom - top;
  const max = niceMax(Math.max(...data.map((d) => d.value)));
  const band = data.length ? plotW / data.length : 0;
  const bw = Math.max(1, Math.min(24, band - (band > 4 ? 2 : 0)));
  return (
    <div ref={ref} className="viz" style={{ height }} onPointerLeave={() => { setTip(null); setHover(null); }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={`${unit} over ${data.length} periods`}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={left} x2={width} y1={top + plotH * (1 - f)} y2={top + plotH * (1 - f)} className={f === 0 ? 'axis' : 'grid'} />
              <text x={left - 6} y={top + plotH * (1 - f) + 3.5} className="tick" textAnchor="end">{Number.isInteger(max * f) ? count(max * f) : (max * f).toFixed(1)}</text>
            </g>
          ))}
          {data.map((d, i) => {
            const h = (d.value / max) * plotH;
            const x = left + i * band + (band - bw) / 2;
            const r = Math.min(4, bw / 2, h);
            return (
              <g key={d.key} onPointerMove={(e) => { setHover(d.key); setTip(tipAt(e, ref, d.label, [[count(d.value), unitOf(d.value, unit)], ...(d.detail ?? []).map(([a, n]) => [n, a] as [string, string])])); }}>
                <rect x={left + i * band} y={top} width={band} height={plotH} fill="transparent" />
                {h > 0 && <path className={`bar grow ${hover === d.key ? 'hover' : ''}`} style={{ animationDelay: `${Math.round((i / data.length) * 450)}ms` }}
                  d={`M${x},${top + plotH}V${top + plotH - h + r}Q${x},${top + plotH - h} ${x + r},${top + plotH - h}H${x + bw - r}Q${x + bw},${top + plotH - h} ${x + bw},${top + plotH - h + r}V${top + plotH}Z`} />}
              </g>
            );
          })}
          {(xTicks ?? []).map((t) => {
            const i = data.findIndex((d) => d.key === t.key);
            return i < 0 ? null : <text key={t.key} x={left + i * band + band / 2} y={height - 4} className="tick" textAnchor="middle">{t.label}</text>;
          })}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}

// Five steps of one blue, picked by where a value falls among the non-zero ones (so one huge day doesn't wash out the
// rest); zero is the empty fill.
export function binner(values: number[]): (v: number) => number {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!nz.length) return () => 0;
  const cut = [0.2, 0.4, 0.6, 0.8].map((q) => nz[Math.min(nz.length - 1, Math.floor(q * nz.length))]);
  return (v) => (v <= 0 ? 0 : 1 + cut.filter((c) => v > c).length);
}

// Day by hour. The cells fade in corner to corner; switching what's shown recolors them in place.
function HeatGrid({ grid, unit }: { grid: number[][]; unit: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const left = 34, top = 16;
  const cell = Math.max(8, Math.min(38, Math.floor((width - left) / 24)));
  const bin = binner(grid.flat());
  return (
    <div ref={ref} className="viz" onPointerLeave={() => setTip(null)} data-testid="heat-grid">
      {width > 0 && (
        <svg width={left + cell * 24} height={top + cell * 7} role="img" aria-label={`${unit} by day and hour`}>
          {[0, 6, 12, 18].map((h) => <text key={h} x={left + h * cell} y={10} className="tick">{hourLabel(h)}</text>)}
          {grid.map((row, w) => (
            <g key={w}>
              <text x={left - 6} y={top + w * cell + cell / 2 + 3.5} className="tick" textAnchor="end">{WEEKDAYS[w].slice(0, 3)}</text>
              {row.map((v, h) => (
                <rect key={h} x={left + h * cell + 1.5} y={top + w * cell + 1.5} width={cell - 3} height={cell - 3} rx={Math.min(6, cell / 4)} className={`heat heat-${bin(v)} pop`}
                  style={{ animationDelay: `${(w + h) * 14}ms` }}
                  onPointerMove={(e) => setTip(tipAt(e, ref, `${WEEKDAYS[w]}s, ${hourLabel(h)} to ${hourLabel(h + 1)}`, [[count(v), unitOf(v, unit)]]))} />
              ))}
            </g>
          ))}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}

export function GridTable({ grid }: { grid: number[][] }) {
  return (
    <div className="table-wrap">
      <table className="viz-table small">
        <thead><tr><th />{Array.from({ length: 24 }, (_, h) => <th key={h}>{hourLabel(h).replace(' ', '')}</th>)}</tr></thead>
        <tbody>{grid.map((row, w) => <tr key={w}><td>{WEEKDAYS[w].slice(0, 3)}</td>{row.map((v, h) => <td key={h}>{v ? count(v) : ''}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function HeatLegend() {
  return <span className="heat-legend" aria-hidden>Less {[0, 1, 2, 3, 4, 5].map((b) => <i key={b} className={`heat heat-${b}`} />)} More</span>;
}

// A year as weeks (columns, Monday first) by weekday (rows), like a contribution calendar, filling in week by week.
function Calendar({ year, value, unit, onDay }: { year: number; value: (d: string) => number; unit: string; onDay?: (d: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const start = new Date(year, 0, 1);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const days: { d: string; date: Date; col: number; row: number }[] = [];
  const today = iso(new Date());
  let cols = 0;
  for (let t = new Date(start), i = 0; t.getFullYear() <= year && i < 380; t.setDate(t.getDate() + 1), i++) {
    if (t.getFullYear() !== year) continue;
    cols = Math.floor(i / 7) + 1; // the whole year's width, so months sit where they always do
    if (iso(t) <= today) days.push({ d: iso(t), date: new Date(t), col: Math.floor(i / 7), row: i % 7 }); // not days to come
  }
  const left = 28, top = 16;
  const cell = Math.max(8, Math.min(18, Math.floor((width - left) / cols)));
  const vals = days.map((x) => value(x.d));
  const bin = binner(vals);
  return (
    <div ref={ref} className="viz" onPointerLeave={() => setTip(null)} data-testid="calendar">
      {width > 0 && (
        <svg width={left + cell * cols} height={top + cell * 7} role="img" aria-label={`${unit} in ${year}, day by day`}>
          {days.filter((x) => x.date.getDate() === 1).map((x) => <text key={x.d} x={left + x.col * cell} y={10} className="tick">{x.date.toLocaleDateString(undefined, { month: 'short' })}</text>)}
          {[0, 2, 4].map((r) => <text key={r} x={left - 6} y={top + r * cell + cell / 2 + 3.5} className="tick" textAnchor="end">{WEEKDAYS[r].slice(0, 3)}</text>)}
          {days.map((x, i) => (
            <rect key={x.d} x={left + x.col * cell + 1.5} y={top + x.row * cell + 1.5} width={cell - 3} height={cell - 3} rx={Math.min(4, cell / 4)}
              className={`heat heat-${bin(vals[i])} pop ${onDay && vals[i] ? 'day-link' : ''}`} data-day={x.d}
              style={{ animationDelay: `${x.col * 9}ms` }} onClick={onDay && vals[i] ? () => onDay(x.d) : undefined}
              onPointerMove={(e) => setTip(tipAt(e, ref, dayLabel(x.d), [[count(vals[i]), unitOf(vals[i], unit)]]))} />
          ))}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}

// The usual end of the day, by year: one series, a 2px line that draws itself, with 8px dots ringed in the surface color.
function BedtimeLine({ points }: { points: { key: string; value: number }[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const height = 150, left = 54, top = 10, bottom = 20;
  const lo = Math.floor(Math.min(...points.map((p) => p.value))) - 1, hi = Math.ceil(Math.max(...points.map((p) => p.value))) + 1;
  const plotW = width - left - 12, plotH = height - top - bottom;
  const x = (i: number) => left + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v: number) => top + ((v - lo) / (hi - lo)) * plotH; // later is lower, like a clock running down
  const ticks = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((h, _, a) => a.length <= 6 || (h - lo) % 2 === 0);
  return (
    <div ref={ref} className="viz" style={{ height }} onPointerLeave={() => setTip(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="When your day winds down, by year">
          {ticks.map((h) => <g key={h}><line x1={left} x2={width - 12} y1={y(h)} y2={y(h)} className="grid" /><text x={left - 6} y={y(h) + 3.5} className="tick" textAnchor="end">{hourLabel(h)}</text></g>)}
          <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} className="line draw" pathLength={1} />
          {points.map((p, i) => (
            <g key={p.key} onPointerMove={(e) => setTip(tipAt(e, ref, p.key, [[hourLabel(p.value), 'usually']]))}>
              <circle cx={x(i)} cy={y(p.value)} r={14} fill="transparent" />
              <circle cx={x(i)} cy={y(p.value)} r={4} className="dot pop" style={{ animationDelay: `${200 + (i / Math.max(1, points.length - 1)) * 700}ms` }} />
              {(points.length <= 12 || i % 2 === points.length % 2) && <text x={x(i)} y={height - 4} className="tick" textAnchor="middle">{p.key}</text>}
            </g>
          ))}
        </svg>
      )}
      <TipBox tip={tip} />
    </div>
  );
}

// ---------------------------------------------------------------- what a tile needs

// What each tile needs before it has anything to say, how much of it there is so far (so a tile with a little isn't
// taken for one with none), and the sources that bring it (`from` names exactly those: shared/explore.ts EXPLORE_FROM).
// A tile without enough is greyed and locked; opening it says what it would show and where that comes from.
type Need = { enough: (d: never) => boolean; need: string; so?: (d: never) => string | null; from: string; add: string[]; shows: string };
const sofar = (n: number, of: number, one: string, many?: string) => (n > 0 ? `${count(n)} of ${counted(of, one, many)} so far` : null);
const NEEDS: Partial<Record<HomeId, Need>> = {
  people: { enough: (d: People) => d.people.length >= 1, need: 'your conversations', from: 'From Messages, your iPhone backup, Instagram, Facebook or Discord',
    add: EXPLORE_FROM.people, shows: 'Who you talk to most, year by year and across every app, and how each friendship has gone.' },
  groups: { enough: (d: GroupChats) => d.groups.length > 0, need: 'a group chat', from: 'From Messages, your iPhone backup or Facebook',
    add: EXPLORE_FROM.groups, shows: 'Every group chat you\'re in: who talks most, when it\'s busiest, its own words and emoji.' },
  places: { enough: (d: Places) => d.points.length > 0, need: 'photos with places', from: 'From Photos or Google Photos', add: EXPLORE_FROM.places,
    shows: 'A map of everywhere your photos were taken, and your trips: the days you were far from home.' },
  journeys: { enough: (d: Journeys) => d.legs.length > 0, need: 'photos with places', from: 'From Photos or Google Photos', add: EXPLORE_FROM.journeys,
    shows: 'Every time you went somewhere far, how far you\'ve traveled, and which of the trips were flights.' },
  rhythms: { enough: (d: Rhythms) => Object.keys(d.kinds).length > 0, need: 'messages, browsing or photos', from: 'From Messages, your browsing history, or Photos',
    add: EXPLORE_FROM.rhythms, shows: 'When in the day and week you message, browse, search, watch and code.' },
  made: { enough: (d: Made) => Object.values(d.days).some((c) => Object.entries(c).some(([k, n]) => k !== 'photos' && n)), need: 'things you made',
    from: 'From your code, notes, documents or coding assistants', add: EXPLORE_FROM.made, shows: 'What you made, day by day: code, writing, posts and AI conversations.' },
  // A year with something in it (twenty records or more, py/explore.py years_present): else it would open on an empty one.
  year: { enough: (d: YearStory) => d.years.length > 0, need: 'more of your history', from: 'From Messages, Photos, your browsing history or your iPhone backup',
    add: EXPLORE_FROM.year, shows: 'Your year as a story, a slide at a time: who you talked to, where you went, what you made and played, and every number at once.' },
  firsts: { enough: (d: Firsts) => d.items.length >= 3, need: 'your history', so: (d: Firsts) => sofar(d.items.length, 3, 'first'), from: 'From Messages or Photos',
    add: EXPLORE_FROM.firsts, shows: 'Your firsts: the first message with each person, the first time in each country and city, each project and app.' },
  listening: { enough: (d: Listening) => d.plays >= 50, need: 'your listening history', so: (d: Listening) => sofar(d.plays, 50, 'song'),
    from: 'From Spotify, YouTube in your Google export, or Screen Time', add: EXPLORE_FROM.listening,
    shows: 'Your top artists and songs each year, your eras, the songs you had on repeat, and when you listen.' },
  movement: { enough: (d: Movement) => d.days >= 14, need: 'your Health data', so: (d: Movement) => sofar(d.days, 14, 'day of steps', 'days of steps'),
    from: 'From your iPhone backup, or the Health app on your iPhone', add: EXPLORE_FROM.movement, shows: 'Your steps and sleep over the years: your biggest days, your streaks, your bedtimes, and how trips change them.' },
  curiosity: { enough: (d: Curiosity) => d.searches >= 50, need: 'your searches', so: (d: Curiosity) => sofar(d.searches, 50, 'search', 'searches'),
    from: 'From Google, or your browsing history', add: EXPLORE_FROM.curiosity, shows: 'What you searched for each year, the questions you asked, and what you looked up before each trip.' },
  watching: { enough: (d: Watching) => d.videos >= 30, need: 'what you watched', so: (d: Watching) => sofar(d.videos, 30, 'video'),
    from: 'From YouTube in your Google export or browsing history, or Netflix in your iPhone backup', add: EXPLORE_FROM.watching,
    shows: 'Your most-watched channels and shows, what you watched again, and your late nights.' },
  'they-know': { enough: (d: TheyKnow) => d.advertisers + d.decided_count + d.told_count > 0, need: 'an export with your ad data',
    from: 'From Instagram, Facebook, X or LinkedIn', add: EXPLORE_FROM['they-know'],
    shows: 'Every advertiser that has you on a list, what each service decided about you, and who told them what you did elsewhere.' },
  core: { enough: (d: CoreMemories) => d.moments.length >= 3, need: 'your photos or messages', so: (d: CoreMemories) => sofar(d.moments.length, 3, 'moment'),
    from: 'From Photos, Messages or your iPhone backup', add: EXPLORE_FROM.core,
    shows: 'The moments that stand out in your life, each a glowing orb colored by the feeling it held: trips, big days, good news and firsts.' },
};
const lockedBy = (id: HomeId, data: unknown) => !!data && !!NEEDS[id] && !(NEEDS[id]!.enough as (d: unknown) => boolean)(data);
const soFar = (id: HomeId, data: unknown) => (NEEDS[id]?.so as ((d: unknown) => string | null) | undefined)?.(data) ?? null;

// "Needs your photos", or more of them once some are in.
const needOf = (n: Need, so: string | null, snap?: Snapshot) =>
  `${so || (n.need.startsWith('your ') && n.add.some((s) => snap?.sources.some((v) => v.id === s && v.section === 'done' && v.records > 0))) ? 'more of ' : ''}${n.need}`;

function LockedTile({ id, data, snap }: { id: HomeId; data: unknown; snap?: Snapshot }) {
  const n = NEEDS[id]!;
  const so = soFar(id, data);
  const art = ART[id];
  return (
    <>
      <div className="tile-locked-art" aria-hidden>
        {n.add.length > 0 ? (
          <span className="lock-logos">
            {n.add.slice(0, 5).map((s, i, all) => <span key={s} className="lock-logo" style={{ '--r': `${(i - (all.length - 1) / 2) * 9}deg`, animationDelay: `${120 + i * 60}ms` } as CSSProperties}><SourceIcon id={s} size={46} /></span>)}
            <span className="lock-badge"><Glyph name="lock" size={11} strokeWidth={2.4} /></span>
          </span>
        ) : <span className="lock-emblem"><Glyph name={art.glyph} size={26} strokeWidth={1.7} /><span className="lock-badge"><Glyph name="lock" size={10} strokeWidth={2.4} /></span></span>}
      </div>
      <div className="tile-locked" data-testid={`locked-${id}`}>
        <span className="lock-mark"><Glyph name="lock" size={15} strokeWidth={2.2} /></span>
        <div className="tile-note"><b>Needs {needOf(n, so, snap)}</b>{so && <><br />{so}</>}<br />{n.from}</div>
      </div>
    </>
  );
}

function LockedView({ ctx, id }: { ctx: Ctx; id: HomeId }) {
  const art = ART[id], n = NEEDS[id]!;
  const a = useArtifact<unknown>(id);
  const so = a.data ? soFar(id, a.data) : null;
  const read = n.add.map((s) => ctx.snap?.sources.find((v) => v.id === s)).filter((v) => v?.section === 'done').map((v) => v!.name);
  const who = (id === 'people' || id === 'groups') && read.length > 0 && !!ctx.snap && !ctx.snap.identity?.names.length; // it's told apart by who you are
  return (
    <div className="stagger" data-testid="explore-locked">
      <section className="locked-hero">
        <div className="lock-ring" style={tone(art.tone)}><Glyph name={art.glyph} size={34} strokeWidth={1.6} /><span className="lock-badge"><Glyph name="lock" size={12} strokeWidth={2.4} /></span></div>
        <h2>{art.title} needs {who ? 'to know who you are' : needOf(n, so, ctx.snap)}</h2>
        {so && <p className="locked-so">{so}</p>}
        <p>{who ? 'Your chats are in your library, but not yet which side of them is yours. Say your name and addresses, and this opens.' : n.shows}</p>
        {who && ctx.onSource && <Button kind="primary" onClick={() => ctx.onSource!('identity')} testAction="locked-identity">Who You Are…</Button>}
      </section>
      <SourceRows ids={n.add} ctx={ctx} title="Where it comes from"
        note={who ? `Already read: ${andList(read)}.` : read.length ? `Not enough in ${andList(read)} yet.`
          : 'Bring in any of these: this opens once it\'s read.'} />
    </div>
  );
}

// ---------------------------------------------------------------- listening

export const hrs = (min: number) => `${(min / 60).toFixed(1)} h`;
export function quarterRange(a: string, b: string) {
  const name = (q: string, end: boolean) => {
    const [y, n] = q.split('-Q').map(Number);
    return new Date(y, (n - 1) * 3 + (end ? 2 : 0), 15).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  };
  return a === b ? `${name(a, false).split(' ')[0]} to ${name(a, true)}` : `${name(a, false)} to ${name(b, true)}`;
}
export const yearsDesc = (r: Record<string, unknown>) => Object.keys(r).sort().reverse();
function RankRow({ i, title, sub, value, onClick }: { i: number; title: string; sub?: string; value: string; onClick?: () => void }) {
  return (
    <button className="person-row rank-row" onClick={onClick} style={{ animationDelay: `${Math.min(i, 14) * 25}ms` }} title={[title, sub].filter(Boolean).join(' · ')}>
      <span className="rank">{i + 1}</span>
      <span className="person-main"><span className="truncate person-name">{title}</span>{sub && <span className="person-sub truncate">{sub}</span>}</span>
      <span className="row-num">{value}</span>
    </button>
  );
}
function HourColumns({ values, unit }: { values: number[]; unit: string }) {
  return <Columns data={values.map((n, h) => ({ key: String(h), label: `${hourLabel(h)} to ${hourLabel(h + 1)}`, value: n }))} height={150} unit={unit}
    xTicks={[0, 6, 12, 18].map((h) => ({ key: String(h), label: hourLabel(h) }))} />;
}
// Months as columns: every month from the first to the last; with a year, that year's, January to December (or to
// this month).
function MonthColumns({ months, unit, average, year }: { months: Record<string, number>; unit: string; average?: boolean; year?: string }) {
  const now = iso(new Date()).slice(0, 7);
  const ms = year ? Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => m <= now) : fillMonths(Object.keys(months));
  const ticks = year ? ms.filter((_, i) => i % 3 === 0).map((m) => ({ key: m, label: new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short' }) })) : yearTicks(ms);
  return <Columns data={ms.map((m) => ({ key: m, label: monthLabel(m), value: months[m] ?? 0 }))} height={150} unit={average ? `${unit} a day, on average` : unit} xTicks={ticks} />;
}
export function MiniCols({ values, from, to }: { values: number[]; from?: string; to?: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className="mini-cols-wrap">
      <div className="mini-cols">{values.map((v, i) => <i key={i} style={{ height: `${Math.max(4, (v / max) * 100)}%`, animationDelay: `${150 + i * 20}ms` }} />)}</div>
      {(from || to) && <div className="mini-axis"><span>{from}</span><span>{to}</span></div>}
    </div>
  );
}

function ListeningTile({ d }: { d: Listening }) {
  const ys = yearsDesc(d.years);
  const recent = ys.find((y) => d.years[y].top_artists.length >= 3);
  const top = recent ? d.years[recent].top_artists : d.top_artists;
  return (
    <>
      {d.artists > 0 && <TileNum value={d.artists} unit={d.artists === 1 ? 'artist' : 'artists'} id="home-artists" />}
      {d.artists === 0 ? <TileNum value={d.plays} unit="songs played" id="home-plays" />
        : <div className="tile-sub"><Num value={d.plays} id="home-plays" /> songs played{recent ? ` · most in ${recent}:` : ''}</div>}
      <TileBubbles items={top.slice(0, 9)} value={(a) => a.plays} testId="tile-artists" render={(a, size, i) => (
        <span className={`lm-bubble ${i === 0 ? 'top' : ''}`} style={artStyle(a.name)} title={`${a.name}: ${counted(a.plays, 'play')}`}>
          {size >= 60 ? <span className="lm-bubble-name" style={{ fontSize: Math.max(10.5, Math.min(16, size / 7.2)) }}>{a.name}</span>
            : size >= 24 ? <span className="lm-bubble-ini" style={{ fontSize: Math.max(9, size * 0.31) }}>{initials(a.name) || a.name.slice(0, 1)}</span> : null}
          {size >= 92 && <span className="lm-bubble-n">{count(a.plays)}</span>}
        </span>
      )} />
    </>
  );
}

function ListeningView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<Listening>('listening');
  const [picked, setYear] = useKept('year', 'all');
  const [artistsAs, setArtistsAs] = useKept<'bubbles' | 'list'>('artists-as', 'bubbles');
  const example = useIsExample();
  const [sharing, setSharing] = useState(false);
  if (!data) return <Building k={k} what="listening" error={error} />;
  const years = yearsDesc(data.years);
  const year = picked === 'all' || data.years[picked] ? picked : 'all';
  const y = year === 'all' ? null : data.years[year];
  const artists = y ? y.top_artists : data.top_artists;
  const tracks = y ? y.top_tracks : data.top_tracks;
  // A year's eras: the ones that ran through it.
  const eras = y ? data.eras.filter((e) => e.start <= `${year}-Q4` && e.end >= `${year}-Q1`) : data.eras;
  const repeat = y ? y.on_repeat ?? [] : data.on_repeat;
  const tl = y ? y.timeline : data.timeline;
  const inY = y ? ` in ${year}` : '';
  return (
    <div className="stagger" data-testid="explore-listening">
      <section className="explore-hero tinted" style={tone('pink')}>
        <Eyebrow glyph="music">Listening</Eyebrow>
        <div className="hero-split">
          <div>
            <div className="hero-num"><b><Num value={data.plays} id="ls-plays" /></b> <span>{word(data.plays, 'song')} played</span></div>
            <div className="hero-sub">{data.artists > 0 && `${counted(data.artists, 'artist')}, `}{counted(data.songs, 'song')}{data.first ? `, since ${monthYear(data.first.ts)}` : ''}. From {andList(Object.keys(data.from))}.</div>
          </div>
          {data.minutes > 0 && <div className="hero-aside"><b><Num value={Math.round(data.minutes / 60)} id="ls-hours" /></b><span>{word(Math.round(data.minutes / 60), 'hour')} of music</span></div>}
        </div>
      </section>
      <div className="explore-bar">
        <YearPicker years={years} value={year} onChange={setYear} all testId="listening-year" />
        {!example && tracks.length > 0 && <Button testAction="share-listening" title="A picture of what you played most, to send to friends" onClick={() => setSharing(true)}><Glyph name="share" size={13} />Share…</Button>}
      </div>
      {sharing && <ListeningShareSheet data={data} year={year} onClose={() => setSharing(false)} />}
      {y && (
        <BigStats items={[
          { label: `Played in ${year}`, value: y.plays, id: `ls-y-${year}`, sub: word(y.plays, 'song') },
          y.minutes > 0 && { label: 'Hours', value: Math.round(y.minutes / 60), id: `ls-h-${year}` },
          y.artists > 0 && { label: 'Artists', value: y.artists, id: `ls-a-${year}` },
          y.artists > 0 && { label: 'New to you', value: y.new_artists, id: `ls-n-${year}`, sub: y.new_artists === 1 ? 'an artist you first played' : 'artists you first played' },
        ]} />
      )}
      {artists.length > 0 && <Panel title={`Your artists${inY}`} note={artistsAs === 'bubbles' ? 'Each sized by how often you played them. Click one for their latest play' : 'Click one for their latest play'} testId="listening-artists"
        right={<Segmented items={[{ id: 'bubbles', label: 'Bubbles', testId: 'listening-artists-bubbles' }, { id: 'list', label: 'List', testId: 'listening-artists-list' }]} value={artistsAs} onChange={setArtistsAs} />}>
        {artistsAs === 'bubbles' ? <ArtistBubbles artists={artists} onRecord={ctx.onRecord} />
          : <HBars rows={artists.map((a) => ({ key: a.name, label: a.name, value: a.plays, onClick: () => ctx.onRecord(a.rowid) }))} unit="plays" />}
      </Panel>}
      {tracks.length > 0 && <Panel title={`Top songs${inY}`} note="Point at a song to put it on the turntable; click one for its latest play"><Turntable tracks={tracks} onRecord={ctx.onRecord} /></Panel>}
      {tl && tl.keys.length > 1 && (
        <Panel title={`Song of the ${UNIT_WORD[tl.unit]}${inY}`} note={`Move along the bars: each ${UNIT_WORD[tl.unit]}'s most-played song, in its artist's colors. Click the record to open it`} testId="listening-steps">
          <SongOfTheStep tl={tl} onRecord={ctx.onRecord} />
        </Panel>
      )}
      {tl && tl.keys.length > 2 && tl.artists.length > 1 && (
        <Panel title={`Your artists over time${inY}`} note={eras.length ? 'Your top artists rising and fading. Under them, your eras: the artist you played most, season by season' : 'Your top artists rising and fading. Click one for their latest play'}>
          <Phases tl={tl} eras={eras} onRecord={ctx.onRecord} />
        </Panel>
      )}
      {repeat.length > 0 && (
        <Panel title={`On repeat${inY}`} note="One song, again and again, in a day" testId="listening-repeat">
          <Cassettes items={repeat} onRecord={ctx.onRecord} />
        </Panel>
      )}
      <div className="two-col">
        <Panel title="When you listen" note={`Songs by hour of the day${inY}. Point at an hour`} testId="listening-hours"><MediaClock hours={y?.by_hour ?? data.by_hour} unit="songs" testId="listening-clock" /></Panel>
        <Panel title="By day of the week" note={`Songs played${inY}, on each day`}><LevelMeter values={y?.weekday ?? data.weekday} unit="songs" /></Panel>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- moving and sleep

function MovementTile({ d }: { d: Movement }) {
  const ms = Object.entries(d.months).slice(-24);
  return (
    <div className="tile-split">
      <div>
        <TileNum value={d.avg} unit="steps a day" id="home-steps" />
        {d.best && <div className="tile-sub">Best day: <Num value={d.best.steps} id="home-best-steps" />, {dayLabel(d.best.date)}</div>}
        <div className="tile-sub"><Num value={d.goal_days} id="home-goal-days" /> {word(d.goal_days, 'day')} over {count(d.goal)}{d.sleep && d.sleep.nights >= 14 ? ` · ${hrs(d.sleep.avg_min)} ${d.sleep.in_bed ? 'in bed' : 'of sleep'}` : ''}</div>
      </div>
      {ms.length > 1 && <MiniCols values={ms.map(([, v]) => v)} from={monthYear(`${ms[0][0]}-15`)} to={monthYear(`${ms[ms.length - 1][0]}-15`)} />}
    </div>
  );
}

// The page itself is in explore_rhythms.tsx.
function MovementView({ ctx }: { ctx: Ctx }) {
  return <MovementPage ctx={ctx} />;
}

// ---------------------------------------------------------------- curiosity

function CuriosityTile({ d }: { d: Curiosity }) {
  const y = yearsDesc(d.years).find((yy) => d.years[yy].topics.length >= 3);
  return (
    <>
      <TileNum value={d.searches} unit={word(d.searches, 'search', 'searches')} id="home-searches" />
      {y && <div className="tile-sub">What {y} was about:</div>}
      {y && <WordCloud topics={d.years[y].topics.slice(0, 14)} />}
    </>
  );
}

function CuriosityView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<Curiosity>('curiosity');
  const years = useMemo(() => (data ? yearsDesc(data.years) : []), [data]);
  const [year, setYear] = useKept<string | null>('year', null);
  const typing = useMemo(() => (data && years.length ? typingItems(data.years[year && data.years[year] ? year : years[0]]) : []), [data, year, years]);
  if (!data) return <Building k={k} what="curiosity" error={error} />;
  const y = year && data.years[year] ? year : years[0];
  const v = data.years[y];
  const trips = data.before_trips.filter((t) => t.start.startsWith(y));
  return (
    <div className="stagger" data-testid="explore-curiosity">
      <section className="explore-hero tinted cu-hero" style={tone('yellow')}>
        <Eyebrow glyph="search">Curiosity</Eyebrow>
        <div className="hero-split">
          <div>
            <div className="hero-num"><b><Num value={data.searches} id="cu-searches" /></b> <span>{word(data.searches, 'search', 'searches')}</span></div>
            <div className="hero-sub">{counted(data.queries, 'different thing', 'different things')}{data.first ? `, since ${monthYear(data.first.ts)}` : ''}</div>
          </div>
          <div className="hero-aside"><b><Num value={data.questions} id="cu-questions" /></b><span>{word(data.questions, 'question')} you asked</span></div>
        </div>
        {typing.length > 0 && <TypingSearch key={y} items={typing} onRecord={ctx.onRecord} />}
      </section>
      {y && <div className="explore-bar"><YearPicker years={years} value={y} onChange={setYear} testId="curiosity-year" /></div>}
      {v && (
        <Panel title={`What ${y} was about`} note="Pick one to see its searches." testId="curiosity-topics">
          <TopicBubbles topics={v.topics} year={y} onRecord={ctx.onRecord} />
          <div className="viz-foot">{counted(v.count, 'search', 'searches')} in {y}</div>
        </Panel>
      )}
      {v && (
        <div className="two-col">
          <Panel title={`Questions you asked in ${y}`} testId="curiosity-questions">
            <QuestionBubbles key={y} questions={v.questions} year={y} onRecord={ctx.onRecord} />
          </Panel>
          <Panel title={`Rabbit holes in ${y}`} note="One search after another, on one thing." testId="curiosity-holes">
            <RabbitHoles key={y} holes={v.holes ?? []} year={y} onRecord={ctx.onRecord} />
          </Panel>
        </div>
      )}
      {trips.length > 0 && (
        <Panel title={`Before you went, in ${y}`} note="What you looked up in the weeks before a trip. Point at a light to see the search." testId="curiosity-trips">
          <TripRunways trips={trips} onRecord={ctx.onRecord} />
        </Panel>
      )}
      {v && (
        <div className="two-col">
          <Panel title={`Searched again and again in ${y}`} note="From the first time to the last, darker the more often" testId="curiosity-again">
            <AgainLanes key={y} top={v.top ?? []} year={y} onRecord={ctx.onRecord} />
          </Panel>
          <Panel title="When you search" note={`By hour of the day, in ${y}`}><SearchClock values={v.by_hour ?? data.by_hour} one="search" many="searches" /></Panel>
        </div>
      )}
      <Panel title="Every month" note="Click a year to see it">
        <MonthRiver months={data.months} year={y} unit="searches" onYear={setYear} />
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- watching

// Words as a cloud: the most searched biggest and boldest, in the middle, the rest out to either side.
function WordCloud({ topics }: { topics: { word: string; count: number }[] }) {
  const max = Math.max(1, ...topics.map((t) => t.count));
  const order: typeof topics = [];
  topics.forEach((t, i) => (i % 2 ? order.push(t) : order.unshift(t)));
  const px = (t: { count: number }) => 11 + 17 * Math.sqrt(t.count / max);
  // Every word in the room: all of them shrunk together until, wrapped line by line (each word guessed at 0.6 of its size
  // a letter), they fit. Worked out from the room's size, so it's the same however the tile came to be drawn.
  const [ref, size] = useSize<HTMLDivElement>();
  const fit = useMemo(() => {
    if (!size.w || !size.h) return 1;
    for (let f = 1; f > 0.5; f -= 0.05) {
      let line = 0, tall = 0, total = 0;
      for (const t of order) {
        const fs = px(t) * f, w = t.word.length * fs * 0.6 + 9;
        if (line && line + w > size.w) { total += tall; line = 0; tall = 0; }
        line += w;
        tall = Math.max(tall, fs * 1.12);
      }
      if (total + tall <= size.h - 4) return f;
    }
    return 0.5;
  }, [topics, size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className="tile-cloud" data-testid="tile-cloud">
      {order.map((t, i) => {
        const k = Math.sqrt(t.count / max);
        return <span key={t.word} className={`tile-word w${i % 4}`} style={{ fontSize: Math.round(px(t) * fit * 10) / 10, fontWeight: k > 0.7 ? 800 : k > 0.45 ? 700 : 600, animationDelay: `${150 + i * 40}ms` }}>{t.word}</span>;
      })}
    </div>
  );
}

// Watching's top channels and shows as a fan of video cards sized to the room, the most watched in front with its name,
// each with the logo of where it was watched.
function TileScreens({ shows }: { shows: Watching['top_channels'] }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const front = Math.max(0, Math.min(size.w * 0.54, size.h * 0.84 * 1.6)); // a card is 16:10
  return (
    <div ref={ref} className="tile-screens" data-testid="tile-screens" aria-hidden style={{ '--card-w': `${front}px` } as CSSProperties}>
      {front > 0 && shows.map((c, i) => (
        <span key={c.name} className={`tile-screen s${i}`} style={{ ...artStyle(c.name), animationDelay: `${140 + i * 70}ms` }}>
          <span className="tile-screen-play"><Glyph name="play" size={i ? 9 : 12} /></span>
          <span className="tile-screen-name">{c.name}</span>
          <span className="tile-screen-bar" />
          {c.service && <span className="tile-screen-from"><SourceIcon id={appIcon(c.service)} name={c.service} size={i ? 13 : 16} /></span>}
        </span>
      ))}
    </div>
  );
}

function WatchingTile({ d }: { d: Watching }) {
  const top = d.top_channels[0];
  return (
    <>
      <TileNum value={d.videos} unit={word(d.videos, 'video')} id="home-videos" />
      {top && <div className="tile-sub">Most watched: {short(top.name)}</div>}
      {d.top_channels.length > 0 ? (
        <TileScreens shows={d.top_channels.slice(0, 4)} />
      ) : <MiniCols values={d.by_hour} from="12 am" to="11 pm" />}
    </>
  );
}

function WatchingView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<Watching>('watching');
  const [picked, setYear] = useKept('year', 'all');
  if (!data) return <Building k={k} what="watching" error={error} />;
  const years = yearsDesc(data.years);
  const year = picked === 'all' || data.years[picked] ? picked : 'all';
  const y = year === 'all' ? null : data.years[year];
  const channels = y ? y.top_channels : data.top_channels;
  const binges = y ? y.binges ?? [] : data.binges;
  const again = y ? y.rewatched ?? [] : data.rewatched;
  const late = y ? y.after_midnight ?? 0 : data.after_midnight;
  const nights = data.nights ?? {};
  const inY = y ? ` in ${year}` : '';
  return (
    <div className="stagger" data-testid="explore-watching">
      <section className="explore-hero tinted" style={tone('purple')}>
        <Eyebrow glyph="play">Watching</Eyebrow>
        <div className="hero-split">
          <div>
            <div className="hero-num"><b><Num value={data.videos} id="wa-videos" /></b> <span>{word(data.videos, 'video')}</span></div>
            <div className="hero-sub">{Object.entries(data.from).map(([s, n]) => `${count(n)} on ${s}`).join(', ')}{data.first ? `, since ${monthYear(data.first.ts)}` : ''}</div>
          </div>
          {data.channels > 0 && <div className="hero-aside"><b><Num value={data.channels} id="wa-channels" /></b><span>{data.channels === 1 ? 'channel or show' : 'channels and shows'}</span></div>}
        </div>
      </section>
      {data.from.YouTube > 0 && data.youtube_history === false && (
        <p className="section-note" data-testid="watching-browser-only">Add your Google export to see all your YouTube history.</p>
      )}
      <div className="explore-bar"><YearPicker years={years} value={year} onChange={setYear} all testId="watching-year" /></div>
      <BigStats items={[
        y && { label: `Watched in ${year}`, value: y.count, id: `wa-y-${year}`, sub: word(y.count, 'video') },
        { label: `After midnight${inY}`, value: Math.round(late * 100), format: pct, id: `wa-night-${year}`, sub: '12 to 5 am' },
        binges[0] && { label: `Your longest night${inY}`, value: binges[0].count, id: `wa-binge-${year}`, sub: `videos, ${dayLabel(binges[0].date)}`, onClick: () => ctx.onRecord(binges[0].rowid) },
      ]} />
      {channels.length > 0 && (
        <Panel title={`Most watched${inY}`} note="Channels and shows: click one for its latest" testId="watching-channels">
          <PosterWall channels={channels} onRecord={ctx.onRecord} />
        </Panel>
      )}
      {binges.some((b) => b.videos?.length) && (
        <Panel title={`Your longest stretches${inY}`} note="The days you watched the most, video by video, across the sky at that hour. Click one to open it" testId="watching-nights">
          <LongNights binges={binges} onRecord={ctx.onRecord} />
        </Panel>
      )}
      <div className="two-col">
        <Panel title="When you watch" note={`Videos by hour of the day${inY}. Point at an hour`} testId="watching-hours"><MediaClock hours={y?.by_hour ?? data.by_hour} unit="videos" night={late} testId="watching-clock" /></Panel>
        {again.length > 0 && (
          <Panel title={`Watched again${inY}`} note="The same video more than once: one card for each time" testId="watching-again">
            <Rewatches items={again} onRecord={ctx.onRecord} />
          </Panel>
        )}
      </div>
      {Object.keys(nights).length > 0 ? (
        <Panel title={y ? `Every evening of ${year}` : 'Every evening'} note="A dot for each evening you watched, bigger for more. Click one to open its first video">
          <NightCalendar nights={nights} years={y ? [year] : years} onRecord={ctx.onRecord} />
        </Panel>
      ) : <Panel title={y ? `Every month of ${year}` : 'Every month'}><MonthColumns months={data.months} unit="videos" year={y ? year : undefined} /></Panel>}
    </div>
  );
}

// ---------------------------------------------------------------- words and dates

// A name for a line of text: contact names can be a paragraph long.
export const short = (name: string) => (name.length > 26 ? `${name.slice(0, 24).trimEnd()}…` : name);
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const monthYear = (ts: string) => byClock(ts, { month: 'short', year: 'numeric' });
export const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
export const monthLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
export function rangeLabel(a: string, b: string) {
  if (a === b) return dayLabel(a);
  const da = new Date(`${a}T12:00:00`), db = new Date(`${b}T12:00:00`);
  if (da.getFullYear() === db.getFullYear()) return `${da.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} to ${db.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  return `${dayLabel(a)} to ${dayLabel(b)}`;
}
// Every month from the first to the last with messages, so quiet months show as gaps, not as nothing.
export function fillMonths(ms: string[]): string[] {
  if (!ms.length) return [];
  const sorted = [...ms].sort();
  const out: string[] = [];
  let [y, m] = sorted[0].split('-').map(Number);
  const [ly, lm] = sorted[sorted.length - 1].split('-').map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}
export function yearTicks(months: string[]) {
  const ys = months.filter((m) => m.endsWith('-01'));
  const step = Math.ceil(ys.length / 8);
  return ys.filter((_, i) => i % step === 0).map((m) => ({ key: m, label: m.slice(0, 4) }));
}

// ---------------------------------------------------------------- what they know

// The services' own words for how an advertiser got you, said plainly.
const HOW_SAID: Record<AdHow, string> = {
  list: 'uploaded a list you were on', activity: 'matched what you did on its site or app', store: 'matched a visit to its store',
  lookalike: 'aims at people like you', catalog: 'showed you its catalog', excluded: 'chose not to reach you',
};
// The source each service's records come from, for its icon.
const SERVICE_SOURCE: Record<string, string> = { Facebook: 'facebook', Instagram: 'instagram', X: 'x', LinkedIn: 'linkedin', Google: 'google_takeout', TikTok: 'tiktok' };
export const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
// "Facebook and Instagram: uploaded a list you were on · X: aims at people like you": services that got you the same way, together.
function howSaid(services: Record<string, AdHow[]>) {
  const by = new Map<string, string[]>();
  for (const [s, hs] of Object.entries(services)) {
    const k = hs.map((h) => HOW_SAID[h]).join(', ');
    by.set(k, [...(by.get(k) ?? []), s]);
  }
  return [...by].map(([k, ss]) => `${andList(ss)}: ${k}`).join(' · ');
}
const ServiceIcons = ({ services, size = 16 }: { services: string[]; size?: number }) => (
  <span className="tk-services">{services.map((s) => <SourceIcon key={s} id={SERVICE_SOURCE[s] ?? s.toLowerCase()} size={size} />)}</span>
);

// How an advertiser got you, folded to three, the dot field's colors (styles.css --tk-*): a list it uploaded that you
// were on (your email or phone, from its customers); what you did on its site, app or store (and, on X, people like
// you); or both.
type Route = 'list' | 'both' | 'activity';
const ROUTES: { id: Route; label: string }[] = [
  { id: 'list', label: 'Had you on a list' }, { id: 'both', label: 'Both ways' }, { id: 'activity', label: 'Saw what you did' },
];
const ROUTE_LABEL = Object.fromEntries(ROUTES.map((r) => [r.id, r.label])) as Record<Route, string>;
// A name found by how it starts or a word in it starts ("air" is Airbnb and Air France, not Prairie Bank).
const words = (s: string) => s.toLowerCase().replace(/&/g, ' and ').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function nameHit(name: string, needle: string): boolean {
  const q = words(needle);
  if (!q.length) return true;
  const w = words(name);
  if (w.join('').startsWith(q.join(''))) return true;
  return w.some((_, i) => w.slice(i).join(' ').startsWith(q.join(' ')));
}
function routeOf(a: Advertiser): Route {
  const hs = Object.values(a.services).flat();
  const list = hs.includes('list'), other = hs.some((h) => h !== 'list' && h !== 'excluded');
  return list && other ? 'both' : list ? 'list' : 'activity';
}
const cssVar = (el: Element, name: string) => getComputedStyle(el).getPropertyValue(name).trim();
function useScheme() { // redraw a canvas when light and dark change
  const [n, setN] = useState(0);
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)');
    const on = () => setN((x) => x + 1);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return n;
}

// Every advertiser as a dot, grouped by how it got you: how many there are, at a glance. A search lights up the ones
// it finds; hovering one names it; a click opens where it came from. sample: at most that many dots, in proportion
// (the home tile's).
function Crowd({ list, q = '', onRecord, height = 200, sample, testId }: { list: Advertiser[]; q?: string; onRecord?: (r: number) => void; height?: number; sample?: number; testId?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const [tip, setTip] = useState<{ x: number; y: number; a: Advertiser } | null>(null);
  const scheme = useScheme();
  const dots = useMemo(() => {
    const order: Record<Route, number> = { list: 0, both: 1, activity: 2 };
    const all = list.map((a) => ({ a, r: routeOf(a) })).sort((x, y) => order[x.r] - order[y.r]);
    if (!sample || all.length <= sample) return all;
    const step = all.length / sample;
    return Array.from({ length: sample }, (_, i) => all[Math.floor(i * step)]);
  }, [list, sample]);
  useLayoutEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const n = dots.length;
  const pitch = n && w ? Math.max(5, Math.min(18, Math.sqrt((w * height) / n))) : 10;
  const cols = Math.max(1, Math.floor(w / pitch));
  const h = Math.ceil(n / cols) * pitch;
  const needle = q.trim();
  const [grown, setGrown] = useState(() => (reducedMotion() ? 1 : 0)); // the dots fill in, the first time
  useEffect(() => {
    if (grown >= 1 || !w) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = () => {
      const k = Math.min(1, (performance.now() - t0) / 900);
      setGrown(1 - (1 - k) ** 3);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [w]);
  useEffect(() => {
    const c = cv.current;
    if (!c || !w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    const color: Record<Route, string> = { list: cssVar(c, '--tk-list'), both: cssVar(c, '--tk-both'), activity: cssVar(c, '--tk-activity') };
    const gap = Math.max(1.5, pitch * 0.24), r = (pitch - gap) / 2;
    const upto = Math.round(n * grown);
    for (let i = 0; i < upto; i++) {
      const d = dots[i];
      const hit = !needle || nameHit(d.a.name, needle);
      g.globalAlpha = hit ? 1 : 0.13;
      g.fillStyle = color[d.r];
      g.beginPath();
      g.arc((i % cols) * pitch + pitch / 2, Math.floor(i / cols) * pitch + pitch / 2, hit && needle ? r * 1.15 : r, 0, Math.PI * 2);
      g.fill();
    }
  }, [w, h, dots, needle, grown, scheme]);
  const at = (e: { clientX: number; clientY: number }) => {
    const rc = cv.current!.getBoundingClientRect();
    const c = Math.floor((e.clientX - rc.left) / pitch), row = Math.floor((e.clientY - rc.top) / pitch), i = row * cols + c;
    return c >= 0 && c < cols && i >= 0 && i < n ? i : -1;
  };
  const interactive = !!onRecord;
  return (
    <div className="tk-crowd" ref={box} data-testid={testId}>
      <canvas ref={cv} style={{ width: w, height: h, cursor: interactive ? 'pointer' : 'default' }} role="img" aria-label={`${counted(list.length, 'advertiser')}, one dot each`}
        onMouseMove={interactive ? (e) => {
          const i = at(e);
          const rc = box.current!.getBoundingClientRect();
          setTip(i < 0 ? null : { x: e.clientX - rc.left, y: e.clientY - rc.top, a: dots[i].a });
        } : undefined}
        onMouseLeave={() => setTip(null)} onClick={interactive ? (e) => { const i = at(e); if (i >= 0) onRecord!(dots[i].a.rowid); } : undefined} />
      {tip && (
        <div className="tk-tip" style={{ left: Math.min(tip.x + 12, w - 240), top: tip.y + 14 }}>
          <b>{tip.a.name}</b><span>{howSaid(tip.a.services)}</span>{tip.a.emailed && <em>Has emailed you</em>}
        </div>
      )}
    </div>
  );
}

function RouteLegend({ list }: { list: Advertiser[] }) {
  const n = useMemo(() => {
    const c: Record<Route, number> = { list: 0, both: 0, activity: 0 };
    for (const a of list) c[routeOf(a)]++;
    return c;
  }, [list]);
  return (
    <div className="tk-legend" data-testid="tk-legend">
      {ROUTES.filter((r) => n[r.id]).map((r) => <span key={r.id}><i style={{ background: `var(--tk-${r.id})` }} />{r.label} <b>{count(n[r.id])}</b></span>)}
    </div>
  );
}

function TheyKnowTile({ d }: { d: TheyKnow }) {
  return (
    <div className="tile-split tk-tile">
      <div>
        <TileNum value={d.advertisers} unit={d.advertisers === 1 ? 'company has you' : 'companies have you'} id="home-tk-adv" />
        <div className="tile-sub"><Num value={d.decided_count} id="home-tk-decided" /> guesses about you{d.told_count ? <> · <Num value={d.told_count} id="home-tk-told" /> told on you</> : null}</div>
      </div>
      {d.advertiser_list.length > 0 && <Crowd list={d.advertiser_list} height={92} sample={260} />}
    </div>
  );
}

function Chips({ items, onRecord, limit = 40, testId }: { items: Decided['items']; onRecord: (r: number) => void; limit?: number; testId?: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  return (
    <div className="chips tk-chips" data-testid={testId}>
      {shown.map((it) => (
        <button key={it.rowid} className={`chip ${it.off ? 'off' : ''}`} onClick={() => onRecord(it.rowid)} title={it.off ? 'You turned this one off' : 'Open where this came from'}>
          <span className="truncate">{it.value}</span>{it.off && <em>off</em>}
        </button>
      ))}
      {items.length > shown.length && <button className="chip more" onClick={() => setAll(true)}>{count(items.length - shown.length)} more</button>}
    </div>
  );
}

// Every list a service keeps, in full (the profile card's "See all").
function DecidedGroups({ groups, of, onRecord }: { groups: Decided[]; of: string[]; onRecord: (r: number) => void }) {
  const same = (g: Decided) => (g.services ?? [g.service]).join() === of.join();
  return (
    <div className="tk-groups">
      {groups.map((g) => (
        <div key={`${g.service}-${g.what}`} className="tk-group" data-testid="tk-group">
          <div className="tk-group-head">{!same(g) && <ServiceIcons services={g.services ?? [g.service]} size={16} />}<b>{g.label}</b><span className="tk-n">{count(g.items.length)}</span></div>
          <Chips items={g.items} onRecord={onRecord} />
        </div>
      ))}
    </div>
  );
}

// The you each service sees: Facebook and Instagram as one (Meta keeps one profile), X, LinkedIn. Its guesses at
// who you are, large; a few of what it files you under and thinks you're into; the rest a click away.
export const familyOf = (g: Decided) => (/Facebook|Instagram/.test(g.services?.[0] ?? g.service) ? 'Meta' : g.services?.[0] ?? g.service);
function Few({ title, items, onRecord, n = 6 }: { title: string; items: Decided['items']; onRecord: (r: number) => void; n?: number }) {
  return (
    <div className="tk-few">
      <div className="tk-few-title">{title}</div>
      <div className="tk-chip-row">
        {items.slice(0, n).map((it) => <button key={it.rowid} className={`chip ${it.off ? 'off' : ''}`} onClick={() => onRecord(it.rowid)}><span className="truncate">{it.value}</span>{it.off && <em>off</em>}</button>)}
        {items.length > n && <span className="tk-plus">+{count(items.length - n)}</span>}
      </div>
    </div>
  );
}
function Facts({ facts, onRecord }: { facts: Decided[]; onRecord: (r: number) => void }) {
  return (
    <div className="tk-facts" data-testid="tk-facts">
      {facts.map((g) => (
        <button key={`${g.service}-${g.what}`} className="tk-fact" onClick={() => onRecord(g.items[0].rowid)} data-testid="tk-fact">
          <b className="truncate">{g.items[0].value}</b><span className="truncate">{g.label.replace(/^Your /, '')}</span>
        </button>
      ))}
    </div>
  );
}
export function ProfileCard({ groups, onRecord }: { groups: Decided[]; onRecord: (r: number) => void }) {
  const [all, setAll] = useState(false);
  const services = [...new Set(groups.flatMap((g) => g.services ?? [g.service]))];
  const name = andList(services);
  const facts = groups.filter((g) => g.group === 'guess' && g.items.length === 1);
  const filed = groups.filter((g) => g.group === 'guess' && g.items.length > 1).flatMap((g) => g.items);
  const into = groups.filter((g) => g.group === 'interest' && g.what !== 'see less').flatMap((g) => g.items);
  const less = groups.filter((g) => g.what === 'see less').flatMap((g) => g.items);
  const rest = groups.filter((g) => g.group === 'other');
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <section className="tk-card" data-testid="tk-card" data-services={services.join(',')}>
      <header><ServiceIcons services={services} size={22} /><b className="truncate">{name}</b></header>
      {facts.length > 0 && <Facts facts={facts} onRecord={onRecord} />}
      {filed.length > 0 && <Few title="Files you under" items={filed} onRecord={onRecord} />}
      {into.length > 0 && <Few title="Thinks you're into" items={into} onRecord={onRecord} />}
      {less.length > 0 && <Few title="You asked for less of" items={less} onRecord={onRecord} n={4} />}
      {rest.length > 0 && <div className="tk-rest">And {andList(rest.slice(0, 3).map((g) => `${count(g.items.length)} ${g.label.toLowerCase()}`))}{rest.length > 3 ? ', and more' : ''}</div>}
      <button className="tk-all" onClick={() => setAll(true)} data-testid="tk-see-all">See all {count(total)}<Glyph name="chevronRight" size={11} strokeWidth={2.4} /></button>
      {all && (
        <Sheet onClose={() => setAll(false)} testId="tk-sheet" width={720}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><ServiceIcons services={services} size={20} />What {name} keeps about you</h2>
          {facts.length > 0 && <Facts facts={facts} onRecord={onRecord} />}
          <DecidedGroups groups={groups.filter((g) => !facts.includes(g))} of={services} onRecord={onRecord} />
          <div className="sheet-actions"><Button kind="primary" onClick={() => setAll(false)}>Done</Button></div>
        </Sheet>
      )}
    </section>
  );
}

// Who told on you: a row for each company, a dot for each time it sent a service what you did there, colored by what
// it was (styles.css --ev-*), on one shared timeline.
type EvKind = 'looked' | 'cart' | 'bought' | 'other';
const EV: { id: EvKind; label: string }[] = [{ id: 'looked', label: 'Looked' }, { id: 'cart', label: 'Added to a cart' }, { id: 'bought', label: 'Bought' }, { id: 'other', label: 'Something else' }];
const EV_KIND: Record<string, EvKind> = { PAGE_VIEW: 'looked', VIEW_CONTENT: 'looked', SEARCH: 'looked', SITEVISIT: 'looked', EXPIRED_IMPRESSION: 'looked',
  ADD_TO_CART: 'cart', ADD_TO_WISHLIST: 'cart', INITIATE_CHECKOUT: 'cart', PURCHASE: 'bought', SUBSCRIBE: 'bought', START_TRIAL: 'bought' };
const evKind = (t: string | null) => EV_KIND[(t ?? '').toUpperCase()] ?? 'other';
const EV_SAID: Record<string, string> = { PAGE_VIEW: 'Viewed a page', VIEW_CONTENT: 'Looked at something', SEARCH: 'Searched', SITEVISIT: 'Visited the site',
  ADD_TO_CART: 'Added to a cart', ADD_TO_WISHLIST: 'Saved to a wishlist', INITIATE_CHECKOUT: 'Started checking out', PURCHASE: 'Bought something',
  ACTIVATE_APP: 'Opened the app', SESSION: 'Used the app', LEAD: 'Signed up', COMPLETE_REGISTRATION: 'Signed up', SUBSCRIBE: 'Subscribed', START_TRIAL: 'Started a trial' };
const evSaid = (t: string | null) => EV_SAID[(t ?? '').toUpperCase()] ?? (t ? t.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Something');
// Cut to one service's, from its card at the top ("1 told on you"), and back to all of them.
const Only = ({ of, onAll }: { of?: string; onAll: () => void }) => (of ? (
  <span className="tk-only" data-testid="tk-only"><span>Only {of}</span><Button size="small" onClick={onAll} testAction="tk-only-all">Show All</Button></span>
) : null);
function ToldLanes({ told: every, only, onAll, onRecord }: { told: Told[]; only?: string; onAll: () => void; onRecord: (r: number) => void }) {
  const [all, setAll] = useState(false);
  const told = only ? every.filter((t) => t.service === only) : every;
  const rows = all ? told : told.slice(0, 10);
  const times = told.flatMap((t) => t.timeline.map((e) => Date.parse(e.ts))).filter(Number.isFinite);
  const kinds: Record<EvKind, number> = { looked: 0, cart: 0, bought: 0, other: 0 };
  for (const t of told) for (const e of t.timeline) kinds[evKind(e.type)]++;
  const lo = Math.min(...times), hi = Math.max(...times), span = Math.max(hi - lo, 864e5 * 30);
  const pos = (ts: string) => ((Date.parse(ts) - lo) / span) * 100;
  const years: number[] = [];
  const told_to = [...new Set(told.map((t) => t.service))];
  if (times.length) for (let yy = new Date(lo).getFullYear() + 1; yy <= new Date(hi).getFullYear(); yy++) years.push(yy);
  return (
    <Panel title="Who told on you" testId="tk-told" right={<Only of={only} onAll={onAll} />}
      note={`Apps and websites that sent ${told_to.length === 1 ? told_to[0] : 'a service'} what you did there. Each dot is one time.`}>
      <div className="tk-legend">{EV.filter((k) => kinds[k.id]).map((k) => <span key={k.id}><i style={{ background: `var(--ev-${k.id})` }} />{k.label} <b>{count(kinds[k.id])}</b></span>)}</div>
      <div className="tk-lanes">
        {rows.map((t) => (
          <div key={`${t.name}-${t.rowid}`} className="tk-lane" data-testid="tk-lane">
            <button className="tk-lane-name" onClick={() => onRecord(t.rowid)}>{told_to.length > 1 && <ServiceIcons services={[t.service]} size={14} />}<span className="truncate">{t.name}</span></button>
            <div className="tk-track">
              {t.timeline.map((e, i) => (
                <i key={i} style={{ left: `${pos(e.ts)}%`, background: `var(--ev-${evKind(e.type)})` }}
                  title={`${evSaid(e.type)} · ${byClock(e.ts, { month: 'short', day: 'numeric', year: 'numeric' })}`} />
              ))}
            </div>
            <span className="tk-lane-n">{count(t.events)}</span>
          </div>
        ))}
        {years.length > 0 && (
          <div className="tk-lane tk-axis"><span /><div className="tk-track">{years.map((yy) => <span key={yy} style={{ left: `${pos(`${yy}-01-01T00:00:00`)}%` }}>{yy}</span>)}</div><span /></div>
        )}
      </div>
      {told.length > rows.length && <div className="tk-more"><Button onClick={() => setAll(true)} testAction="tk-told-all">Show All {count(told.length)}</Button></div>}
    </Panel>
  );
}

type AdFilter = 'all' | 'list' | 'activity' | 'emailed';
function AdvertiserList({ list: every, only, onAll, onRecord }: { list: Advertiser[]; only?: string; onAll: () => void; onRecord: (r: number) => void }) {
  const list = useMemo(() => (only ? every.filter((a) => a.services[only]) : every), [every, only]);
  const [q, setQ] = useState('');
  const [f, setF] = useState<AdFilter>('all');
  const [n, setN] = useState(120);
  const match = (a: Advertiser) => nameHit(a.name, q)
    && (f === 'all' || (f === 'emailed' ? a.emailed : f === 'list' ? routeOf(a) !== 'activity' : routeOf(a) !== 'list'));
  const hits = useMemo(() => list.filter(match), [list, q, f]);
  // Nothing in the part shown, though it's in another one.
  const elsewhere = !hits.length && q.trim() ? every.filter((a) => nameHit(a.name, q)).length : 0;
  return (
    <Panel title="Every company that has you" testId="tk-advertisers" right={<><Only of={only} onAll={onAll} /><span className="panel-count">{count(hits.length)} of {count(list.length)}</span></>}>
      <div className="explore-bar tk-bar">
        <div className="search-wrap"><Glyph name="search" size={13} /><input className="search-field" placeholder="Search companies" value={q} onChange={(e) => { setQ(e.target.value); setN(120); }} data-testid="tk-search" /></div>
        <Segmented value={f} onChange={(v) => { setF(v); setN(120); }} items={[{ id: 'all', label: 'All' }, { id: 'list', label: 'On a List', testId: 'tk-filter-list' },
          { id: 'activity', label: 'From Your Activity', testId: 'tk-filter-activity' }, { id: 'emailed', label: 'Have Emailed You', testId: 'tk-filter-emailed' }]} />
      </div>
      <div className="tk-adv-list">
        {hits.slice(0, n).map((a) => {
          const r = routeOf(a);
          return (
            <button key={`${a.name}-${a.rowid}`} className="tk-adv" onClick={() => onRecord(a.rowid)} title={howSaid(a.services)} data-testid="tk-advertiser">
              <Avatar name={a.name.replace(/^@/, '')} size={26} />
              <span className="truncate tk-adv-name">{a.name}</span>
              <span className="tk-route"><i style={{ background: `var(--tk-${r})` }} />{ROUTE_LABEL[r]}</span>
              {a.emailed && <span className="tk-tag" title="You have email from them">emailed you</span>}
              <ServiceIcons services={Object.keys(a.services)} />
            </button>
          );
        })}
        {!hits.length && (elsewhere
          ? <div className="tk-none">{count(elsewhere)} by that name, but not in this part. <Button size="small" onClick={() => { setF('all'); onAll(); }} testAction="tk-elsewhere">Show {elsewhere === 1 ? 'It' : 'Them'}</Button></div>
          : <div className="tk-none">{q.trim() ? 'No company by that name.' : 'None of them.'}</div>)}
      </div>
      {hits.length > n && <div className="tk-more"><Button onClick={() => setN((x) => x + 500)} testAction="tk-more">Show {count(Math.min(500, hits.length - n))} More</Button></div>}
    </Panel>
  );
}

function TheyKnowView({ ctx }: { ctx: Ctx }) {
  const { data, error, k } = useArtifact<TheyKnow>('they-know');
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<{ advertisers?: string; told?: string }>({});
  if (!data) return <Building k={k} what="they-know" error={error} />;
  const names = data.services.map((s) => s.service);
  const families = new Map<string, Decided[]>();
  for (const g of data.decided) families.set(familyOf(g), [...(families.get(familyOf(g)) ?? []), g]);
  const needle = q.trim();
  const found = needle ? data.advertiser_list.filter((a) => nameHit(a.name, needle)) : [];
  return (
    <div className="stagger" data-testid="explore-they-know">
      <section className="explore-hero tinted tk-hero" style={tone('graphite')}>
        <Eyebrow glyph="eye">What They Know</Eyebrow>
        <div className="hero-split">
          <div>
            <div className="hero-num"><b><Num value={data.advertisers} id="tk-adv" /></b> <span>{word(data.advertisers, 'company has', 'companies have')} you</span></div>
            <div className="hero-sub">From your {andList(names)} exports</div>
          </div>
          <div className="tk-hero-aside">
            <div><b><Num value={data.decided_count} id="tk-decided" /></b><span>guesses about you</span></div>
            {data.told_count > 0 && <div><b><Num value={data.told_count} id="tk-told" /></b><span>told on you</span></div>}
            {data.ads_count > 0 && <div><b><Num value={data.ads_count} id="tk-ads" /></b><span>ads shown</span></div>}
          </div>
        </div>
        {data.advertiser_list.length > 0 && (
          <>
            <Crowd list={data.advertiser_list} q={q} onRecord={ctx.onRecord} testId="tk-crowd" />
            <div className="tk-crowd-foot">
              <RouteLegend list={data.advertiser_list} />
              <div className="search-wrap tk-find"><Glyph name="search" size={13} /><input className="search-field" placeholder="Find a company" value={q} onChange={(e) => setQ(e.target.value)} data-testid="tk-find" /></div>
            </div>
            {needle ? (
              <div className="tk-found" data-testid="tk-found">
                {found.length ? <>{count(found.length)} {found.length === 1 ? 'has' : 'have'} you: {found.slice(0, 6).map((a) => <button key={`${a.name}-${a.rowid}`} className="chip" onClick={() => ctx.onRecord(a.rowid)}><span className="truncate">{a.name}</span></button>)}{found.length > 6 ? ` and ${count(found.length - 6)} more` : ''}</>
                  : <>Not one called that. Good news.</>}
              </div>
            ) : data.emailed > 0 && (
              <div className="tk-found">You've heard from <b>{count(data.emailed)}</b> of them by email. The other {count(data.advertisers - data.emailed)}, maybe never.</div>
            )}
          </>
        )}
      </section>
      {data.services.length > 0 && (
        <>
          <h3 className="section-title">What each one keeps</h3>
          <Dossiers services={data.services} onOnly={(part, s) => setOnly((o) => ({ ...o, [part]: names.length > 1 ? s : undefined }))} />
        </>
      )}
      {families.size > 0 && (
        <>
          <h3 className="section-title">The you they see</h3>
          <div className="tk-cards" data-testid="tk-guesses">{[...families].map(([f, gs]) => <ProfileCard key={f} groups={gs} onRecord={ctx.onRecord} />)}</div>
        </>
      )}
      {data.told.length > 0 && <ToldLanes told={data.told} only={only.told} onAll={() => setOnly((o) => ({ ...o, told: undefined }))} onRecord={ctx.onRecord} />}
      {data.ads.top.length > 0 && (
        <Panel title="The ads you saw" testId="tk-ads" note={`${Object.entries(data.ads.by_service).map(([s, n]) => `${count(n)} on ${s}`).join(', ')}. The more of a company's ads, the bigger its square.`}>
          <AdWall brands={data.ads.brands ?? data.ads.top} months={data.ads.months} onRecord={ctx.onRecord} />
        </Panel>
      )}
      {data.advertiser_list.length > 0 && <AdvertiserList list={data.advertiser_list} only={only.advertisers} onAll={() => setOnly((o) => ({ ...o, advertisers: undefined }))} onRecord={ctx.onRecord} />}
      <p className="explore-foot"><Glyph name="info" size={11} /> These are guesses, so some are wrong. Change most in each service's ad settings.</p>
    </div>
  );
}
