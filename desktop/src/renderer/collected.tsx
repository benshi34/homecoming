// Sources' Collected tab: your library as a collection. How far along it is (50, 100, 200 sources), how much there is
// and since when, a card for each of your sources showing one of its records (source_cards.tsx), and, last, what you've
// earned along the way (shared/collection.ts: every achievement is about your own library). A card's name opens the
// source's page. One you've earned opens its card again (achievements.tsx); a one-off not yet earned goes to what would
// earn it.

import { useEffect, useMemo, useState } from 'react';
import { type Award, oneOffAward, trackAward } from '../shared/achievements.ts';
import { achievements, collectionKey, type CollectionStats, METALS as METAL, type Next, type OneOff, SOURCE_STOPS, STEPS, TIERS, towardStop, type Track } from '../shared/collection.ts';
import { count, starts } from '../shared/format.ts';
import { listFor } from '../shared/lists.ts';
import type { Snapshot } from '../shared/types.ts';
import { AwardSheet, Medal } from './achievements.tsx';
import { api } from './api.ts';
import { SourceIcon } from './icons.tsx';
import { SourceCards } from './source_cards.tsx';
import { Button, Group, GroupRow, Spinner } from './ui.tsx';

// Kept between visits, so the tab shows at once; refreshed when the library changes.
let kept: CollectionStats | null = null;

// key: the library it's of; null, not to ask yet (Home, while something's being read).
export function useCollection(key: string | null): CollectionStats | null {
  const [stats, setStats] = useState<CollectionStats | null>(kept);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    const take = (d: unknown) => {
      if (!live || !d) return;
      kept = d as CollectionStats;
      setStats(kept);
    };
    // What's kept comes at once; when the library has changed since, the new one follows.
    const t = setTimeout(() => void api.action('*', 'collection').then((r) => {
      if (!r.ok) return;
      take(r.data);
      if ((r.data as CollectionStats).stale) void api.action('*', 'collection', { fresh: true }).then((f) => f.ok && take(f.data));
    }), kept ? 600 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key]);
  return stats;
}

export function CollectedPage({ snap, onOpen, onTab }: { snap: Snapshot; onOpen: (id: string) => void; onTab: (tab: 'progress' | 'more') => void }) {
  const all = snap.sources;
  const [cards, byHand] = useMemo(() => listFor('done', all), [all]);
  const have = cards.rows.filter((v) => v.records > 0);
  const handDone = [...byHand.rows, ...cards.rows.filter((v) => v.records <= 0)];
  const stats = useCollection(collectionKey(all));
  const start = starts(stats?.first, new Date(), 'Going back to');
  const goNext = (n: Next) => ('source' in n ? onOpen(n.source) : onTab(n.tab));
  const [award, setAward] = useState<Award | null>(null); // the one whose card is open
  const won = useMemo(() => achievements(all, stats, snap.summary.records), [all, stats, snap.summary.records]);

  if (!have.length && !handDone.length) {
    return (
      <div className="overview collected">
        <Stops n={0} />
        <div className="empty appear" data-testid="list-empty"><h2>Nothing collected yet</h2>Sources land here as they're read: a card for each, and what you've earned along the way.
          <div style={{ marginTop: 12 }}><Button size="small" onClick={() => onTab('more')} testAction="list-empty-next">Add More</Button></div></div>
      </div>
    );
  }
  return (
    <div className="overview collected" data-testid="collected">
      <Stops n={have.length} />
      <div className="col-hero" data-testid="collected-hero">
        <Stat label="Records" value={count(snap.summary.records)} />
        <Stat label={start.label} value={start.value || '…'} />
        <Stat label="Achievements" value={`${won.earned} of ${won.of}`} />
      </div>

      {have.length > 0 && <SourceCards items={have} stats={stats?.sources} onOpen={onOpen} />}

      {handDone.length > 0 && (
        <Group title="Done by You" testId="done-by-you">
          {handDone.map((v) => <GroupRow key={v.id} testId={`row-${v.id}`} icon={<SourceIcon id={v.id} group={v.group} size={24} />} title={v.name} subtitle={v.status} onClick={() => onOpen(v.id)} />)}
        </Group>
      )}

      <section className="group" data-testid="achievements">
        <h3 className="group-title">Achievements{!stats && <span className="col-loading"><Spinner size={10} /> Counting…</span>}</h3>
        <div className="badges" data-testid="badges">
          {won.tracks.map((t, i) => <TrackBadge key={t.id} t={t} i={i} onAward={setAward} />)}
        </div>
        <h3 className="group-title sub">One-Offs</h3>
        <div className="badges" data-testid="one-offs">
          {won.oneOffs.map((o, i) => <OneOffBadge key={o.id} o={o} i={won.tracks.length + i} onNext={goNext} onAward={setAward} />)}
        </div>
      </section>
      {award && <AwardSheet a={award} onClose={() => setAward(null)} />}
    </div>
  );
}

