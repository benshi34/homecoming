// Curiosity and What You Made, end to end: the real app over a made-up corpus (make_fixtures.making_corpus) in UTC.
// Every control on both pages, back and forth: years, the year's words, kinds of questions, rabbit holes, the run-up
// to a trip, the tabs of what you made; each opens the record it rests on.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, launch, type Running, type Sandbox, sandbox, sandboxEnv, shot } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;

before(async () => {
  sb = sandbox();
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'making-corpus', sb.corpus]);
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC' }));
  // With Reduce Motion numbers land at once, the search field shows each search whole and nothing floats.
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await run.page.click('[data-testid=nav-explore]');
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

const card = (id: string) => run.page.locator(`[data-testid=explore-card-${id}]`);
async function openCard(id: string) {
  await card(id).click({ timeout: 120_000 });
  await run.page.locator(`[data-testid=explore-${id}]`).waitFor({ timeout: 120_000 });
}
async function openedRecord(p = run.page) {
  await p.locator('[data-testid=ask-record]').waitFor();
  await p.keyboard.press('Escape');
  await p.locator('[data-testid=ask-record]').waitFor({ state: 'detached' });
}

test('curiosity: the year\'s words, questions, rabbit holes, the run-up to a trip, and when', async () => {
  const p = run.page;
  await openCard('curiosity');
  const page = p.locator('[data-testid=explore-curiosity]');
  assert.match(await page.innerText(), /70\s+searches/);
  // The search field types the year's own searches; a click opens the one showing.
  const typing = p.locator('[data-testid=curiosity-typing]');
  await typing.filter({ hasText: /\w/ }).waitFor();
  await typing.click();
  await openedRecord();

  // 2025, and 2024, and back: each year's own words, one set of bubbles at a time.
  const words = () => p.locator('[data-testid=curiosity-bubbles] .cu-bubble').evaluateAll((els) => els.map((e) => e.getAttribute('data-word')));
  for (const [y, w] of [['2025', 'tokyo'], ['2024', 'knitting'], ['2025', 'tokyo']] as const) {
    await p.selectOption('[data-testid=curiosity-year]', y);
    await p.locator('[data-testid=curiosity-topics] h3', { hasText: y }).waitFor();
    await p.locator(`[data-testid=curiosity-bubbles] .cu-bubble[data-word="${w}"]`).waitFor();
    assert.ok((await words()).includes(w), `${w} in ${y}`);
    assert.equal(await p.locator('[data-testid=curiosity-bubbles]').count(), 1);
    // Its words are inside their bubbles, not over the ones next to them.
    const out = await p.locator('[data-testid=curiosity-bubbles] .cu-bubble').evaluateAll((els) => els.flatMap((e) => {
      const room = 2 * (e.querySelector('circle') as SVGCircleElement).r.baseVal.value;
      return [...e.querySelectorAll('tspan')].filter((t) => t.getComputedTextLength() > room).map((t) => `${t.textContent}: ${Math.round(t.getComputedTextLength())} in ${Math.round(room)}`);
    }));
    assert.deepEqual(out, []);
  }
  // A bubble picked shows its months and its searches; one of them opens.
  await p.locator('[data-testid=curiosity-bubbles] .cu-bubble[data-word=tokyo]').click();
  const topic = p.locator('[data-testid=curiosity-topic]');
  assert.match(await topic.innerText(), /tokyo\s+8 searches in 2025, most in March/);
  await topic.locator('.link-row', { hasText: 'tokyo food markets' }).click();
  await openedRecord();

  // Questions by how they start, and back to all of them.
  const questions = p.locator('[data-testid=question]');
  assert.equal(await questions.count(), 14);
  await p.click('[data-testid=ask-why]');
  assert.deepEqual((await questions.allInnerTexts()).sort(), ['why do cats purr', 'why is my sourdough starter flat', 'why is the sky blue']);
  await p.click('[data-testid=ask-yes-no]');
  assert.deepEqual((await questions.allInnerTexts()).sort(), ['can dogs eat rice', 'is it going to rain', 'is the tokyo jr pass worth it']);
  await p.click('[data-testid=ask-all]');
  assert.equal(await questions.count(), 14);
  await questions.first().click();
  await openedRecord();

  // The rabbit hole: five searches about the starter, what each added in bold.
  assert.equal(await p.locator('[data-testid=hole]').count(), 1);
  const chain = p.locator('[data-testid=hole-chain]');
  assert.match(await chain.innerText(), /Apr 12, 2025[\s\S]*5 searches in 22 minutes/);
  assert.equal(await chain.locator('li').count(), 5);
  assert.deepEqual(await chain.locator('li').nth(1).locator('b').allInnerTexts(), ['feeding', 'schedule']);
  await chain.locator('li button').last().click();
  await openedRecord();

  // Before the trip to Tokyo: a light for each search, closer to the plane nearer the day.
  const runway = p.locator('[data-testid=runway]');
  assert.equal(await runway.count(), 1);
  assert.match(await runway.innerText(), /Shinjuku[\s\S]*8 searches/);
  await runway.locator('.cu-light').last().hover();
  assert.match(await runway.locator('.cu-runway-foot').innerText(), /12 days before\s+tokyo food markets/);
  await runway.locator('.cu-light').last().click();
  await openedRecord();

  // Again and again, first to last; the clock; every month, where a click picks the year.
  assert.match(await p.locator('[data-testid=curiosity-again]').innerText(), /weather\s+8×[\s\S]*Corner Bakery\s+2×/);
  await p.locator('[data-testid=curiosity-clock]').hover();
  assert.match(await p.locator('[data-testid=curiosity-clock]').innerText(), /your busiest hour/);
  await p.locator('[data-testid=curiosity-river] [data-year="2024"] text').click();
  await p.waitForFunction((y) => document.querySelector<HTMLSelectElement>('[data-testid=curiosity-year]')?.value === y, '2024');
  assert.equal(await p.locator('[data-testid=hole]').count(), 0);
  assert.match(await p.locator('[data-testid=curiosity-holes]').innerText(), /No runs of searches/);
  await shot(p, 'explore-curiosity');
  assert.deepEqual(run.errors, []);
  await p.click('[data-testid=explore-back]');
});

