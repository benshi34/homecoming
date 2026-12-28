// What Home found in Explore today (which, and where: shared/finds.ts): a few cards, one big, each drawn as its page's tile
// is in Explore, as that's where a click takes it. Each opens its page at what it shows.

import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { count } from '../shared/format.ts';
import { agoText, dayNumber } from '../shared/home.ts';
import { dailyOrder, FIND_TILE, type FindId, type Finds, findsOf, placeFinds } from '../shared/finds.ts';
import type { CoreMemories, FirstItem, Firsts, Journeys, Listening, Movement, OnThisDay, People, Places, World, YearStory } from '../shared/explore.ts';
import { andList, ArcMap, ART, Avatar, counted, Eyebrow, iso, Mosaic, short, tone, tripTitle, useArtifact, useThumbs, type Visit, YearPhotos, yearShots } from './explore.tsx';
import { FEELING_NAME, Orb, type Shown, shownMoments, Stars, useCoreFeelings } from './explore_core.tsx';
import { Medal } from './explore_more.tsx';
import { ActivityRing, EARTH_KM } from './explore_rhythms.tsx';
import { Glyph } from './icons.tsx';

// Kept while the app is open, so what's shown stays put when you come back to Home.
let placed: { day: number; ids: FindId[] } = { day: 0, ids: [] };

const PATIENCE = 6000; // ms a place is held for the day's own pick, before one that's ready takes it

const got = <T,>(a: { data: T | null; loading: boolean }): T | null | undefined => a.data ?? (a.loading ? undefined : null);

// The day's finds, as their pages' artifacts come. quiet: this Mac's first read is under way, so most of them may well
// come to nothing: no room is kept for them.
export function useFinds(quiet: boolean): { finds: Finds; ids: FindId[] } {
  const now = new Date(), day = dayNumber(now), today = iso(now);
  const onThisDay = got(useArtifact<OnThisDay>('on-this-day', [today.slice(5)]));
  const people = got(useArtifact<People>('people'));
  const places = got(useArtifact<Places>('places'));
  const memories = got(useArtifact<CoreMemories>('core'));
  const year = got(useArtifact<YearStory>('year'));
  const journeys = got(useArtifact<Journeys>('journeys'));
  const listening = got(useArtifact<Listening>('listening'));
  const movement = got(useArtifact<Movement>('movement'));
  const firsts = got(useArtifact<Firsts>('firsts'));
  const { f } = useCoreFeelings();
  const core = useMemo(() => memories && { moments: shownMoments(memories.moments, f).map((m) => ({ ...m, feeling: m.shown })) }, [memories, f]);
  const finds = useMemo(() => findsOf({ onThisDay, people, places, core, year, journeys, listening, movement, firsts }, day, today),
    [onThisDay, people, places, core, year, journeys, listening, movement, firsts, day]);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), PATIENCE);
    return () => clearTimeout(t);
  }, []);
  const ids = placeFinds(placed.day === day ? placed.ids : [], dailyOrder(day), finds, quiet ? 'none' : waited ? 'spare' : 'hold');
  placed = { day, ids };
  return { finds, ids };
}

const monthOf = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const first = (name: string) => name.split(' ')[0];

