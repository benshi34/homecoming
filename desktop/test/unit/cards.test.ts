// What a card in Your Sources draws, worked out from its records (shared/cards.ts): which face each kind gets, what's on
// it, and the plain card (null) when a record is missing what its face needs. Invented records.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { besides, clock, type FaceOf, faceOf, siteName, spent, stretch, wave } from '../../src/shared/cards.ts';
import type { SampleRecord } from '../../src/shared/types.ts';
import { inZone } from './helpers.ts';

let n = 0;
const rec = (kind: string, x: Partial<SampleRecord> = {}): SampleRecord =>
  ({ rowid: ++n, source: 's', kind, ts: '2024-06-15T19:30:00', ts_end: null, author: null, is_me: false, thread: 't', thread_name: null, title: null, text: null, url: null, meta: {}, ...x });
const said = (from: string, text: string, min: number, x: Partial<SampleRecord> = {}) =>
  rec('message', { author: from === 'You' ? null : from, is_me: from === 'You', thread_name: 'Grace Hopper', text, ts: `2024-06-15T19:${String(min).padStart(2, '0')}:00`, ...x });
const face = <K extends FaceOf['face']>(kind: K, rs: SampleRecord[]) => {
  const f = faceOf(rs);
  assert.equal(f?.face, kind);
  return f as Extract<FaceOf, { face: K }>;
};
const brief = (f: Extract<FaceOf, { face: 'chat' }>) => f.said.map((m) => `${m.from}: ${'text' in m.is ? m.is.text : JSON.stringify(m.is)}`);

test('a message: who it\'s with, and the ones round it in the order they were sent, both sides', () => {
  const [a, b, c, d] = [said('Grace Hopper', 'are you up', 1), said('You', 'always', 2), said('Grace Hopper', 'come see the moth', 3), said('You', 'the what', 4)];
  const f = face('chat', [c, d, b, a]); // its own first, the rest as they come
  assert.equal(f.who, 'Grace Hopper');
  assert.equal(f.others, null, 'one person');
  assert.deepEqual(brief(f), ['Grace Hopper: are you up', 'You: always', 'Grace Hopper: come see the moth', 'You: the what']);
  assert.deepEqual(f.said.map((m) => [m.first, m.last]), [[true, true], [true, true], [true, true], [true, true]]);
});

test('no more messages than fit, always with the card\'s own', () => {
  const long = 'a very long one that goes on for some time, about nothing in particular, and then a little longer';
  for (const at of [0, 1, 2, 3, 4]) {
    const all = [long, long, 'ok', long, long].map((t, i) => said(i % 2 ? 'You' : 'Grace Hopper', t, i));
    const got = stretch(all, all[at].rowid).map((m) => m.rowid);
    assert.ok(got.includes(all[at].rowid));
    assert.ok(got.length <= 3, `three long ones never fit: ${got.length}`);
    assert.deepEqual(got, [...got].sort((x, y) => x - y), 'in order, none left out between');
    assert.equal(got[got.length - 1] - got[0], got.length - 1);
  }
  const alone = said('Grace Hopper', long, 9);
  assert.equal(stretch([alone], alone.rowid).length, 1);
});

test('a group, by its name or by who wrote; a number with no name, formatted; one with no one to name is plain', () => {
  const g = face('chat', [said('Alan', 'who has the keys', 1, { thread_name: 'Bletchley' }), said('Joan', 'not me', 2, { thread_name: 'Bletchley' })]);
  assert.deepEqual([g.who, g.others], ['Bletchley', ['Alan', 'Joan']]);
  assert.deepEqual(face('chat', [said('Alan', 'patch notes', 1, { thread_name: 'Lab #general' })]).others, ['Alan'], 'a channel is one too');
  assert.equal(face('chat', [said('+14155550142', 'your table is ready', 1, { thread_name: '+14155550142' })]).who, '+1 (415) 555-0142');
  assert.equal(faceOf([said('You', 'hello?', 1, { thread_name: null })]), null);
  assert.equal(faceOf([said('Alan', '  ', 1)]), null, 'nothing said');
});

