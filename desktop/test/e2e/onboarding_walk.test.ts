// The first ten minutes, as a new person has them: nothing is read (so macOS asks nothing) before the pages that say
// why, what comes home meanwhile is one moment at the end, and what's missing (Full Disk Access, an AI, room on the
// disk) is said, with a way to it, on the last page and then on Home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { act, DESKTOP, find, launch, leftSetup, pastIphone, pastWelcome, skipTutorial, type Running, type Sandbox, sandbox, sandboxEnv, shot, snap, until } from './harness.ts';

const step = (p: Running['page'], id: string) => p.locator(`[data-testid=assistant][data-step=${id}]`).waitFor({ timeout: 30_000 });
// This Mac's free space, as the app sees it: read from a file, so the test host's own doesn't matter and can be changed.
function freeSpace(sb: Sandbox, bytes: number): { env: Record<string, string>; set(n: number): void } {
  const file = path.join(sb.root, 'free.txt');
  const set = (n: number) => fs.writeFileSync(file, String(n));
  set(bytes);
  const mods = path.join(sb.root, 'mods');
  fs.mkdirSync(mods);
  fs.writeFileSync(path.join(mods, 'sitecustomize.py'), `import shutil\nfrom pathlib import Path\nreal_usage = shutil.disk_usage\nshutil.disk_usage = lambda p: real_usage(p)._replace(free=int(Path(${JSON.stringify(file)}).read_text()))\n`);
  return { env: { PYTHONPATH: mods }, set };
}
const cont = (p: Running['page']) => p.locator('button[data-action=assistant-continue]').click();

