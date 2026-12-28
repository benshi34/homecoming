// Home's choices (shared/home.ts): the greeting, the day's question, the moment shown, the yous on Query a Past You's
// card, the sources to add next, and the things to try. Invented data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setServices } from '../../src/shared/catalog.ts';
import { agoText, ASK_IDEAS, askIdea, fillPlaces, firstRead, greeting, momentOf, pastYous, someOf, suggestions, thingsToTry } from '../../src/shared/home.ts';
import type { OnThisDay, OnThisDayYear } from '../../src/shared/explore.ts';
import { BIG_SERVICES } from '../../src/shared/progress.ts';
import type { DirectoryEntry, Discovery, FoundService, Snapshot, SourceView } from '../../src/shared/types.ts';

const year = (y: number, photos: number, messages: number, ago = 2026 - y): OnThisDayYear => ({
  year: y, date: `${y}-12-20`, ago,
  photos: { count: photos, sample: Array.from({ length: Math.min(photos, 3) }, (_, i) => y * 10 + i), places: [] },
  messages: { count: messages, conversations: messages ? 1 : 0, threads: messages ? [{ name: 'Robin Vale', app: 'imessage', messages, rowid: 1 }] : [] },
  calls: [], searches: [], search_count: 0, watched: [],
} as unknown as OnThisDayYear);
const day = (years: OnThisDayYear[]): OnThisDay => ({ date: '12-20', label: 'December 20', years });

test('greeting: by the time of day, with the first name when there is one', () => {
  assert.equal(greeting(new Date(2026, 11, 20, 8), ['Alex Rivera']), 'Good morning, Alex');
  assert.equal(greeting(new Date(2026, 11, 20, 13), []), 'Good afternoon');
  assert.equal(greeting(new Date(2026, 11, 20, 21), undefined), 'Good evening');
  assert.equal(greeting(new Date(2026, 11, 20, 2), ['  ', 'Sam']), 'Good evening, Sam');
});

