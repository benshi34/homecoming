// Sources' Collected tab: your library as a collection. How much there is and since when, a card for each of your
// sources showing one of its records (source_cards.tsx), and, last, what you've earned along the way
// (shared/collection.ts: every achievement is about your own library). A card's name opens the source's page. A medal
// says how you're doing and goes nowhere; a one-off not yet earned goes to what would earn it.

import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { achievements, type CollectionStats, type Next, type OneOff, TIERS, type Track } from '../shared/collection.ts';
import { count } from '../shared/format.ts';
import { listFor } from '../shared/lists.ts';
import type { Snapshot, SourceView } from '../shared/types.ts';
import { api } from './api.ts';
import { Glyph, SourceIcon } from './icons.tsx';
import { SourceCards } from './source_cards.tsx';
import { Button, Group, GroupRow, Spinner } from './ui.tsx';

// Kept between visits, so the tab shows at once; refreshed when the library changes.
let kept: CollectionStats | null = null;

function useCollection(key: string): CollectionStats | null {
  const [stats, setStats] = useState<CollectionStats | null>(kept);
  useEffect(() => {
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
  const stats = useCollection(`${have.map((v) => `${v.id}:${v.records}`).join(',')}`);
  const goNext = (n: Next) => ('source' in n ? onOpen(n.source) : onTab(n.tab));
  const won = useMemo(() => achievements(all, stats, snap.summary.records), [all, stats, snap.summary.records]);

  if (!have.length && !handDone.length) {
    return (
      <div className="overview">
        <div className="empty appear" data-testid="list-empty"><h2>Nothing collected yet</h2>Sources land here as they're read: a card for each, and what you've earned along the way.
          <div style={{ marginTop: 12 }}><Button size="small" onClick={() => onTab('more')} testAction="list-empty-next">Add More</Button></div></div>
      </div>
    );
  }
  return (
    <div className="overview collected" data-testid="collected">
      <div className="col-hero" data-testid="collected-hero">
        <Stat label="Sources" value={count(have.length)} />
        <Stat label="Records" value={count(snap.summary.records)} />
        <Stat label="Going back to" value={stats?.first?.slice(0, 4) ?? '…'} />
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
          {won.tracks.map((t, i) => <TrackBadge key={t.id} t={t} i={i} />)}
        </div>
        <h3 className="group-title sub">One-Offs</h3>
        <div className="badges" data-testid="one-offs">
          {won.oneOffs.map((o, i) => <OneOffBadge key={o.id} o={o} i={won.tracks.length + i} onNext={goNext} />)}
        </div>
      </section>
    </div>
  );
}

// A tier's medal: its metal, the glyph of what it's for, a shine now and then; sparkles on the diamonds.
const METAL = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'diamondplus'];
function Medal({ metal, glyph, i }: { metal: string | null; glyph: string; i: number }) {
  return (
    <span className={`medal ${metal ?? 'none'}`} style={{ '--i': i } as CSSProperties} aria-hidden>
      <span className="medal-face"><Glyph name={metal ? glyph : 'lock'} size={22} strokeWidth={2.2} /></span>
      {metal && <span className="medal-shine" />}
      {(metal === 'diamond' || metal === 'diamondplus') && <i className="spark s1" />}
      {metal === 'diamondplus' && <><i className="spark s2" /><i className="spark s3" /></>}
    </span>
  );
}

// A track: the tier it's at, the six pips of the climb, where you are, and the way to the next tier. Not a button: any
// source would bring more, so there's no one place it could take you.
function TrackBadge({ t, i }: { t: Track; i: number }) {
  const metal = t.tier >= 0 ? METAL[t.tier] : null;
  return (
    <div className={`badge ${metal ? 'earned' : 'locked'}`} data-testid={`badge-${t.id}`} data-tier={metal ? TIERS[t.tier] : 'none'} data-earned={!!metal}>
      <Medal metal={metal} glyph={t.glyph} i={i} />
      <b>{t.title}</b>
      <span className={`tier-name ${metal ?? 'none'}`}>{metal ? TIERS[t.tier] : 'Not yet'}</span>
      <span className="tier-pips" aria-label={`${t.tier + 1} of ${TIERS.length} tiers`}>{TIERS.map((n, k) => <i key={n} className={k <= t.tier ? `on ${METAL[k]}` : ''} />)}</span>
      <span className="badge-detail">{t.detail}</span>
      {t.goal && <>
        <span className="badge-bar"><i className={METAL[t.tier + 1]} style={{ width: `${Math.max(4, Math.round((t.progress ?? 0) * 100))}%` }} /></span>
        <span className="badge-goal">{t.goal}</span>
      </>}
    </div>
  );
}

function OneOffBadge({ o, i, onNext }: { o: OneOff; i: number; onNext: (n: Next) => void }) {
  const next = o.earned ? undefined : o.next;
  const Tag = next ? 'button' : 'div';
  return (
    <Tag className={`badge ${o.earned ? 'earned' : 'locked'} ${next ? 'goes' : ''}`} data-testid={`badge-${o.id}`} data-earned={o.earned} onClick={next && (() => onNext(next))}>
      <Medal metal={o.earned ? 'ribbon' : null} glyph={o.glyph} i={i} />
      <b>{o.title}</b>
      <span className="badge-detail">{o.detail}</span>
    </Tag>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="col-stat"><span>{label}</span><b>{value}</b></div>;
}