describe('no Full Disk Access, and no AI on this Mac', () => {
  let sb: Sandbox;
  let run: Running;
  before(async () => {
    sb = sandbox();
    fs.chmodSync(path.join(sb.home, 'Library/Messages'), 0);
    run = await launch(sandboxEnv(sb, { ...freeSpace(sb, 200e9).env, UMP_CLAUDE_CMD: 'none', UMP_CODEX_CMD: 'none' }), { assistant: true });
  });
  after(async () => {
    await run?.close();
    sb?.cleanup();
  });
  // Every celebration shown, however briefly.
  const watch = () => run.page.evaluate(() => {
    const w = window as unknown as { seen: string[] };
    w.seen = [];
    let last: Element | null = null;
    setInterval(() => {
      const el = document.querySelector('[data-testid=celebration]');
      if (el && el !== last) w.seen.push((el as HTMLElement).innerText);
      last = el;
    }, 50);
  });
  const seen = () => run.page.evaluate(() => (window as unknown as { seen: string[] }).seen);

  test('Welcome and Access come before the first read; Return goes on', async () => {
    const p = run.page;
    await watch();
    await until(p, 'this Mac checked', (x) => !!x.probeTime);
    const quiet = async (where: string) => {
      await p.waitForTimeout(1500);
      const s = await snap(p);
      assert.equal(s.jobs.length, 0, `nothing read on ${where}`);
      assert.ok(!s.sources.some((v) => v.ranAt), `nothing read on ${where}`);
    };
    await quiet('Welcome');
    await p.keyboard.press('Enter');
    await p.locator('.tour').waitFor();
    await quiet('Welcome, its demos');
    await p.keyboard.press('Enter');
    await step(p, 'access');
    await quiet('Access');
  });

  const access = (on: boolean) => fs.chmodSync(path.join(sb.home, 'Library/Messages'), on ? 0o755 : 0);

  test('Access: no way on without it; still off after a check offers Quit & Reopen', async () => {
    const p = run.page;
    assert.equal(await p.locator('[data-testid=fda-reopen]').count(), 0, 'not before a check');
    await p.locator('button[data-action=recheck]').click();
    await p.locator('[data-testid=fda-reopen] button[data-action=relaunch]').click();
    const log = path.join(sb.userData, 'opened.txt');
    for (let i = 0; i < 40 && !fs.existsSync(log); i++) await p.waitForTimeout(100);
    assert.match(fs.readFileSync(log, 'utf8'), /^relaunch$/m);
    await shot(p, 'onboarding-access-still-off');
    assert.ok(await p.locator('button[data-action=assistant-continue]').isDisabled(), 'nor a way round it');
    assert.equal(await p.locator('.footer-bar button').count(), 2, 'Back, and Continue, off');
    access(true);
    await p.locator('button[data-action=recheck]').click();
    await p.locator('button[data-action=assistant-continue]', { hasText: 'Continue' }).click();
    await pastIphone(p);
    await step(p, 'identity');
  });

  test('it\'s read from the next page on, and what comes home waits for the last one, as one moment', async () => {
    const p = run.page;
    await until(p, 'read', (x) => ['ai_coding', 'git_commits', 'documents'].every((id) => find(x, id).section === 'done') && !x.jobs.length, 120_000);
    await p.waitForTimeout(1500);
    assert.deepEqual(await seen(), [], 'nothing over the pages');
    assert.deepEqual((await p.locator('[data-testid=toasts] .toast').allInnerTexts()).filter((t) => !/^Full Disk Access is still off/.test(t)), [], 'nor said: only the check asked for');
    await until(p, 'who you are found', (x) => x.identityCandidatesReady);
    await cont(p);
    await step(p, 'ai');
    // None installed: one is suggested, with how to get it, and it can wait.
    await p.locator('[data-testid^=ai-provider-]').first().waitFor();
    await shot(p, 'onboarding-ai-none');
    // Turned off again meanwhile, in System Settings.
    access(false);
    await act(p, 'fda', 'recheck');
    await until(p, 'off again', (x) => find(x, 'fda').section === 'todo');
    await p.locator('button[data-action=ai-not-now]').click();
    await step(p, 'done');
    await p.locator('[data-testid=celebration]').waitFor({ timeout: 10_000 });
    await p.locator('[data-testid=celebration]').waitFor({ state: 'detached', timeout: 15_000 });
    assert.equal((await seen()).length, 1, (await seen()).join(' / '));
    assert.doesNotMatch((await seen())[0], /\d+ of \d+/, 'no count of what wasn\'t asked about yet');
  });

  test('the last page: what\'s missing, a click from its page; nothing about an AI that was turned down', async () => {
    const p = run.page;
    assert.equal(await p.locator('.hero h1').innerText(), 'You\'re set up', 'not "This Mac is in your library"');
    const needs = p.locator('[data-testid=done-needs]');
    assert.match(await needs.innerText(), /Allow Full Disk Access\s+Messages, .*can't be read without it/);
    assert.equal(await needs.locator('[data-testid=done-ai]').count(), 0);
    await shot(p, 'onboarding-done-needs');
    await needs.locator('[data-testid=done-fda]').click();
    await step(p, 'access');
    assert.match(await p.locator('[data-testid=fda-status]').innerText(), /It can go off after an update/);
    access(true);
    await p.locator('button[data-action=recheck]').click();
    await p.locator('button[data-action=assistant-continue]', { hasText: 'Continue' }).click();
    await pastIphone(p);
    await step(p, 'identity');
    await cont(p);
    await step(p, 'ai');
    await p.locator('button[data-action=ai-not-now]').click();
    await step(p, 'done');
    assert.equal((await seen()).length, 1, 'celebrated once');
    await p.locator('button[data-action=assistant-continue]', { hasText: 'Continue' }).click();
    await p.locator('[data-testid=nav-home][aria-current=page]').waitFor();
    await skipTutorial(p);
  });

  test('Home: Full Disk Access first when it goes off, until it\'s on; Explore\'s card is never blank', async () => {
    const p = run.page;
    access(false);
    await act(p, 'fda', 'recheck');
    await p.locator('[data-testid=nav-home]').click();
    const fda = p.locator('[data-testid=home-fda]');
    assert.match(await fda.innerText(), /Full Disk Access is off\s+Messages, .*can’t be read without it/);
    await p.locator('[data-testid=home-explore] [data-testid=home-has]').waitFor();
    await p.locator('[data-testid=home-explore] button[data-action=home-explore]').waitFor();
    await shot(p, 'onboarding-home-fda');
    await fda.locator('button[data-action=home-allow-fda]').click();
    await p.locator('[data-testid=detail][data-source=fda]').waitFor();
    access(true);
    await p.locator('[data-testid=detail][data-source=fda] button[data-action=recheck]').click();
    await until(p, 'on', (x) => find(x, 'fda').section === 'done');
    await p.locator('[data-testid=nav-home]').click();
    await p.locator('[data-testid=home-explore]').waitFor();
    await fda.waitFor({ state: 'detached', timeout: 10_000 });
    assert.deepEqual(run.errors, []);
  });
});

test('a nearly full disk: said where it matters, and once there\'s room the library shows by itself', async () => {
  const sb = sandbox();
  const free = freeSpace(sb, 3.2e9);
  const run = await launch(sandboxEnv(sb, { ...free.env, UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py') }), { assistant: true });
  try {
    const p = run.page;
    await until(p, 'checked', (x) => !!x.probeTime);
    await pastWelcome(p);
    await step(p, 'access');
    await cont(p);
    await step(p, 'library');
    assert.equal(await p.locator('.hero h1').innerText(), 'Room for your library');
    assert.equal(await p.locator('[data-testid^=check-]').count(), 1, 'only what\'s wrong');
    await cont(p);
    await pastIphone(p);
    await step(p, 'identity');
    await cont(p);
    await step(p, 'ai');
    await p.locator('button[data-action=ai-not-now]').click();
    await step(p, 'done');
    await until(p, 'read, with no room to show it', (x) => find(x, 'ai_coding').section === 'done' && !x.jobs.length && !!find(x, 'disk_space').needsYou, 120_000);
    await p.locator('[data-testid=done-room]', { hasText: 'Make room on this Mac' }).waitFor();
    assert.equal(fs.existsSync(path.join(sb.corpus, 'corpus.db')), false);
    await shot(p, 'onboarding-done-room');
    await p.locator('button[data-action=assistant-continue]', { hasText: 'Open Home' }).click();
    const room = p.locator('[data-testid=home-room]');
    await room.waitFor();
    free.set(200e9);
    await p.evaluate(() => (window as any).api.action('*', 'recheck'));
    await until(p, 'room again', (x) => !find(x, 'disk_space').needsYou && !x.jobs.length);
    for (let i = 0; i < 120 && !fs.existsSync(path.join(sb.corpus, 'corpus.db')); i++) await p.waitForTimeout(250);
    assert.ok(fs.existsSync(path.join(sb.corpus, 'corpus.db')), 'made by itself');
    await room.waitFor({ state: 'detached' });
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});

test('who you are, saved in General while setup waits, is what setup goes on with; each of its pages starts at its top', async () => {
  const sb = sandbox();
  const run = await launch(sandboxEnv(sb, { ...freeSpace(sb, 200e9).env, UMP_CLAUDE_CMD: 'none', UMP_CODEX_CMD: 'none' }), { assistant: true });
  try {
    const p = run.page;
    await until(p, 'who you are found', (x) => !!x.probeTime && x.identityCandidatesReady && x.identityCandidates.length > 1);
    await pastWelcome(p);
    await step(p, 'access');
    await cont(p);
    await pastIphone(p);
    await step(p, 'identity');
    const box = (form: string) => p.locator(`[data-testid=${form}] [data-testid="cand-email:ada.lovelace@icloud.example"] input`);
    // Something of yours in it, kept for when you come back.
    await p.fill('#add-username', 'rainowl');
    await p.locator('button[data-action=add-username]').click();
    await leftSetup(p);
    await p.locator('[data-testid=nav-general]').click();
    await p.locator('button[data-action=setup-identity-change]').click();
    await box('setup-identity-form').uncheck();
    await p.locator('button[data-action=setup-identity-save]').click();
    await until(p, 'saved', (x) => !!x.identity?.emails.length);
    assert.ok(!(await snap(p)).identity!.emails.includes('ada.lovelace@icloud.example'));
    await p.locator('[data-testid=nav-home]').click();
    await p.locator('button[data-action=continue-assistant]').click();
    await step(p, 'identity');
    assert.equal(await box('assistant').isChecked(), false, 'as saved, not as it was left before');
    await p.evaluate(() => document.querySelector('.page-wrap')!.scrollTo(0, 1e5));
    await cont(p);
    await step(p, 'ai');
    assert.equal(await p.evaluate(() => document.querySelector('.page-wrap')!.scrollTop), 0);
    assert.ok(!(await snap(p)).identity!.emails.includes('ada.lovelace@icloud.example'), 'and still so');
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});