// A card: the page it's from, its picture, and what it is. look: as its tile's.
interface Card { look?: 'photo' | 'night'; picture: ReactNode; title: string; sub: string; visit: Omit<Visit, 'tile'> }
function cardOf(id: FindId, finds: Finds, big: boolean, world: World | null): Card | null | undefined {
  switch (id) {
    case 'on-this-day': {
      const y = finds[id];
      if (!y) return null;
      const top = y.messages.threads[0], photos = y.photos.sample;
      return {
        look: photos.length ? 'photo' : undefined,
        picture: photos.length ? <Photos ids={photos} big={big} /> : <Faces who={y.messages.threads.map((t) => ({ name: t.name, who: t.key ?? (t.group ? null : t.name) }))} big={big} />,
        title: agoText(y), sub: [y.photos.count ? counted(y.photos.count, 'photo') : !top ? counted(y.messages.count, 'message') : '', top ? `with ${short(top.name)}` : ''].filter(Boolean).join(' · '),
        visit: { view: { id }, kept: { year: String(y.year) } },
      };
    }
    case 'trip': {
      const t = finds[id];
      return t && { look: 'photo', picture: <Photos ids={t.sample} big={big} />, title: big ? tripTitle(t) : andList(t.places.slice(0, 2)) || tripTitle(t), sub: `${monthOf(t.start)} · ${counted(t.days, 'day')}`, visit: { view: { id, trip: t } } };
    }
    case 'year': {
      const y = finds[id];
      if (!y) return null;
      const shots = yearShots(y);
      return {
        look: 'photo', picture: shots.length ? <YearPhotos ids={shots} /> : null, title: y.so_far ? `${y.year} so far` : y.year,
        sub: [y.trip_count && counted(y.trip_count, 'trip'), y.photos.count && counted(y.photos.count, 'photo'), y.people.count && counted(y.people.count, 'person', 'people')].filter(Boolean).slice(0, big ? 3 : 2).join(' · '),
        visit: {},
      };
    }
    case 'core': {
      const m = finds[id] as Shown | null | undefined;
      return m && { look: 'night', picture: <Memory m={m} big={big} />, title: m.title, sub: `${FEELING_NAME[m.shown]} · ${monthOf(m.start)}`, visit: { kept: { memory: m.id } } };
    }
    case 'people': {
      const p = finds[id];
      return p && { picture: <Faces who={p.who.map((x) => ({ name: x.name, who: x.key }))} big={big} />, title: p.year, sub: `Mostly ${andList(p.who.slice(0, 3).map((x) => first(x.name)))}`, visit: { kept: { 'orbit-year': p.year } } };
    }
    case 'listening': {
      const a = finds[id];
      return a && { picture: <span className="find-record yw-vinyl"><i /></span>, title: a.name, sub: `${counted(a.plays, 'play')} in ${a.year}`, visit: { kept: { year: a.year } } };
    }
    case 'movement': {
      const s = finds[id];
      return s && { picture: <span className="find-ring"><ActivityRing frac={s.day.steps / s.goal} size={big ? 190 : 86} /></span>, title: `${count(s.day.steps)} steps`,
        sub: `Biggest day of ${s.year}${big && s.place ? ` · ${s.place}` : ''}`, visit: { kept: { year: s.year } } };
    }
    case 'journeys': {
      const j = finds[id];
      const around = j ? j.km / EARTH_KM : 0;
      return j && { look: 'night', picture: <ArcMap legs={j.legs} world={world} mini />, title: `${count(Math.round(j.km))} km`,
        sub: around >= 0.5 ? `${j.year} · ${around.toFixed(1)}× around the Earth` : `${j.year}${j.flights ? ` · ${counted(j.flights, 'flight')}` : ''}`, visit: { kept: { year: j.year } } };
    }
    case 'firsts': {
      const i = finds[id];
      return i && { picture: <span className="find-medal"><Medal c={{ i, also: [] }} size={big ? 150 : 78} /></span>, title: firstTitle(i), sub: monthOf(i.ts), visit: { kept: { first: i } } };
    }
  }
}
const THE = /^(United |Netherlands|Philippines|Bahamas|Maldives|Czech Republic|Dominican Republic)/; // "in the Netherlands"
const firstTitle = (i: FirstItem) => (i.kind === 'person' ? `First message with ${short(i.what)}` : `First time in ${THE.test(i.what) ? 'the ' : ''}${i.what}`);

function Photos({ ids, big }: { ids: number[]; big: boolean }) {
  return <Mosaic ids={big ? ids : ids.slice(0, 1)} />;
}

function Faces({ who, big }: { who: { name: string; who: string | null }[]; big: boolean }) {
  return <span className="find-faces">{who.slice(0, 5).map((w, i) => <span key={i} style={{ zIndex: 5 - i }}><Avatar name={w.name} who={w.who} size={(i === 0 ? 1.3 : 1) * (big ? 74 : 40)} /></span>)}</span>;
}

function Memory({ m, big }: { m: Shown; big: boolean }) {
  const th = useThumbs(m.cover === null ? [] : [m.cover], 480);
  return <><Stars /><span className="find-orb core-float"><Orb m={m} feeling={m.shown} d={big ? 178 : 92} src={m.cover === null ? undefined : th.get(m.cover)} /></span></>;
}

// Its room, before the library's been read.
export const FindRoom = () => (
  <div className="finds" aria-hidden data-testid="home-opening">{Array.from({ length: 6 }, (_, i) => <div key={i} className={`find waiting ${i ? '' : 'big'}`} />)}</div>
);

export function FindGrid({ finds, ids, enter, onVisit, onAll }: { finds: Finds; ids: FindId[]; enter: boolean; onVisit: (v: Visit, from: HTMLElement) => void; onAll: () => void }) {
  const world = useArtifact<World>('world').data;
  const shown = useRef(new Set(enter ? [] : ids.filter((id) => finds[id]))); // these were here when Home opened: only the ones that come later fade in
  return (
    <section data-testid="home-finds">
      <div className="home-head"><h3>From Explore</h3>
        <button className="home-more" onClick={onAll} data-action="home-explore">See All<Glyph name="chevronRight" size={11} strokeWidth={2.4} /></button></div>
      <div className={`finds n${ids.length}`}>
        {ids.map((id, i) => {
          const big = i === 0, tile = FIND_TILE[id], art = ART[tile];
          const c = cardOf(id, finds, big, world);
          if (!c) return <div key={`waiting-${i}`} className={`find waiting ${big ? 'big' : ''}`} aria-hidden data-testid="find-waiting" />;
          return (
            <button key={id} className={`explore-tile find find-${id} ${big ? 'big' : ''} ${c.look ? `photo ${c.look}` : ''} ${shown.current.has(id) ? '' : 'new'}`} style={tone(art.tone)}
              data-testid={`find-${id}`} data-year={c.visit.kept?.year as string | undefined} onClick={(e) => onVisit({ tile, ...c.visit }, e.currentTarget)}>
              <span className="find-picture" aria-hidden>{c.picture}</span>
              <Eyebrow glyph={art.glyph}>{art.title}</Eyebrow>
              <span className="find-front">
                <span className="find-title">{c.title}</span>
                {c.sub && <span className="find-sub">{c.sub}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