test('emoji alone go without a bubble; a link is its site; a picture here is shown', () => {
  const is = (text: string, meta = {}) => face('chat', [said('Alan', text, 1, { meta })]).said[0].is;
  assert.deepEqual(is('🎉🎉'), { emoji: '🎉🎉' });
  assert.deepEqual(is('👩‍👩‍👧'), { emoji: '👩‍👩‍👧' }, 'joined ones are one');
  assert.deepEqual(is('🎉🎉🎉🎉'), { text: '🎉🎉🎉🎉' });
  assert.deepEqual(is('7'), { text: '7' }, 'a number is not one');
  assert.ok('link' in is('https://youtu.be/abc123'));
  assert.ok('picture' in is('[attachment: a.heic (image/heic)]', { picture: true }));
});

test('calls: who, what kind, how long; missed, no answer, several people, no one known', () => {
  const call = (x: Partial<SampleRecord>) => face('call', [rec('call', x)]);
  assert.deepEqual(call({ thread_name: 'Mum', meta: { seconds: 1252, type: 'Phone', direction: 'incoming' } }),
    { face: 'call', names: ['Mum'], video: false, how: 'Phone', length: '20:52', missed: false });
  assert.deepEqual(call({ thread_name: 'Alan', is_me: true, meta: { seconds: 60, type: 'FaceTime Video' } }), { face: 'call', names: ['Alan'], video: true, how: 'FaceTime', length: '1:00', missed: false });
  assert.deepEqual([call({ thread_name: 'Alan', meta: { direction: 'missed' } })].map((f) => [f.how, f.missed, f.length]), [['Missed', true, null]]);
  assert.deepEqual([call({ thread_name: 'Alan', is_me: true, meta: { seconds: 0 } })].map((f) => [f.how, f.missed]), [['No answer', false]]);
  assert.deepEqual(call({ meta: { with: 'Alan, Joan, Me', seconds: 5 } }).names, ['Alan', 'Joan']);
  assert.deepEqual(call({ thread_name: 'Unknown', meta: { seconds: 5 } }).names, []);
  assert.deepEqual([call({ thread_name: 'Alan' })].map((f) => [f.how, f.missed, f.length]), [['Call', false, null]], 'no length said: not missed');
});

test('mail: from or to, its subject, and its words without the subject again', () => {
  assert.deepEqual(faceOf([rec('email', { author: 'Joan Clarke', title: 'Tuesday', text: 'Tuesday\n\nCan we move it\nto four?' })]),
    { face: 'mail', who: 'Joan Clarke', to: false, subject: 'Tuesday', body: 'Can we move it to four?' });
  assert.deepEqual(faceOf([rec('email', { is_me: true, text: 'hi', meta: { with: 'Joan Clarke <joan@example.com>, Alan' } })]),
    { face: 'mail', who: 'Joan Clarke', to: true, subject: 'No subject', body: 'hi' });
  assert.equal(faceOf([rec('email', { author: 'Joan', title: '', text: '' })]), null);
});

test('notes and documents', () => {
  assert.deepEqual(faceOf([rec('note', { source: 'apple_notes', title: 'Packing', text: 'Packing\nsocks\n\n\nhat' })]), { face: 'note', title: 'Packing', body: 'socks\nhat', yellow: true });
  const cut = face('note', [rec('note', { source: 'notion', title: 'A first line that Notes cut…', text: 'A first line that Notes cut short\nthe rest' })]);
  assert.deepEqual([cut.title, cut.body, cut.yellow], ['A first line that Notes cut short', 'the rest', false]);
  assert.deepEqual(faceOf([rec('document', { title: 'Lease (signed).pdf', text: 'Between the parties' })]), { face: 'doc', name: 'Lease (signed)', ext: 'PDF', body: 'Between the parties' });
  assert.equal(faceOf([rec('note', { text: ' ' })]), null);
});