test('what you made: a calendar by kind, projects, a shelf of writing, AI by app, every year', async () => {
  const p = run.page;
  await p.click('[data-testid=nav-explore]'); // home, whatever page the last test left open
  await p.locator('[data-testid=explore-home]').waitFor();
  await openCard('made');
  const page = p.locator('[data-testid=explore-made]');
  await p.selectOption('[data-testid=made-year]', '2025');
  // Everything: each part there, the days colored by what you made most.
  for (const id of ['made-projects-panel', 'made-writing-panel', 'made-ai-panel', 'made-years']) assert.equal(await p.locator(`[data-testid=${id}]`).count(), 1, id);
  await p.locator('[data-testid=calendar] rect.day-link[data-day="2025-07-01"]').waitFor();

  // Code: its projects only, the engine once though it was in two folders.
  await p.click('[data-testid=made-code]');
  assert.match(await page.innerText(), /Days in 2025\s+7[\s\S]*with commits/);
  assert.equal(await p.locator('[data-testid=made-writing-panel]').count(), 0);
  assert.deepEqual((await p.locator('[data-testid=project] .made-proj-name').allInnerTexts()).map((s) => s.trim()), ['loom', 'engine']);
  assert.match(await p.locator('[data-testid=project]').nth(1).innerText(), /engine\s+6/);
  await p.locator('[data-testid=project]').first().click();
  await openedRecord();

  // Writing: every piece of 2025 on the shelf; the longest named until another is pointed at.
  await p.click('[data-testid=made-writing]');
  assert.equal(await p.locator('[data-testid=made-projects-panel]').count(), 0);
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=sheet]').length === 4);
  assert.match(await p.locator('[data-testid=writing-shelf]').innerText(), /1,383\s+words in 4 pieces/);
  assert.match(await p.locator('[data-testid=sheet-card]').innerText(), /Longest: On weaving[\s\S]*1,200 words · Notes/);
  await p.locator('[data-testid=sheet]').last().hover();
  assert.match(await p.locator('[data-testid=sheet-card]').innerText(), /Engine notes\.docx[\s\S]*Documents/);
  await p.locator('[data-testid=sheet]').last().click();
  await openedRecord();

  // AI: by app.
  await p.click('[data-testid=made-ai]');
  assert.match(await p.locator('[data-testid=ai-apps]').innerText(), /ChatGPT\s+2\s+67%[\s\S]*Codex\s+1\s+33%/);

  // Back to everything; a year picked from its bar, then back again, the shelf following.
  await p.click('[data-testid=made-all]');
  await p.locator('[data-testid=made-years] [data-year="2024"]').click();
  await p.waitForFunction((y) => document.querySelector<HTMLSelectElement>('[data-testid=made-year]')?.value === y, '2024');
  assert.equal(await p.locator('[data-testid=sheet]').count(), 1);
  assert.equal(await p.locator('[data-testid=made-ai-panel]').count(), 0, 'no AI in 2024');
  await p.locator('[data-testid=made-years] [data-year="2025"]').click();
  assert.equal(await p.locator('[data-testid=sheet]').count(), 4);
  // A day opens in Your Stream.
  await p.locator('[data-testid=calendar] rect[data-day="2025-07-01"]').click();
  await p.locator('[data-testid=explore-stream]').waitFor();
  await p.click('[data-testid=explore-back]');
  await page.waitFor();
  await shot(p, 'explore-made');
  assert.deepEqual(run.errors, []);
});
