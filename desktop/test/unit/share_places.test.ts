// Places and Trips' share pictures (shared/share_places.ts): what a place may be called, the postcard's lines, the days
// of a trip, where you were in some years, the map's pins and names, and the passport's stamps, from one country to sixty.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PassportStamp, Places } from '../../src/shared/explore.ts';
import { beenIn, cardLines, cardNames, cardShots, cityName, dateForm, dayShots, layStamps, mapPins, pickDays, pinNames, placeYears, spreadFrom, stampText } from '../../src/shared/share_places.ts';

test('a place is a city: a street, an address or a number is no name for a picture', () => {
  assert.equal(cityName('Kyoto'), 'Kyoto');
  assert.equal(cityName(' São Paulo '), 'São Paulo');
  assert.equal(cityName('St. Louis'), 'St. Louis');
  for (const p of ['12 Example Street', 'Example Street', 'Sample Ave', 'Pine Rd.', 'Highway 1', '94110', '', null, undefined]) assert.equal(cityName(p), null, String(p));
});

test('the postcard says the trip\'s two places, or its one, on two lines when it\'s long; or its country', () => {
  const t = (places: string[], countries = ['Portugal']) => ({ places, countries });
  assert.deepEqual(cardNames(t(['Porto', 'Lisbon', 'Faro'])), ['Porto', 'Lisbon']);
  assert.deepEqual(cardLines(t(['Porto', 'Lisbon', 'Faro'])), ['Porto', 'Lisbon']);
  assert.deepEqual(cardLines(t(['12 Example Street', 'Lisbon'])), ['Lisbon'], 'never the street');
  assert.deepEqual(cardLines(t(['New York'])), ['New York'], 'short enough for one line');
  assert.deepEqual(cardLines(t(['San Francisco'])), ['San', 'Francisco']);
  assert.deepEqual(cardLines(t(['San Cristóbal de las Casas'])), ['San Cristóbal', 'de las Casas'], 'as even as they come');
  assert.deepEqual(cardLines(t([], ['France', 'Italy'])), ['France', 'Italy']);
  assert.deepEqual(cardLines(t([], [])), ['Away']);
});

const day = (n: number, place: string | null, ids = [n * 10, n * 10 + 1, n * 10 + 2]) => ({ n, date: `2025-05-${String(n).padStart(2, '0')}`, stops: [{ place, ids }] });

test('the days on the road: the first, the last, each new place\'s first, then spread over the trip', () => {
  const short = [day(1, 'Porto'), day(2, 'Porto')];
  assert.deepEqual(pickDays(short, 6), short);
  const long = Array.from({ length: 14 }, (_, i) => day(i + 1, i < 10 ? 'Porto' : 'Lisbon'));
  const got = pickDays(long, 6).map((d) => d.n);
  assert.equal(got.length, 6);
  assert.deepEqual([got[0], got[got.length - 1]], [1, 14]);
  assert.ok(got.includes(11), 'the day it moved on');
  assert.deepEqual([...got].sort((a, b) => a - b), got, 'in order');
  assert.ok(Math.max(...got.slice(1).map((n, i) => n - got[i])) <= 5, 'no long gap');
  // More new places than days to show: never more than asked.
  assert.equal(pickDays(Array.from({ length: 20 }, (_, i) => day(i + 1, `Town ${i}`)), 6).length, 6);
});

test('a day\'s photos: from its longest stop, the middle one first, each once', () => {
  const d = { n: 1, date: '2025-05-01', stops: [{ place: 'Porto', ids: [1] }, { place: 'Lisbon', ids: [2, 3, 4, 5, 6] }] };
  assert.deepEqual(dayShots(d, 3)[0], { id: 4, place: 'Lisbon' });
  assert.equal(new Set(dayShots(d, 5).map((s) => s.id)).size, 5);
  assert.deepEqual(dayShots({ ...d, stops: [{ place: '12 Example Street', ids: [9] }] }, 3), [{ id: 9, place: null }]);
  assert.deepEqual(dayShots({ ...d, stops: [] }, 3), []);
  assert.deepEqual(spreadFrom([1, 2], 12), [1, 2]);
  assert.equal(new Set(spreadFrom(Array.from({ length: 40 }, (_, i) => i), 12)).size, 12);
});