test('an event at its hour, with the day\'s others in place; a whole day\'s has no hours', () => {
  const at = (title: string, from: string, to: string) => rec('event', { title, ts: `2024-06-15T${from}:00`, ts_end: `2024-06-15T${to}:00` });
  const own = at('Dinner', '18:30', '20:00');
  const f = face('event', [own, at('Standup', '09:00', '09:15'), at('Train', '20:00', '20:45'), at('Same time', '19:00', '19:30')]);
  assert.deepEqual(f.blocks.map((b) => [b.title, b.mine]), [['Dinner', true], ['Train', false]], 'none under another, none out of sight');
  for (const b of f.blocks) assert.ok(b.top >= 0 && b.top + b.height <= 1.0001, JSON.stringify(b));
  assert.deepEqual(f.hours.map((h) => h.label), ['6 PM', '7 PM', '8 PM', '9 PM'].slice(0, f.hours.length));
  assert.ok(f.hours.length >= 3);
  for (const [from, to] of [['00:00', '00:30'], ['00:05', '23:55'], ['14:00', '23:00'], ['23:30', '23:59']]) { // the day's ends
    const e = face('event', [at('Edge', from, to)]);
    if (e.all) continue;
    assert.ok(e.hours.length > 0 && e.hours.length <= 6, `${from}: ${e.hours.length} hours`);
    assert.ok(e.hours[0].top > 0.05 && e.hours.at(-1)!.top < 0.94, `${from}: room for the first and last hours' names`);
    assert.ok(e.blocks[0].top >= 0 && e.blocks[0].height > 0 && e.blocks[0].top + e.blocks[0].height <= 1.0001, from);
  }
  const all = face('event', [rec('event', { title: 'Midsummer', ts: '2024-06-21', meta: { all_day: true } })]);
  assert.deepEqual([all.all, all.day, all.hours, all.blocks], [true, '2024-06-21', [], []]);
  assert.equal(faceOf([rec('event', { title: 'When?', ts: null })]), null);
});

test('an event and a night by the clock where you were, wherever this Mac is', () => {
  inZone('Asia/Shanghai', () => {
    const f = face('event', [rec('event', { title: 'Dinner', ts: '2024-06-15T18:30:00-05:00', ts_end: '2024-06-15T20:00:00-05:00' })]);
    assert.equal(f.day.slice(0, 10), '2024-06-15');
    assert.equal(f.hours[0].label, '6 PM');
    const night = face('sleep', [rec('sleep', { ts: '2024-06-14T23:00:00-05:00', ts_end: '2024-06-15T07:00:00-05:00' })]);
    assert.deepEqual([night.asleep, night.from, night.to], ['8 h', '11:00 PM', '7:00 AM']);
  });
});

test('what\'s played: a song, an episode, a video, a show\'s episode', () => {
  assert.deepEqual(faceOf([rec('media', { source: 'spotify', title: 'Tides', text: 'Tides — The Low Marsh — Ebb (Spotify)' })]), { face: 'song', title: 'Tides', by: 'The Low Marsh' });
  assert.deepEqual(faceOf([rec('listen', { source: 'podcasts', title: 'On Moths', meta: { show: 'Relay' } })]), { face: 'episode', title: 'On Moths', show: 'Relay' });
  assert.deepEqual(faceOf([rec('media', { source: 'youtube', title: 'How to tie a bowline', text: 'How to tie a bowline — Knots Weekly' })]), { face: 'video', title: 'How to tie a bowline', by: 'Knots Weekly' });
  assert.deepEqual(faceOf([rec('media', { source: 'phone_netflix', title: 'The Long Field: Season 2: Episode 6', text: 'Netflix: x' })]), { face: 'video', title: 'The Long Field', by: 'Season 2, Episode 6' });
  assert.equal(faceOf([rec('media', { source: 'spotify' })]), null);
});

test('sites, searches, commits, commands', () => {
  assert.deepEqual(faceOf([rec('visit', { url: 'https://www.example.org/a?b=c', title: 'A page' })]), { face: 'site', host: 'example.org', title: 'A page' });
  assert.equal(faceOf([rec('visit', { url: 'chrome://settings', title: 'Settings' })]), null);
  assert.equal(faceOf([rec('visit', { title: 'No address' })]), null);
  assert.deepEqual(['en.wikipedia.org', 'bbc.co.uk', 'news.bbc.co.uk', 'x.com', 'localhost'].map(siteName), ['wikipedia', 'bbc', 'bbc', 'x', 'localhost']);
  assert.deepEqual(faceOf([rec('search', { text: 'moth in relay' }), rec('search', { text: 'relay' })]), { face: 'search', q: 'moth in relay', before: ['relay'] });
  const c = (title: string, day: number) => rec('commit', { title, ts: `2024-06-${day}T10:00:00`, meta: { repo: '/code/engine/' } });
  const own = c('Second', 11);
  assert.deepEqual(faceOf([own, c('First', 10), c('Third', 12)]), { face: 'commits', repo: 'engine', rows: [{ title: 'Third', on: false }, { title: 'Second', on: true }, { title: 'First', on: false }] });
  assert.equal(faceOf([rec('commit', { title: 'No repository' })]), null);
  assert.deepEqual(faceOf([rec('command', { text: 'make\n  test' })]), { face: 'terminal', line: 'make test', before: [] });
});