// A track: the tier it's at, the six pips of the climb, where you are, and the way to the next tier. Not a button until
// it's earned: any source would bring more, so there's no one place it could take you.
function TrackBadge({ t, i, onAward }: { t: Track; i: number; onAward: (a: Award) => void }) {
  const metal = t.tier >= 0 ? METAL[t.tier] : null;
  const Tag = metal ? 'button' : 'div';
  return (
    <Tag className={`badge ${metal ? 'earned goes' : 'locked'}`} onClick={metal ? () => onAward(trackAward(t)) : undefined} data-testid={`badge-${t.id}`} data-tier={metal ? TIERS[t.tier] : 'none'} data-earned={!!metal}>
      <Medal metal={metal} glyph={t.glyph} i={i} />
      <b>{t.title}</b>
      <span className={`tier-name ${metal ?? 'none'}`}>{metal ? TIERS[t.tier] : 'Not yet'}</span>
      <span className="tier-pips" aria-label={`${t.tier + 1} of ${TIERS.length} tiers`}>{TIERS.map((n, k) => <i key={n} className={k <= t.tier ? `on ${METAL[k]}` : ''} />)}</span>
      <span className="badge-detail">{t.detail}</span>
      {t.goal && <>
        <span className="badge-bar"><i className={METAL[t.tier + 1]} style={{ width: `${Math.max(4, Math.round((t.progress ?? 0) * 100))}%` }} /></span>
        <span className="badge-goal">{t.goal}</span>
      </>}
    </Tag>
  );
}

function OneOffBadge({ o, i, onNext, onAward }: { o: OneOff; i: number; onNext: (n: Next) => void; onAward: (a: Award) => void }) {
  const { next } = o;
  const go = o.earned ? () => onAward(oneOffAward(o)) : next && (() => onNext(next));
  const Tag = go ? 'button' : 'div';
  return (
    <Tag className={`badge ${o.earned ? 'earned' : 'locked'} ${go ? 'goes' : ''}`} data-testid={`badge-${o.id}`} data-earned={o.earned} onClick={go}>
      <Medal metal={o.earned ? 'ribbon' : null} glyph={o.glyph} i={i} />
      <b>{o.title}</b>
      <span className="badge-detail">{o.detail}</span>
    </Tag>
  );
}

// How many sources are home, and the way to a full library: a stop at 50, 100 and 200, each with its medal.
function Stops({ n }: { n: number }) {
  const { share, next, left, reached } = towardStop(n);
  const [fill, setFill] = useState(0);
  useEffect(() => {
    const t = requestAnimationFrame(() => setFill(share));
    return () => cancelAnimationFrame(t);
  }, [share]);
  return (
    <section className="stops" data-testid="source-stops" aria-label={`${n} sources${next ? `, ${left} to go until ${next}` : ''}`}>
      <div className="stops-n"><b data-testid="source-count">{count(n)}</b><span>{n === 1 ? 'source' : 'sources'} home</span></div>
      <div className="stops-bar" role="progressbar" aria-valuemin={0} aria-valuemax={SOURCE_STOPS.at(-1)} aria-valuenow={n}>
        <i style={{ width: `${(n ? Math.max(0.018, fill) : 0) * 100}%` }} />
        {SOURCE_STOPS.map((s, k) => (
          <span key={s} className={`stop ${k < reached ? 'in' : k === reached ? 'next' : ''}`} style={{ left: `${((k + 1) / SOURCE_STOPS.length) * 100}%` }} data-testid={`stop-${s}`} data-in={k < reached ? 'yes' : 'no'}>
            <Medal metal={k < reached ? METAL[STEPS.sources.indexOf(s)] : null} glyph="layers" i={k} size={38} /><em>{s}</em>
          </span>
        ))}
      </div>
      <p>{next ? <><b>{left}</b> to go until {next}</> : 'You’ve passed every stop.'}</p>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="col-stat"><span>{label}</span><b>{value}</b></div>;
}
