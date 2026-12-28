// Moving and Sleep, end to end: the real app over make_fixtures.media_corpus (20 days of steps in March 2025, three of
// them over 10,000 in Tokyo, and 15 nights), in UTC, off screen. Every ring, card and band opens the day or night it
// stands for; picking the year turns the months into days and back.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, launch, type Running, type Sandbox, sandbox, sandboxEnv } from './harness.ts';
import { PY } from '../python.ts';

let sb: Sandbox;
let run: Running;

before(async () => {
  sb = sandbox();
  execFileSync(PY, [path.join(DESKTOP, 'test/fixtures/make_fixtures.py'), 'media-corpus', sb.corpus]);
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_TZ: 'UTC' }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

// A record opened from the page, then closed.
async function opens(what: RegExp | string) {
  await run.page.locator('[data-testid=ask-record]', { hasText: what }).waitFor({ timeout: 30_000 });
  await run.page.keyboard.press('Escape');
  await run.page.locator('[data-testid=ask-record]').waitFor({ state: 'detached' });
}

test('moving and sleep: rings for every month and day, the biggest days, the week, and every night', async () => {
  const p = run.page;
  await p.click('[data-testid=nav-explore]');
  await p.locator('[data-testid=explore-card-movement]').click({ timeout: 60_000 });
  const page = p.locator('[data-testid=explore-movement]');
  await page.waitFor({ timeout: 60_000 });
  const text = await page.innerText();
  assert.match(text, /steps in all/);
  assert.match(await p.locator('[data-testid=movement-earth]').innerText(), /% of the way around the Earth/);

  // All years: a row of month rings for 2025, March the only month with steps.
  const rows = p.locator('[data-testid=movement-year-row]');
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.first().locator('button.mr-cell').count(), 1, 'one month with steps');
  assert.match(await rows.first().innerText(), /2025[\s\S]*km/);
  // Pointing at the ring says the month; clicking it opens the year, as days.
  // Again if the page moved under the pointer while it was still drawing.
  const tip = p.locator('.viz-tip', { hasText: 'Mar 2025' });
  for (let i = 0; i < 5 && !(await tip.isVisible()); i++) {
    await p.mouse.move(0, 0);
    await rows.first().locator('button.mr-cell').hover();
    await tip.waitFor({ timeout: 5_000 }).catch(() => {});
  }
  await tip.waitFor({ timeout: 5_000 });
  await rows.first().locator('button.mr-cell').click();
  assert.equal(await p.inputValue('[data-testid=movement-year]'), '2025');
  const days = p.locator('[data-testid=day-ring]');
  assert.equal(await days.count(), 20, 'a ring for every day with steps');
  assert.equal(await p.locator('[data-testid=day-ring] .act-ring.closed').count(), 3, 'three closed rings: the days in Tokyo');
  await p.locator('[data-testid=day-ring][data-day="2025-03-22"]').click();
  await opens('Health 2025-03-22');

  // The biggest days, biggest first, each opening its day.
  const big = p.locator('[data-testid=big-day]');
  assert.equal(await big.count(), 10);
  assert.match(await big.first().innerText(), /15,019\s+steps[\s\S]*Mar 22, 2025/);
  await big.first().click();
  await opens('Health 2025-03-22');

  // The week: seven rings, each with the night that began that day.
  assert.equal(await p.locator('[data-testid=movement-week] [data-testid=week-day]').count(), 7);
  assert.equal(await p.locator('[data-testid=movement-week] .week-sleep').count(), 7);

  // Sleep: the usual night on its dial, the longest night opening its record, and every night as a band.
  await p.locator('[data-testid=sleep-dial]').waitFor();
  assert.match(await p.locator('[data-testid=movement-night]').innerText(), /Bedtime\s+11:30 pm/);
  await p.click('[data-testid=movement-longest]');
  await opens('Slept');
  const bands = p.locator('[data-testid=sleep-band]');
  assert.equal(await bands.count(), 15, 'every night, not the nap');
  const b = (await bands.nth(4).boundingBox())!;
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.locator('.viz-tip', { hasText: 'Night of Mar 7, 2025' }).waitFor();
  assert.match(await p.locator('.viz-tip').innerText(), /1 am to 9 am/);
  await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await opens('Slept');

  // Back to all of them: the months again, the trips beside the week.
  await p.selectOption('[data-testid=movement-year]', 'all');
  await p.locator('[data-testid=movement-years]').waitFor();
  assert.equal(await p.locator('[data-testid=day-ring]').count(), 0);
  assert.match(await p.locator('[data-testid=movement-away]').innerText(), /At home[\s\S]*Away on trips/);
  // And to the year by its arrow, and back.
  await p.click('[data-testid=movement-year-prev]');
  assert.equal(await p.inputValue('[data-testid=movement-year]'), '2025');
  await p.selectOption('[data-testid=movement-year]', 'all');
  assert.doesNotMatch(await page.innerText(), /NaN|Invalid Date|undefined|Infinity/);
  assert.deepEqual(run.errors, []);
});
