import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bubbles, clockAt, conversationId, gapWords, ideasPage, initials, lastAt, NOW, said, selfGap, selfIdeas, selfPerson, selvesNote, VERBS, verbs, versionLabel, versionMark, versionNote, versionShort, versionsOf, type YConversation, type YIdea } from '../../src/shared/yourself.ts';

test('which you: now, then December 15 of each year whose December 15 has passed, newest first', () => {
  assert.deepEqual(versionsOf([2023, 2024, 2025, 2026], new Date(2026, 10, 18)), [NOW, '2025', '2024', '2023']);
  // On the day itself, after it has begun, that year's is there; the day before, it isn't.
  assert.deepEqual(versionsOf([2025, 2026], new Date(2026, 11, 15, 9)), [NOW, '2026', '2025']);
  assert.deepEqual(versionsOf([2025, 2026], new Date(2026, 11, 14, 23)), [NOW, '2025']);
  assert.deepEqual(versionsOf([], new Date(2026, 10, 18)), [NOW]);
});

test('a past you is named by its day in full, and says what it does not know', () => {
  assert.equal(versionLabel(NOW), 'You now');
  assert.equal(versionLabel('2025'), 'You on December 15, 2025');
  assert.equal(versionNote(NOW), null);
  assert.equal(versionNote('2019'), 'This is you on December 15, 2019. Nothing after that day is known: not in this chat, not in your library.');
  // On the slider: the year under its picture, and the year as it's said where there's no photo of you for it.
  assert.deepEqual([versionShort(NOW), versionShort('2019')], ['Now', '2019']);
  assert.deepEqual([versionMark(NOW), versionMark('2019')], ['', '\u201919']);
});

test('a past you\'s clock is this time of day on its December 15, and only moves forward', () => {
  const real = new Date(2026, 10, 18, 14, 5, 9);
  assert.equal(clockAt(NOW, real).getTime(), real.getTime());
  const then = clockAt('2024', real);
  assert.deepEqual([then.getFullYear(), then.getMonth(), then.getDate(), then.getHours(), then.getMinutes(), then.getSeconds()], [2024, 11, 15, 14, 5, 9]);
  // Past midnight in real life, the day stays the 15th: the clock edges on from the last time on it.
  const late = clockAt('2024', new Date(2026, 10, 18, 23, 59, 0)).toISOString();
  const next = clockAt('2024', new Date(2026, 10, 19, 0, 1, 0), late);
  assert.equal(next.getTime(), Date.parse(late) + 1000);
  assert.equal(next.getDate(), 15);
  // And never at or before the last time, for you now either.
  assert.equal(clockAt(NOW, real, real.toISOString()).getTime(), real.getTime() + 1000);
});

test('one conversation per person and you; a reply is a text a line', () => {
  assert.equal(conversationId('abc123', NOW), 'abc123-now');
  assert.notEqual(conversationId('abc123', '2024'), conversationId('abc123', '2025'));
  assert.equal(conversationId('../x', '20/24'), 'x-2024');
  assert.deepEqual(bubbles('7:30 friday!\n\n  booked a table \n'), ['7:30 friday!', 'booked a table']);
  const c = { since: '2026-01-01T00:00:00Z', turns: [] } as unknown as YConversation;
  assert.equal(lastAt(null), null);
  assert.equal(lastAt(c), '2026-01-01T00:00:00Z');
  assert.equal(lastAt({ ...c, turns: [{ at: '2026-01-01T00:05:00Z' }] } as unknown as YConversation), '2026-01-01T00:05:00Z');
});

