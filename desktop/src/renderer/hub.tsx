// The hub: every service the app can collect from, by kind, searchable, with what your data says about each.
// Recognizing a service in a list is easier than remembering it.

import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { count, list } from '../shared/format.ts';
import { CATEGORIES, type HubRow, hubRows, namedExactly, searchRows, sortRows, strongFind } from '../shared/hub.ts';
import type { DirectoryEntry, Snapshot } from '../shared/types.ts';
import { api } from './api.ts';
import { Glyph, SourceIcon } from './icons.tsx';
import { inQueue } from '../shared/lists.ts';
import { evidenceLine } from './parts.tsx';
import { addToQueue } from './queue.ts';
import { Button, Group, GroupRow, Spinner, StatusGlyph, useReadOnly } from './ui.tsx';

let cached: DirectoryEntry[] | null = null;
function useDirectory(): DirectoryEntry[] | null {
  const [d, setD] = useState(cached);
  useEffect(() => {
    if (!cached) void api.directory().then((x) => setD((cached = x)));
  }, []);
  return d;
}

const SHOWN = 6;

// In Sources' Add More: a search bar over every source there is, and, until something's searched for, what to
// add: what you clearly use (all at once), Add More's own suggestions (`before`, `after`), and what turned up in your
// data, the first few. One that isn't listed is added from the search, or the line at the end (nowhere else on the page).
// onAddOther gets what was searched for, to start the name with.
let searched = ''; // Add More's search, there when you come back to it
export function Hub({ snap, onOpen, onAddOther, before, after, caughtUp }: {
  snap: Snapshot; onOpen: (sourceId: string) => void; onAddOther: (query?: string) => void;
  before?: ReactNode; after?: ReactNode; // Add More's own suggestions, around what turned up in your data (not while searching)
  caughtUp?: boolean; // Add More has none of its own left to suggest
}) {
  const dir = useDirectory();
  const [q, setQNow] = useState(searched);
  const setQ = (x: string) => setQNow((searched = x));
  const [allFound, setAllFound] = useState(false);
  const [adding, setAdding] = useState<Set<string>>(new Set());
  const locked = useReadOnly(); // read-only mode: nothing is added
  const rows = useMemo(() => (dir ? hubRows(dir, snap.sources, snap.services, snap.discovery) : []), [dir, snap.sources, snap.services, snap.discovery]);
  const suggested = rows.filter((r) => r.found && r.state === 'available' && strongFind(r.found));

  // Added from the directory, into your queue, and you stay here (queue.ts flies its icon there).
  const add = (slugs: string[], from?: Element | null) => {
    setAdding((a) => new Set([...a, ...slugs]));
    void Promise.all(slugs.map((slug) => api.action('*', 'add-service', { slug }))).then(async (rs) => {
      const ids = rs.map((r) => r.id).filter((x): x is string => !!x);
      await addToQueue(ids, from, true);
      setAdding((a) => new Set([...a].filter((x) => !slugs.includes(x))));
    });
  };
  const iconOf = (e?: { currentTarget: Element }) => e?.currentTarget.closest('.grow, .hub-suggest')?.querySelector('.grow-icon, .hub-suggest-logos');
  // One the app has already, not in your queue or your library: Add puts it there (one skipped is included again).
  const queued = (id?: string) => {
    const v = id ? snap.sources.find((x) => x.id === id) : undefined;
    return !!v && v.section !== 'done' && inQueue(v);
  };
  const addable = (id?: string) => {
    const v = id ? snap.sources.find((x) => x.id === id) : undefined;
    return !!v && v.group !== 'setup' && !inQueue(v) && (v.section === 'todo' || (v.section === 'unavailable' && v.actions.some((a) => a.id === 'unskip')));
  };
  const row = (r: HubRow, withKind = false) => {
    const kind = withKind ? CATEGORIES.find((c) => c.id === r.category)?.label : undefined;
    const sub = [r.domain, kind, r.found ? evidenceLine(r.found) : '', r.state !== 'available' ? r.status : ''].filter(Boolean).join(' · ');
    return (
      <GroupRow key={r.key} testId={`hub-${r.key}`} icon={r.sourceId ? <SourceIcon id={r.sourceId} group={r.group ?? 'web'} size={24} /> : <SourceIcon id={r.key} group="web" size={24} />}
        title={<>{r.name}{r.state === 'built-in' && <span className="tag">Built in</span>}{r.state === 'added' && <span className="tag">Added</span>}
          {r.state === 'available' && r.exportKnown && <span className="tag">Export steps</span>}{r.found && r.state === 'available' && <span className="tag new">In your data</span>}</>}
        subtitle={sub || undefined}
        onClick={r.sourceId ? () => onOpen(r.sourceId!) : undefined}
        trailing={r.state === 'available'
          ? (adding.has(r.slug!) ? <Spinner size={14} /> : <span onClick={(e) => e.stopPropagation()}><Button size="small" onClick={(e) => add([r.slug!], iconOf(e))} testAction="hub-add" disabled={!!locked} title={locked ?? undefined}><Glyph name="plus" size={11} strokeWidth={2.4} />Add</Button></span>)
          : addable(r.sourceId) ? <span onClick={(e) => e.stopPropagation()}><Button size="small" onClick={(e) => void addToQueue([r.sourceId!], iconOf(e))} testAction="hub-add" disabled={!!locked} title={locked ?? undefined}><Glyph name="plus" size={11} strokeWidth={2.4} />Add</Button></span>
          : queued(r.sourceId) ? <span className="where" data-testid="in-queue">In your queue</span>
          : r.section ? <StatusGlyph section={r.section} needsYou={r.needsYou} /> : undefined} />
    );
  };

  if (!dir) return <div className="overview"><div className="note"><Spinner size={12} /><span>Loading the services…</span></div></div>;
  const results = q.trim() ? searchRows(rows, q).slice(0, 120) : null;
  const notListed = q.trim() && results && !namedExactly(results, q)
    ? <div className="kv"><Button kind="plain" onClick={() => onAddOther(q.trim())} testAction="hub-add-named">Not listed? Add “{q.trim()}” by Name…</Button><span /></div> : null;
  const found = sortRows(rows.filter((r) => r.found && r.state === 'available'));
  const showAll = allFound || found.length <= SHOWN + 1;
  return (
    <div className="hub hub-embedded" data-testid="hub">
      <div className="search hub-search-big"><Glyph name="search" size={16} />
        <input type="search" placeholder={dir ? `Search ${count(rows.length)} sources and services` : 'Search every source'} value={q} onChange={(e) => setQ(e.target.value)}
          data-testid="hub-search" aria-label="Search every source" /></div>
      {results ? (
        <Group title={results.length ? `${results.length === 120 ? 'First 120' : count(results.length)} matching “${q.trim()}”` : `Nothing matches “${q.trim()}”`} testId="hub-results">
          {results.map((r) => row(r, true))}
          {notListed}
        </Group>
      ) : (
        <>
          {suggested.length > 0 && (
            <div className="group-box hub-suggest" data-testid="hub-suggested">
              <div className="hub-suggest-logos" aria-hidden>{suggested.slice(0, 5).map((r) => <SourceIcon key={r.key} id={r.sourceId ?? r.key} group={r.group ?? 'web'} size={30} />)}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="title">{suggested.length === 1 ? suggested[0].name : `${count(suggested.length)} you clearly use`}</div>
                <div className="status">{suggested.length > 1 ? `${list(suggested.map((r) => r.name))}: you use these a lot.` : 'You use it a lot.'}</div>
              </div>
              <Button kind="primary" onClick={(e) => add(suggested.map((r) => r.slug!), iconOf(e))} testAction="hub-add-suggested" disabled={!!locked} title={locked ?? undefined}>
                {suggested.length === 1 ? 'Add It' : `Add All ${suggested.length}`}</Button>
            </div>
          )}
          {before}
          {caughtUp && !found.length && <div className="more-caught-up" data-testid="more-caught-up">Everything suggested is in your queue or your library. Search above for any other source.</div>}
          {found.length > 0 && (
            <section className="group" data-group="Found in your data">
              <h3 className="group-title">Found in your data <span className="group-n">{found.length}</span></h3>
              <div className="group-box">
                {(showAll ? found : found.slice(0, SHOWN)).map((r) => row(r))}
                {!showAll && <div className="kv"><Button kind="plain" onClick={() => setAllFound(true)} testAction="hub-show-all">Show All {count(found.length)}</Button><span /></div>}
              </div>
            </section>
          )}
          {after}
        </>
      )}
      <div className="group-footer">Can't find one?{' '}<Button kind="plain" onClick={() => onAddOther(q.trim())} testAction="hub-add-other">Add It by Name…</Button></div>
    </div>
  );
}
