// Listening's share pictures (shared/share_listening.ts): what a year's picture shows, an album's sides, a name set as
// big as it goes, and the festival poster's lines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byWhom, fitText, heardIn, lineup, type Measure, parts, sides } from '../../src/shared/share_listening.ts';

// A font to measure with: every letter as wide, wider or narrower with the font's width, capitals 0.7 high.
const WIDTHS: Record<string, number> = { 'ultra-condensed': 0.42, 'extra-condensed': 0.47, condensed: 0.52, 'semi-condensed': 0.56, normal: 0.6, 'semi-expanded': 0.67, expanded: 0.75 };
const measure: Measure = (text, size, stretch = 'normal') => ({ w: [...text].length * size * WIDTHS[stretch], up: size * 0.7, down: 0, before: 0, after: 0 });

const song = (title: string, artist: string, plays: number, rowid = 1) => ({ title, artist, plays, rowid });
const data = {
  artists: 3, minutes: 600, top_artists: [{ name: 'The Weavers', plays: 9, rowid: 1 }, { name: 'The Looms', plays: 5, rowid: 2 }] as never, top_tracks: [song('Warp', 'The Weavers', 6)],
  years: {
    2024: { plays: 4, minutes: 61, artists: 1, new_artists: 1, top_artists: [{ name: 'The Looms', plays: 4, rowid: 2 }], top_tracks: [song('Bobbin', 'The Looms', 4), song(' ', 'x', 2)] },
    2025: { plays: 10, minutes: 539, artists: 2, new_artists: 1, top_artists: [{ name: 'The Weavers', plays: 9, rowid: 1 }], top_tracks: [song('Warp', 'The Weavers', 6)] },
  },
};

test('a year\'s listening, or every year\'s', () => {
  const y = heardIn(data, '2024');
  assert.deepEqual([y.title, y.years, y.artists[0].name, y.tracks.map((t) => t.title), y.artistCount, y.hours], ['2024', ['2024'], 'The Looms', ['Bobbin'], 1, 1]);
  const all = heardIn(data, 'all');
  assert.deepEqual([all.title, all.years, all.artists.length, all.artistCount, all.hours], ['2024–2025', ['2024', '2025'], 2, 3, 10]);
  assert.equal(heardIn({ ...data, years: { 2025: data.years[2025] } }, 'all').title, '2025', 'one year is that year');
  assert.equal(byWhom({ artist: 'Unknown artist' }), '', 'a song that doesn\'t say who it\'s by');
});

test('an album\'s sides: the first half on A, few songs on one side', () => {
  const s = (n: number) => sides(Array.from({ length: n }, (_, i) => i)).map((x) => x.length);
  assert.deepEqual([s(0), s(1), s(4), s(5), s(9), s(10), s(30)], [[], [1], [4], [3, 2], [5, 4], [5, 5], [5, 5]]);
});

test('a name\'s parts: words, and the words of writing without spaces', () => {
  assert.deepEqual(parts('  Bon   Iver '), [{ text: 'Bon', glue: '' }, { text: 'Iver', glue: ' ' }]);
  const jp = parts('東京スカパラダイス Live');
  assert.ok(jp.length > 2);
  assert.equal(jp.map((p) => p.glue + p.text).join(''), '東京スカパラダイス Live');
});

test('text set as big as it goes: more lines when that\'s bigger, never out of its box, cut only when it can\'t fit', () => {
  const box = { w: 290, h: 116, max: 84, min: 20, lead: 0.94, lines: 3 };
  assert.deepEqual(fitText('SZA', box, measure), { size: 84, lines: ['SZA'] });
  assert.deepEqual(fitText('Phoebe Bridgers', box, measure), { size: 60, lines: ['Phoebe', 'Bridgers'] });
  for (const name of ['And You Will Know Us by the Trail of Dead', 'Supercalifragilisticexpialidocious', 'x'.repeat(400), '東京スカパラダイスオーケストラ']) {
    const { size, lines } = fitText(name, box, measure);
    assert.ok(size >= box.min && lines.length <= 3 && lines.length * size * box.lead <= box.h + 1, `${name}: ${size} on ${lines.length}`);
    for (const l of lines) assert.ok(measure(l, size).w <= box.w, l);
  }
  assert.match(fitText('x'.repeat(400), box, measure).lines[2], /x…$/);
  assert.equal(fitText('a b', { ...box, lines: 1, w: 13, min: 9, max: 9 }, measure).lines[0], 'a…', 'and says it was');
});

const BOX = { w: 352, h: 460, most: 31, min: 14, gap: 10, head: 150 };
const inside = (names: string[]) => {
  const l = lineup(names, BOX, measure);
  let y = 0;
  for (const line of l.lines) {
    assert.ok(line.y - line.size * 0.7 >= y - 0.01, 'a line under the one before');
    y = line.y;
    const last = line.names[line.names.length - 1];
    assert.ok(line.names[0].x >= -0.5 && last.x + measure(last.text, line.size, line.stretch).w <= BOX.w + 0.5, `${last.text} is inside`);
    assert.equal(line.dots.length, line.names.length - 1);
  }
  assert.ok(l.h <= BOX.h + 0.5 && Math.abs(l.h - y) < 0.01, `${l.h} high`);
  return l;
};

test('a festival\'s lineup: the headliner biggest, lines that fill the width and get smaller, whatever the names', () => {
  const names = Array.from({ length: 200 }, (_, i) => `ARTIST${'ABCDEFGH'.slice(0, i % 8)} ${i}`);
  const many = inside(names);
  const shown = many.lines.flatMap((l) => l.names.map((n) => n.text));
  assert.ok(shown.length >= 20 && shown.length <= 31, `${shown.length} names`);
  assert.equal(new Set(shown).size, shown.length, 'each once');
  const rest = many.lines.filter((l) => !l.head).map((l) => l.size);
  assert.ok(Math.min(...many.lines.filter((l) => l.head).map((l) => l.size)) > rest[0], 'the headliner biggest');
  assert.ok(rest.every((s, i) => s >= 12.5 && (!i || s <= rest[i - 1] * 1.09)), rest.join(' '));
  assert.ok(many.lines.filter((l) => !l.head).every((l) => l.names[0].x < 1), 'from edge to edge');
  // One artist, a few, a very long one that has to be cut, and none.
  assert.equal(inside(['MITSKI']).lines.length, 1);
  assert.deepEqual(inside(['THE WEAVERS', 'THE LOOMS', 'ADA\'S BAND']).lines.flatMap((l) => l.names.map((n) => n.text)).slice(-2), ['THE LOOMS', 'ADA\'S BAND']);
  assert.match(inside(['A', 'X'.repeat(120), 'B']).lines.flatMap((l) => l.names.map((n) => n.text)).join('|'), /X…/);
  assert.deepEqual(lineup([], BOX, measure), { lines: [], h: 0 });
});