test('the postcard\'s photos: each line\'s from its own city, or one lot for the card when a city has none', () => {
  const days = [day(1, 'Porto', [1, 2, 3]), day(2, 'Lisbon', [4, 5]), day(3, 'Porto', [6]), day(4, null, [7])];
  const t = { places: ['Porto', 'Lisbon'], countries: ['Portugal'], photo_ids: [1, 2, 3, 4, 5, 6, 7], sample: [1] };
  const [porto, lisbon] = cardShots(t, days, () => true, 12);
  assert.deepEqual([[...porto].sort(), [...lisbon].sort()], [[1, 2, 3, 6], [4, 5]]);
  assert.equal(cardShots(t, days, () => true, 2)[0].length, 2, 'so many at most');
  // Lisbon's photos have no picture on this Mac: one photo behind both.
  assert.deepEqual(cardShots(t, days, (id) => id !== 4 && id !== 5, 12).map((x) => [...x].sort()), [[1, 2, 3, 6, 7]]);
  assert.equal(cardShots({ ...t, places: ['Porto'] }, days, () => true, 12).length, 1, 'one city, one photo, on two lines or not');
  assert.deepEqual(cardShots(t, days, () => false, 12), [], 'none: the map');
  assert.deepEqual(cardShots({ ...t, photo_ids: [], places: ['Porto'] }, [], () => true, 12), [[1]], 'an older answer has only a few');
});

const point = (place: string | null, lat: number, lon: number, years: Record<string, number>) => {
  const ys = Object.keys(years).sort();
  return { lat, lon, place, years, photos: Object.values(years).reduce((a, b) => a + b, 0), days: 1, first: `${ys[0]}-03-01`, last: `${ys[ys.length - 1]}-03-01`, rowid: 1, sample: [] };
};
const stamp = (country: string, first: string, years: string[]) => ({ country, first, years, last: first, rowid: 1, photos: 1, days: 1, sample: [], places: [], trips: 0 }) as unknown as PassportStamp;

test('where you were in some years: the spots, the stamps and their dates, the trips over new year', () => {
  const d = {
    points: [point('Chicago', 41.9, -87.6, { 2021: 5, 2024: 50 }), point('Oslo', 59.9, 10.7, { 2024: 9 }), point('12 Example Street', 41.8, -87.7, { 2021: 3 })],
    trips: [{ start: '2023-12-28', end: '2024-01-03' }, { start: '2021-05-01', end: '2021-05-04' }],
  } as unknown as Places;
  const stamps = [stamp('United States', '2021-03-01', ['2021', '2024']), stamp('Norway', '2024-06-10', ['2024'])];
  assert.deepEqual(placeYears(d), ['2021', '2022', '2023', '2024'], 'none skipped');
  const all = beenIn(d, stamps, placeYears(d));
  assert.deepEqual([all.places, all.trips, all.stamps.length], [3, 2, 2]);
  assert.deepEqual(all.spots.map((s) => s.place), ['Chicago', 'Oslo', null], 'the most photos first, and no address');
  const later = beenIn(d, stamps, ['2024']);
  assert.deepEqual([later.places, later.trips], [2, 1]);
  assert.deepEqual(later.stamps.map((s) => s.when), ['2024', '2024-06-10'], 'the year for one you\'d been to before');
  assert.deepEqual(beenIn(d, stamps, ['2022']).spots, []);
  assert.deepEqual(beenIn(d, stamps, []), { spots: [], stamps: [], trips: 0, places: 0 });
});

test('the map: near spots are one pin, and names cover no pin, no other name, and stay on the picture', () => {
  const pins = mapPins([{ x: 100, y: 100, n: 5, name: 'Small' }, { x: 102, y: 101, n: 500, name: 'Big' }, { x: 200, y: 100, n: 20, name: 'Far' }], 6);
  assert.deepEqual(pins.map((p) => [p.name, p.n]), [['Big', 505], ['Far', 20]]);
  assert.equal(pins[0].r, 13);
  assert.ok(pins[1].r > 3 && pins[1].r < 13);
  // A crowd of forty: whatever is named is legible.
  const crowd = mapPins(Array.from({ length: 40 }, (_, i) => ({ x: 60 + ((i * 53) % 400), y: 140 + ((i * 97) % 320), n: 100 - i, name: `Some long town ${i}` })), 6);
  const frame = { x0: 14, y0: 118, x1: 526, y1: 486 }, width = (s: string) => s.length * 6.4;
  const names = pinNames(crowd, frame, width, 12, 11.5);
  assert.ok(names.length > 3 && names.length <= 12);
  const boxes = names.map((l) => {
    const w = width(l.name), x0 = l.anchor === 'start' ? l.x : l.anchor === 'end' ? l.x - w : l.x - w / 2;
    return { x0, x1: x0 + w, y0: l.y - 9, y1: l.y + 3 };
  });
  boxes.forEach((b, i) => {
    assert.ok(b.x0 >= frame.x0 && b.x1 <= frame.x1 && b.y0 >= frame.y0 && b.y1 <= frame.y1, `${names[i].name} is on the picture`);
    for (const c of boxes.slice(i + 1)) assert.ok(b.x1 <= c.x0 || c.x1 <= b.x0 || b.y1 <= c.y0 || c.y1 <= b.y0, 'no name on another');
    for (const p of crowd) if (p.name !== names[i].name) assert.ok(p.x + p.r <= b.x0 || p.x - p.r >= b.x1 || p.y + p.r <= b.y0 || p.y - p.r >= b.y1, 'no name on a pin');
  });
  // A line drawn to the right of a pin: its name goes to the left.
  const alone = [{ x: 200, y: 200, r: 5, n: 1, name: 'Oslo' }], line = Array.from({ length: 40 }, (_, i) => ({ x: 200 + i * 3, y: 200 }));
  assert.equal(pinNames(alone, frame, width, 12)[0].anchor, 'start');
  assert.equal(pinNames(alone, frame, width, 12, 11.5, line)[0].anchor, 'end');
  assert.deepEqual(pinNames([{ x: 200, y: 200, r: 5, n: 1, name: null }], frame, width, 12), [], 'a spot without a name goes without');
});