test('ideas three at a time: Other Ideas shows the next three, and after the last, the first again', () => {
  const idea = (i: number): YIdea => ({ text: `idea ${i}`, why: 'Everyday prompt · People', kind: 'everyday' });
  const seven = Array.from({ length: 7 }, (_, i) => idea(i));
  const texts = (page: number) => ideasPage(seven, page).map((x) => x.text);
  assert.deepEqual(texts(0), ['idea 0', 'idea 1', 'idea 2']);
  assert.deepEqual(texts(1), ['idea 3', 'idea 4', 'idea 5']);
  assert.deepEqual(texts(2), ['idea 6']);
  assert.deepEqual(texts(3), texts(0));
  assert.deepEqual(ideasPage(seven.slice(0, 2), 5).map((x) => x.text), ['idea 0', 'idea 1'], 'two: always both');
  assert.deepEqual(ideasPage([], 0), []);
});

test('another you: someone to text, named by its day, said in a sentence by its year, and how far it is', () => {
  const p = selfPerson('2021');
  assert.deepEqual([p.id, p.name, p.source, p.app, p.self], ['self-2021', 'You on December 15, 2021', 'self', 'Another you', '2021']);
  assert.equal(conversationId(p.id, NOW), 'self-2021-now');
  assert.deepEqual([said(p), said(selfPerson(NOW)), said({ ...p, self: undefined, name: 'Grace Hopper' })], ['you from 2021', 'you now', 'Grace Hopper']);
  // The gap as the model is told it (desktop/py/selves.py gap(), the same cases as its test).
  const d = (y: number, m: number, day: number) => new Date(y, m - 1, day, 14);
  assert.deepEqual([
    gapWords(d(2021, 12, 15), d(2025, 12, 15)), gapWords(d(2021, 12, 15), d(2022, 12, 15)), gapWords(d(2021, 12, 15), d(2026, 12, 10)),
    gapWords(d(2025, 12, 15), d(2026, 12, 10)), gapWords(d(2025, 12, 15), d(2026, 6, 1)), gapWords(d(2021, 12, 15), d(2023, 3, 1)), gapWords(d(2026, 12, 10), d(2021, 12, 15)),
  ], ['four years', 'a year', 'almost five years', 'almost a year', 'five months', 'over a year', 'almost five years']);
  const now = new Date(2026, 11, 10, 15);
  assert.deepEqual([selfGap(NOW, '2021', now), selfGap('2021', NOW, now), selfGap('2025', '2024', now)], ['Almost five years earlier', 'Almost five years later', 'A year earlier']);
  assert.equal(selvesNote(NOW, '2021'), 'You now and you on December 15, 2021. Each knows their life only up to their own day, and what the other tells them.');
});

test('ideas for another you to bring up: from before, what came since; from after, what is now', () => {
  const now = new Date(2026, 11, 10, 15);
  const before = selfIdeas(NOW, '2021', now);
  const after = selfIdeas('2021', NOW, now);
  assert.equal(before[0].text, 'So how did it all turn out?');
  assert.equal(after[0].text, 'What are you worried about right now?');
  assert.ok([...before, ...after].every((x) => x.kind === 'self' && x.why === 'Almost five years between you'));
  assert.equal(before.length, 6);
});

test('initials, as Contacts draws someone with no photo: first and last words that start with a letter', () => {
  assert.equal(initials('Grace Hopper'), 'GH');
  assert.equal(initials('Grace Brewster Murray Hopper'), 'GH');
  assert.equal(initials('alan'), 'A');
  assert.equal(initials('Émile Zola'), 'ÉZ');
  assert.equal(initials('Ada (work) 2'), 'A');
  assert.equal(initials('+1 (555) 010-0199'), '', 'a number: the outline of a person instead');
  assert.equal(initials('  '), '');
});

test('what\'s said while a text is written: every word once, in an order of its own, none twice in the list', () => {
  assert.equal(new Set(VERBS).size, VERBS.length);
  assert.deepEqual(verbs().sort(), [...VERBS].sort());
  assert.notDeepEqual(verbs(() => 0), VERBS);
  assert.ok(VERBS.every((v) => v.length <= 20), 'short enough for the line in a narrow window');
});