test('the day\'s question: one of the few, the same all day, another the next', () => {
  const a = askIdea(new Date(2026, 11, 20, 1)), b = askIdea(new Date(2026, 11, 20, 23)), c = askIdea(new Date(2026, 11, 21, 12));
  assert.ok(ASK_IDEAS.includes(a));
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('the moment: the year with the most photos, the latest of a tie; else the most messages; none on an empty day', () => {
  assert.equal(momentOf(day([year(2019, 4, 10), year(2022, 12, 0), year(2024, 12, 3)]))?.year, 2024);
  assert.equal(momentOf(day([year(2018, 0, 40), year(2023, 0, 5)]))?.year, 2018);
  assert.equal(momentOf(day([])), null);
  assert.equal(momentOf(null), null);
  assert.equal(agoText(year(2025, 1, 0)), 'A year ago today');
  assert.equal(agoText(year(2019, 1, 0)), '7 years ago today');
});

test('Query a Past You\'s card: the oldest you, the one nearest five years back to text, and you now', () => {
  const now = new Date(2026, 11, 20);
  assert.deepEqual(pastYous(['now', '2025', '2024', '2022', '2021', '2015'], now), { shown: ['2015', '2021', 'now'], pick: '2021' });
  assert.deepEqual(pastYous(['now', '2025', '2024'], now), { shown: ['2024', 'now'], pick: '2024' }, 'the oldest is the nearest');
  assert.deepEqual(pastYous(['now'], now), { shown: ['now'], pick: null });
  assert.deepEqual(pastYous(['now', '2023', '2019'], now), { shown: ['2019', 'now'], pick: '2019' }, 'a tie goes to the older');
});

test('this Mac\'s first read: what it\'s reading for the first time, not the daily read, nor what needs you', () => {
  const v = (id: string, o: Partial<SourceView>) => ({ id, group: 'mac', section: 'working', ...o }) as SourceView;
  const views = [v('imessage', {}), v('photos', { ranAt: '2026-12-01T00:00:00Z' }), v('apple_mail', { needsYou: true }), v('notes', { section: 'done' }), v('spotify', { group: 'web' })];
  assert.deepEqual(firstRead(views).map((x) => x.id), ['imessage']);
  assert.deepEqual([[], ['Messages'], ['Messages', 'Photos'], ['Messages', 'Photos', 'Notes'], ['Messages', 'Photos', 'Notes', 'Calendar']].map((n) => someOf(n)),
    ['', 'Messages', 'Messages and Photos', 'Messages, Photos and Notes', 'Messages, Photos and 2 more']);
});

test('things to try: ticked as kept, Ask by a conversation too, the iPhone by its source, and no iPhone when it can\'t be', () => {
  const src = (section: SourceView['section']) => [{ id: 'iphone_backup', section } as SourceView, { id: 'imessage', section: 'done', records: 9 } as SourceView];
  const snap = (tried: string[] | undefined, section: SourceView['section'] = 'todo') => ({ settings: { tried } as Snapshot['settings'], sources: src(section) });
  const done = (x: ReturnType<typeof thingsToTry>) => x.filter((t) => t.done).map((t) => t.id);
  assert.deepEqual(thingsToTry(snap(undefined)).map((t) => t.id), ['ask', 'yourself', 'people', 'share', 'day', 'iphone']);
  assert.deepEqual(done(thingsToTry(snap(['people', 'day']))), ['people', 'day']);
  assert.deepEqual(done(thingsToTry(snap([]), true)), ['ask']);
  assert.deepEqual(done(thingsToTry(snap([], 'done'))), ['iphone']);
  assert.equal(thingsToTry(snap([], 'unavailable')).length, 5);
  assert.deepEqual(thingsToTry({ settings: {} as Snapshot['settings'], sources: [] }).map((t) => t.id), ['ask', 'yourself', 'people', 'day'], 'no picture of chats before there are any');
});

test('things to try: the iPhone isn\'t said twice: not while it\'s suggested as a source, once it\'s added, or set aside', () => {
  const tries = (over: Partial<SourceView>, suggested = false) => thingsToTry({ settings: {} as Snapshot['settings'], sources: [{ id: 'iphone_backup', section: 'todo', ...over } as SourceView] }, false, suggested).some((t) => t.id === 'iphone');
  assert.equal(tries({}), true);
  assert.equal(tries({}, true), false);
  assert.equal(tries({ queued: true }), false);
  assert.equal(tries({ deferred: true }), false);
  assert.equal(tries({ section: 'done' }, true), true, 'in: ticked');
});

// Sources to add next. An account not added yet is `later`, as after setting up.
const src = (id: string, group: string, over: Partial<SourceView> = {}) => ({ id, name: id, group, section: 'todo', records: 0, warnings: [], actions: [], ...(group === 'web' ? { later: true } : {}), ...over }) as unknown as SourceView;
const found = (slug: string, over: Partial<FoundService> = {}): FoundService => ({ slug, name: slug, domains: [`${slug}.example`], emails: 0, automated: 0, visits: 0, apps: [], export: { url: 'https://export.example' }, ...over });
const suggest = (sources: SourceView[], discovery: Partial<Discovery> | null = null) => suggestions({ sources, discovery: discovery && { found: [], unmatched: [], services: 0, ...discovery } });

test('what to add next: only what isn\'t added, asked for, collected, skipped or set aside; nothing when there\'s nothing left', () => {
  const all = [
    src('imessage', 'mac', { section: 'done', records: 9 }), src('photos', 'mac', { section: 'unavailable' }), src('calendar', 'mac', { section: 'working' }),
    src('spotify', 'web', { later: undefined, queued: true }), src('discord', 'web', { later: undefined }), src('x', 'web', { later: undefined, requestedAt: '2026-12-01T00:00:00Z' }),
    src('linkedin', 'web', { optional: true, deferred: true }), src('messages_sync', 'guided', { optional: true }), src('zoom', 'guided', { optional: true }), src('fda', 'setup'),
  ];
  assert.deepEqual(suggest(all), []);
  assert.deepEqual(suggest([...all, src('reddit', 'web')]).map((s) => s.id), ['reddit']);
  assert.deepEqual(suggest([...all, src('reddit', 'web', { unpicked: true })]).map((s) => s.id), ['reddit'], 'one you left out of your accounts is still one to add');
  // An optional one, only when you use it.
  assert.deepEqual(suggest(all, { accounts: { zoom: [found('zoom', { visits: 60 })] } }).map((s) => [s.id, s.why]), [['zoom', { visits: 60 }]]);
});

test('what to add next, best first, each with a reason that\'s true: your iPhone, what you use, what opens a page of Explore', () => {
  const all = [src('imessage', 'mac', { section: 'done', records: 9 }), src('browser_history', 'mac', { section: 'done', records: 9 }), src('podcasts', 'mac'), src('reddit', 'web'),
    src('facebook', 'web'), src('instagram', 'web'), src('google_takeout', 'web'), src('spotify', 'web', { signIn: { state: 'in' } }), src('iphone_backup', 'iphone', { later: true }), src('notion', 'web', { signIn: { state: 'in' } })];
  const got = suggest(all, { found: [found('tiktok', { apps: ['TikTok on your iPhone'] }), found('zorblet', { visits: 12 }), found('onlyfans', { visits: 900 })], accounts: { reddit: [found('reddit', { visits: 312 })] } });
  assert.deepEqual(got.map((s) => [s.id, s.why]), [
    ['iphone_backup', { opens: 'movement' }], ['spotify', { opens: 'listening' }], ['podcasts', { here: true }], ['reddit', { visits: 312 }], ['notion', { signedIn: true }],
    ['found:tiktok', { app: 'iPhone' }], ['facebook', { opens: 'they-know' }], ['instagram', undefined], ['google_takeout', undefined],
  ], 'a page is said once; Curiosity is open from browsing already; one barely used, and an adult site, aren\'t here');
  assert.equal(got.find((s) => s.id === 'found:tiktok')!.slug, 'tiktok');
  // Google in: its ad data may have opened What They Know, so Facebook doesn't say it would.
  const google = all.map((v) => (v.id === 'google_takeout' ? { ...v, later: undefined, section: 'done' as const, records: 5 } : v));
  assert.equal(suggest(google).find((s) => s.id === 'facebook')!.why, undefined);
  // On its way: what it opens isn't said of another.
  assert.equal(suggest(all.map((v) => (v.id === 'facebook' ? { ...v, later: undefined, queued: true } : v))).find((s) => s.id === 'instagram')!.why, undefined);
});

test('what to add next is only what most people have: a restaurant\'s app on your iPhone isn\'t one, however much you use it', () => {
  const all = [src('imessage', 'mac', { section: 'done', records: 9 }), src('browser_history', 'mac', { section: 'done', records: 9 }), src('reddit', 'web')];
  const got = suggest(all, { found: [found('popeyes', { apps: ['Popeyes on your iPhone'], visits: 400 }), found('netflix', { apps: ['Netflix on your iPhone'] }), found('tiktok', { visits: 12 }), found('uber', { visits: 80 })] });
  assert.deepEqual(got.map((s) => [s.id, s.why]), [['found:netflix', { app: 'iPhone' }], ['found:uber', { visits: 80 }], ['reddit', undefined]], 'one barely used isn\'t suggested either');
  // One added, then left out of your accounts: by what it is, the same.
  const added = (slug: string) => ({ id: `svc_${slug}`, slug, name: slug, folder: slug, domains: [], addedAt: '2026-12-01T00:00:00Z', from: 'you' as const });
  setServices([added('popeyes'), added('netflix')]);
  try {
    assert.deepEqual(suggest([...all, src('svc_popeyes', 'web', { unpicked: true }), src('svc_netflix', 'web', { unpicked: true })]).map((s) => s.id), ['reddit', 'svc_netflix']);
  } finally {
    setServices([]);
  }
});

test('the other services suggested are ones the directory calls popular, with a mapping to read them by', () => {
  const data = path.join(import.meta.dirname, '../../data');
  const dir = JSON.parse(fs.readFileSync(path.join(data, 'services.json'), 'utf8')) as DirectoryEntry[];
  for (const slug of BIG_SERVICES) {
    const e = dir.find((x) => x.slug === slug);
    assert.ok(e?.popular && e.export?.url && fs.existsSync(path.join(data, 'mappings', `${slug}.json`)), slug);
  }
});

test('the three shown stay put: one added is kept a moment, then the next takes its place', () => {
  const ranked = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(fillPlaces([], ranked), ['a', 'b', 'c']);
  const without = ranked.filter((x) => x !== 'b');
  assert.deepEqual(fillPlaces(['a', 'b', 'c'], without, new Set(['b'])), ['a', 'b', 'c'], 'just added: still there');
  assert.deepEqual(fillPlaces(['a', 'b', 'c'], without), ['a', 'd', 'c']);
  assert.deepEqual(fillPlaces(['a', 'd', 'c'], ['c', 'a', 'd', 'b']), ['a', 'd', 'c'], 'a new order doesn\'t move them');
  assert.deepEqual(fillPlaces(['a', 'd', 'c'], ['c']), ['c']);
  assert.deepEqual(fillPlaces(['c'], []), []);
});