test('an assistant: what you asked and its answer, whichever the card has, as words, not Markdown', () => {
  const ask = rec('ai_turn', { is_me: true, text: 'how long\ndoes tea take', ts: '2024-06-15T10:00:00' });
  const reply = rec('ai_turn', { text: '## Tea\n\n**Three** minutes.\n- `green`: two\n[more](https://example.com)', ts: '2024-06-15T10:01:00' });
  const want = { face: 'ai', asked: 'how long does tea take', reply: 'Tea\nThree minutes.\n• green: two\nmore' };
  assert.deepEqual(faceOf([ask, reply]), want);
  assert.deepEqual(faceOf([reply, ask]), want);
  assert.deepEqual(faceOf([ask]), { ...want, reply: null });
});

test('health, Screen Time, a recording, money, people, a book, words kept, a post, a way there', () => {
  assert.deepEqual(faceOf([rec('health_day', { ts: '2024-06-15', meta: { steps: 8123, distance_km: 5.25, flights: 1 } })]), { face: 'steps', steps: 8123, day: 'Saturday, Jun 15', more: '5.3 km · 1 flight' });
  assert.equal(faceOf([rec('health_day', { meta: { active_kcal: 300 } })]), null, 'no steps: plain');
  const night = face('sleep', [rec('sleep', { ts: '2024-06-14T23:00:00', ts_end: '2024-06-15T07:00:00', meta: { asleep_min: 440 } })]);
  assert.deepEqual([night.asleep, night.from, night.to], ['7 h 20 min', '11:00 PM', '7:00 AM']);
  assert.ok(night.at[0] < night.at[1]);
  const day = face('screen', [rec('app_usage_day', { meta: { total: 200, apps: JSON.stringify([['Maps', 90], ['Notes', 45]]) } })]);
  assert.deepEqual([day.total, day.apps], ['3 h 20 min', [{ name: 'Maps', time: '1h 30m', of: 1 }, { name: 'Notes', time: '45m', of: 0.5 }]]);
  assert.equal(faceOf([rec('app_usage_day', { meta: { apps: 'cut sho' } })]), null);
  const memo = face('memo', [rec('voice_memo', { meta: { seconds: 3849 } })]);
  assert.deepEqual([memo.title, memo.length], ['New Recording', '1:04:09']);
  const paid = (text: string) => face('money', [rec('transaction', { text })]);
  assert.deepEqual(paid('You paid Alan $12.50 for tea'), { face: 'money', amount: '$12.50', names: ['Alan'], line: 'You paid Alan', what: 'tea', under: null });
  assert.deepEqual([paid('Joan requested from you £1,200.00'), paid('Joan paid you $5.00 for 🍜')].map((f) => [f.amount, f.names, f.line, f.what]), [['£1,200.00', ['Joan'], 'Joan asked you', null], ['$5.00', ['Joan'], 'Joan paid you', '🍜']]);
  assert.equal(face('money', [rec('purchase', { title: 'Corner Shop', meta: { amount: -4.5, currency: 'EUR' } })]).amount, '€4.50');
  assert.equal(faceOf([rec('transaction', { text: 'pending' })]), null);
  assert.deepEqual(faceOf(['Alan', '', 'Joan'].map((title) => rec('contact', { title }))), { face: 'people', names: ['Alan', 'Joan'] });
  assert.equal(faceOf([rec('contact', { title: 'Alan' })]), null, 'one alone is plain');
  assert.deepEqual(faceOf([rec('book', { title: 'On Moths', meta: { author: 'G. H.', progress: 0.4 } })]), { face: 'book', title: 'On Moths', by: 'G. H.', read: 0.4 });
  assert.deepEqual(faceOf([rec('highlight', { title: 'On Moths', text: '“They came in\nat the window.”\nYour note: ha' })]), { face: 'quote', text: 'They came in at the window.', from: 'On Moths' });
  assert.deepEqual(faceOf([rec('post', { text: 'a', meta: { likes: 2 } })]), { face: 'post', text: 'a', title: null, where: null, likes: 2 });
  assert.deepEqual(faceOf([rec('directions', { meta: { from: 'Home', to: 'The sea' } })]), { face: 'route', from: 'Home', to: 'The sea' });
  assert.deepEqual(faceOf([rec('place_visit', { title: 'The Park', meta: { city: 'Leeds' } })]), { face: 'place', name: 'The Park', where: 'Leeds' });
});