test('the passport: from one country to sixty, every stamp on the page and none on another', () => {
  const W = 376, H = 398, ratio = 1.24;
  const rand = (i: number, what: number) => ((i * 7919 + what * 104729) % 997) / 997;
  for (let n = 1; n <= 60; n++) {
    const at = layStamps(n, W, H, ratio, 190, rand);
    assert.equal(at.length, n);
    // Each stamp's corners, turned.
    const boxes = at.map((s) => {
      const a = (Math.abs(s.turn) * Math.PI) / 180, w = s.w, h = s.w / ratio;
      const bw = w * Math.cos(a) + h * Math.sin(a), bh = h * Math.cos(a) + w * Math.sin(a);
      return { x0: s.x - bw / 2, x1: s.x + bw / 2, y0: s.y - bh / 2, y1: s.y + bh / 2 };
    });
    boxes.forEach((b, i) => {
      assert.ok(b.x0 >= -0.01 && b.x1 <= W + 0.01 && b.y0 >= -0.01 && b.y1 <= H + 0.01, `${n} countries: stamp ${i} is on the page`);
      for (const c of boxes.slice(i + 1)) assert.ok(b.x1 <= c.x0 + 0.01 || c.x1 <= b.x0 + 0.01 || b.y1 <= c.y0 + 0.01 || c.y1 <= b.y0 + 0.01, `${n} countries: no stamp on another`);
    });
    assert.ok(at.every((s) => s.w > 42), `${n} countries: big enough to read`);
  }
  assert.deepEqual(layStamps(0, W, H, ratio, 190, rand), []);
});

test('the passport\'s dates are all written one way: the fullest that fits on every stamp', () => {
  assert.equal(dateForm([[true, true], [true, true], [true, true]]), 0, 'the day');
  assert.equal(dateForm([[true, false], [true, true], [true, true]]), 1, 'the month, for one with no room for the day');
  assert.equal(dateForm([[false, true, false], [false, true, false], [true, true, false]]), 2, 'the year, when that\'s all one has');
  assert.equal(dateForm([[true, false], [true, false], [true, false]]), 0, 'one with no room for any goes without, and doesn\'t shorten the rest');
});

test('what a stamp says: all of it when it\'s big, its name at least when it\'s small, never past its edge', () => {
  const width = (s: string, px: number, _weight: number, wdth: number, spacing: number) => s.length * px * (0.36 + 0.36 * (wdth / 100) + spacing); // about as wide as capitals are
  const say = (shape: string, w: number, name: string) => {
    const k = w / 136, h = w * 0.74;
    return { h, t: stampText({ shape, w, h, inset: k < 0.66 ? 3.4 : 5 + 4 * k }, k, name, k > 0.72 ? 'ARRIVED' : null, 'MAR 27, 2025', width) };
  };
  const big = say('rect', 170, 'FRANCE').t;
  assert.deepEqual([big.top, big.lines.map((l) => l.text), big.date], ['ARRIVED', ['FRANCE'], 'MAR 27, 2025']);
  assert.deepEqual(say('rect', 120, 'BOSNIA AND HERZEGOVINA').t.lines.map((l) => l.text), ['BOSNIA AND', 'HERZEGOVINA']);
  for (const shape of ['rect', 'oval', 'round']) {
    for (const name of ['PERU', 'NEW ZEALAND', 'SWITZERLAND', 'SAINT VINCENT AND THE GRENADINES']) {
      for (let w = 48; w <= 190; w += 6) {
        const { t, h } = say(shape, w, name);
        const tall = (t.top ? t.small * 1.15 : 0) + t.flag * 1.2 + t.lines.length * t.px * 1.1 + (t.date ? t.small * 1.2 : 0);
        assert.ok(tall <= h, `${name} fits a ${w} pt ${shape} stamp`);
        assert.ok(t.px >= 9 && t.small >= 9, 'nothing under nine points');
        for (const l of t.lines) assert.ok(width(l.text, t.px, 800, l.wdth, 0) <= w, `${l.text} inside a ${w} pt ${shape} stamp`);
        assert.ok(t.flag > 0 || t.lines.length, 'never a stamp with nothing on it');
      }
    }
  }
});
