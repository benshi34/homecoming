// What was said in a Core Memory, laid out as Messages lays out a group chat (shared/said.ts): in the order they were
// sent, a mark where the day or the conversation changes or an hour goes by, runs of texts from one person, a bare link as its site's name, and a number with no name formatted. Invented texts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CoreText } from '../../src/shared/explore.ts';
import { bubbleOf, linkOf, phoneName, type SaidBlock, saidBlocks, shortLinks } from '../../src/shared/said.ts';

let n = 0;
const text = (from: string, at: string | null, chat: string | null, words = `text ${n}`): CoreText =>
  ({ from, text: words, rowid: ++n, me: from === 'You', key: from === 'You' ? null : from.toLowerCase(), at, chat });
// Each block in brief: "| day time" for a mark (a new day) or "| time", then "who: words, words" for a run.
const brief = (bs: SaidBlock[]) => bs.map((b) => ('mark' in b ? `| ${b.mark.day ? 'day ' : ''}${b.mark.at?.slice(11) ?? 'none'}` : `${b.run.from}: ${b.run.texts.map((t) => t.text).join(', ')}`));

test('in the order sent, with a mark where the day or the conversation changes; runs from one person', () => {
  const texts = [
    text('Grace', '2025-06-21T17:05', 'g', 'so proud of you'),
    text('You', '2025-06-21T17:00', 'g', 'I got the job!!'),
    text('Alan', '2025-06-21T18:00', 'a', 'Congratulations!!'),
    text('Alan', '2025-06-21T18:01', 'a', 'when do you start'),
    text('You', '2025-06-22T09:00', 'g', 'starting monday'),
    text('Grace', '2025-06-21T17:06', 'g', 'dinner on me'),
  ];
  assert.deepEqual(brief(saidBlocks(texts)), [
    '| day 17:00', 'You: I got the job!!', 'Grace: so proud of you, dinner on me',
    '| 18:00', 'Alan: Congratulations!!, when do you start',
    '| day 09:00', 'You: starting monday',
  ]);
});

test('conversations taking turns each get a mark, and so does the same one again after an hour', () => {
  const texts = [
    text('Katherine', '2024-09-14T20:00', 'k', 'thank you for coming'),
    text('Dorothy', '2024-09-14T12:00', 'd', 'see you there'),
    text('Katherine', '2024-09-14T21:30', 'k', 'best day'),
    text('Dorothy', '2024-09-14T23:00', 'd', 'what a night'),
  ];
  assert.deepEqual(brief(saidBlocks(texts)), [
    '| day 12:00', 'Dorothy: see you there', '| 20:00', 'Katherine: thank you for coming', '| 21:30', 'Katherine: best day',
    '| 23:00', 'Dorothy: what a night',
  ]);
});

test('each text once, sides kept, and texts with no time last', () => {
  const texts = [text('You', null, null, 'undated'), text('Grace', '2025-01-01T10:00', 'g', 'hi'), text('You', '2025-01-01T10:01', 'g', 'hey')];
  const bs = saidBlocks(texts);
  const runs = bs.flatMap((b) => ('run' in b ? [b.run] : []));
  assert.deepEqual(runs.map((r) => [r.from, r.me, r.key]), [['Grace', false, 'grace'], ['You', true, null], ['You', true, null]]);
  assert.equal(runs.flatMap((r) => r.texts).length, 3);
  assert.deepEqual(brief(bs), ['| day 10:00', 'Grace: hi', 'You: hey', '| day none', 'You: undated']);
});

test('a bare link is its site\'s name; a map, the place it points to', () => {
  const maps = 'https://maps.google.com/?q=1600+Amphitheatre+Parkway,+Mountain+View,+CA+94043&ftid=0x808fb24d8b3b8e3b:0x3f6c0ef8a3c39b8a&entry=gps&lucs=,94224825,94227247&g_ep=CAESBzE5LjE1LjAYACCenQoqLyw5NDIyNDgyNQ%3D%3D';
  assert.deepEqual(linkOf(maps), { site: 'Google Maps', detail: '1600 Amphitheatre Parkway, Mountain View, CA 94043', map: true });
  assert.deepEqual(linkOf('  https://www.google.com/maps/place/Ferry+Building/@37.79,-122.39,17z \n'), { site: 'Google Maps', detail: 'Ferry Building', map: true });
  assert.deepEqual(linkOf('https://maps.apple.com/?ll=37.7955,-122.3937&q=Dropped%20Pin'), { site: 'Apple Maps', detail: 'Dropped Pin', map: true });
  assert.deepEqual(linkOf('https://maps.google.com/?q=37.33182,-122.03118'), { site: 'Google Maps', detail: 'A pinned location', map: true });
  assert.deepEqual(linkOf('https://youtu.be/abc123'), { site: 'YouTube', detail: 'youtu.be', map: false });
  assert.deepEqual(linkOf('www.example.org/some/page'), { site: 'example.org', detail: null, map: false });
  assert.equal(linkOf('look at this https://example.org/x'), null, 'words around it: not a bare link');
  assert.equal(linkOf('see you at 5'), null);
  assert.equal(shortLinks('look https://example.org/a/very/long/path/that/goes/on?and=on then'), 'look example.org/… then');
  assert.equal(shortLinks('short https://ex.org/a stays'), 'short https://ex.org/a stays');
});

test('what came with a text is left out of its words; sent alone, it is named', () => {
  assert.deepEqual(bubbleOf('https://youtu.be/abc123 [attachment: 1A2B3C4D-0000-4E5F-8A9B-0C1D2E3F4A5B.pluginPayloadAttachment]'),
    { link: { site: 'YouTube', detail: 'youtu.be', map: false } }, 'a link and its preview: the link');
  assert.deepEqual(bubbleOf('look at this [attachment: IMG_0042.jpeg (image/jpeg)]'), { text: 'look at this' });
  assert.deepEqual(bubbleOf('[attachment: IMG_0042.heic (image/heic)]'), { attachment: 'Photo' });
  assert.deepEqual(bubbleOf('[attachment: IMG_0043.mov (video/quicktime)] [attachment: IMG_0042.heic (image/heic)]'), { attachment: 'Video' });
  assert.deepEqual(bubbleOf('[attachment: notes.pdf (application/pdf)]'), { attachment: 'Attachment' });
  assert.deepEqual(bubbleOf('[attachment: IMG_00…'), { attachment: 'Attachment' }, 'cut short');
  assert.deepEqual(bubbleOf('https://maps.google.com?q=Dolores%20Park,%20San%20Francisco,%20CA'), { link: { site: 'Google Maps', detail: 'Dolores Park, San Francisco, CA', map: true } });
});

test('a sender who is only a number: formatted the way Contacts shows it; a short code as it is', () => {
  assert.equal(phoneName('+14155550134'), '+1 (415) 555-0134');
  assert.equal(phoneName('4155550134'), '(415) 555-0134');
  assert.equal(phoneName('+44 7700 900123'), '+44 7700 900123');
  assert.equal(phoneName('72975'), '72975');
  assert.equal(phoneName('Grace H'), 'Grace H');
});