test('money between two people, and a cost shared, as an iPhone\'s apps keep them', () => {
  const venmo = (x = {}) => faceOf([rec('transaction', { text: 'Action: pay', meta: { amount: '18.50', payer: 'Maya Chen', receiver: 'Riley Park', action: 'pay', status: 'settled', paid_for: 'ramen', ...x } })]);
  assert.deepEqual(venmo(), { face: 'money', amount: '$18.50', names: ['Maya Chen', 'Riley Park'], line: 'Maya paid Riley', what: 'ramen', under: null });
  const line = (x: object) => (venmo(x) as { line: string } | null)?.line;
  assert.equal(line({ action: 'charge' }), 'Riley charged Maya');
  assert.equal(line({ action: 'charge', status: 'pending' }), 'Riley asked Maya', 'not paid yet');
  for (const x of [{ status: 'cancelled' }, { status: 'pending' }, { action: 'charge', status: 'expired' }, { receiver: '' }, { amount: 'a lot' }, { amount: '' }]) assert.equal(venmo(x), null, JSON.stringify(x));
  assert.equal(line({ receiver: 'Maya Stone' }), 'Maya Chen paid Maya Stone', 'two of one first name');
  assert.equal(line({ receiver: 'Corner Shop' }), 'Maya paid Corner Shop');
  assert.equal(line({ receiver: 'Blue Moth Coffee' }), 'Maya paid Blue Moth Coffee');
  assert.equal(line({ payer: 'maya', receiver: '李雷' }), 'maya paid 李雷');

  const shared = (x = {}) => faceOf([rec('transaction', { text: 'Created By: Maya', meta: { amount: '64.20', currency: 'USD', paid_for: 'Groceries', shared_in: 'Tahoe', added_by: 'Maya Chen', ...x } })]);
  assert.deepEqual(shared(), { face: 'money', amount: '$64.20', names: ['Tahoe'], line: '', what: 'Groceries', under: 'Tahoe' });
  for (const shared_in of ['', 'Non-group expenses']) assert.deepEqual(shared({ shared_in }), { face: 'money', amount: '$64.20', names: ['Maya Chen'], line: '', what: 'Groceries', under: 'Added by Maya Chen' });
  assert.deepEqual(['JPY', 'EUR', 'MXN', 'not one'].map((currency) => (shared({ currency, amount: '6420.0' }) as { amount: string }).amount), ['¥6,420', '€6,420.00', 'MX$6,420.00', '6420.00 not one']);
  // A balance with a friend says nothing of who owes whom: plain.
  assert.equal(faceOf([rec('transaction', { text: 'Friend Name: Maya' })]), null);
});

test('a list, with what\'s done', () => {
  const r = (title: string, day: number, completed: boolean) => rec('reminder', { title, thread_name: 'Home', ts: `2024-06-${day}T10:00:00`, meta: { completed } });
  assert.deepEqual(faceOf([r('Post the letter', 12, false), r('Fix the gate', 11, true)]),
    { face: 'todo', list: 'Home', items: [{ title: 'Fix the gate', done: true }, { title: 'Post the letter', done: false }] });
});

test('a kind with no shape, or no record at all, has no face', () => {
  assert.equal(faceOf([]), null);
  assert.equal(faceOf([rec('config', { title: 'Dock' })]), null);
});

test('lengths, times, and a title not said twice', () => {
  assert.deepEqual([0, 47, 1931, 3849].map(clock), ['0:00', '0:47', '32:11', '1:04:09']);
  assert.deepEqual([43, 120, 372].map(spent), ['43 min', '2 h', '6 h 12 min']);
  assert.equal(besides('Tides', 'Tides'), undefined);
  assert.equal(besides('Tides', 'Tides — The Low Marsh (Spotify)'), 'The Low Marsh');
  assert.deepEqual(wave('a'), wave('a'), 'the same each time');
  assert.notDeepEqual(wave('a'), wave('b'));
  assert.ok(wave('a').every((h) => h > 0 && h <= 1));
});
