// What AI Settings' switches do, not only that they're kept (with a stand-in for Claude in the browser): downloading when
// ready, looking every few hours, the browser it works in and the inboxes it may look in, as Claude is told of them; Do
// It for Me off; Check Chrome; and each card's data settings. Which AI answers, and on which model, is in ask.test.ts,
// yourself.test.ts, train.test.ts and signin_inbox.test.ts; sites at once in request_all.test.ts; Do It for Me's switch
// asking about the data settings first in walk_fixes.test.ts; AI off, stopping what's under way, in ai_edges.test.ts.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { act, claudeChecked, DESKTOP, find, launch, mailComes, readJson, type Running, type Sandbox, sandbox, sandboxEnv, snap, until } from './harness.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let sb: Sandbox;
let run: Running | undefined;
const file = (...n: string[]) => path.join(sb.home, ...n);
const runs = (): { mode: string; prompt: string }[] => (fs.existsSync(file('agent.log')) ? fs.readFileSync(file('agent.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const AGREED = { autoRefresh: false, watchDownloads: true, aiOn: true, aiAgreedAt: '2026-10-01T00:00:00Z' };

async function start(settings: object, ask: object = claudeChecked(), env: Record<string, string> = {}): Promise<Page> {
  fs.mkdirSync(sb.userData, { recursive: true });
  fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify({ version: 1, onboarding: { done: true, moreDone: true }, settings: { ...AGREED, ...settings }, ask }));
  for (const a of ['Google Chrome.app', 'Brave Browser.app']) fs.mkdirSync(file('Applications', a), { recursive: true });
  fs.writeFileSync(file('plan.json'), JSON.stringify({ request: [{ result: 'requested' }], download: [{ steps: ['Looking'], result: 'not_ready', sleep: 0.1 }] }));
  // Whether the Claude in Chrome extension is there, changed as the test goes.
  const claude = path.join(sb.root, 'claude');
  fs.writeFileSync(claude, `#!/bin/sh\n[ -e "${sb.root}/no-extension" ] && export FAKE_CHROME_STATUS=failed\nexec "${path.join(DESKTOP, 'test/fakes/fake_claude_browser.py')}" "$@"\n`, { mode: 0o755 });
  run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', UMP_AGENT_CMD: claude, FAKE_BROWSER_PLAN: file('plan.json'), FAKE_BROWSER_LOG: file('agent.log'),
    UMP_MAIL_DB: file('Mail/V10/MailData/Envelope Index'), UMP_NOTIFICATIONS_DB: file('n/db'), UMP_SIGNAL_MS: '300',
    UMP_AGENT_CHECK_AFTER_MS: '300', UMP_AGENT_CHECK_MS: '3000', UMP_AGENT_TICK_MS: '250', ...env }));
  const p = run.page;
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await until(p, 'first probe', (x) => !!x.probeTime && x.setup.browsers.length > 0);
  await p.locator('[data-testid=nav-ai]').click();
  await p.locator('[data-testid=ai-page]').waitFor();
  return p;
}

describe('what AI Settings\' switches do', () => {
  afterEach(async () => {
    await run?.close().catch(() => {});
    run = undefined;
    sb.cleanup();
  });

  test('Download when ready: on, a "ready" email starts it; off, it\'s only said', async () => {
    sb = sandbox({ identity: true });
    const p = await start({ agentExports: true, agentDownloads: true, agentChecks: false });
    const ready = (id: string, name: string) => mailComes(sb.home, `no-reply@${id}.com`, name, `Your ${name} data is ready to download`, `<a href="https://${id}.com/download">Download</a>`);
    await p.locator('[data-testid=toggle-agent-downloads]').click();
    await until(p, 'off', (x) => x.settings.agentDownloads === false);
    await act(p, 'instagram', 'mark-requested');
    ready('instagram', 'Instagram');
    await until(p, 'said', (x) => /^Ready: /.test(find(x, 'instagram').status), 20_000);
    await wait(1500);
    assert.deepEqual(runs(), [], 'Claude isn\'t started');
    await p.locator('[data-testid=toggle-agent-downloads]').click();
    await until(p, 'on', (x) => x.settings.agentDownloads === true);
    await act(p, 'discord', 'mark-requested');
    ready('discord', 'Discord');
    await until(p, 'downloaded by itself', () => runs().some((r) => r.mode === 'download' && /Discord/.test(r.prompt)), 20_000);
    assert.deepEqual(run!.errors, []);
  });

  test('Look for exports every few hours: off, Claude doesn\'t; on, it does, in the browser picked and only the inboxes that are on', async () => {
    sb = sandbox();
    fs.writeFileSync(path.join(sb.corpus, 'identity.json'), JSON.stringify({ names: ['Ada Lovelace'], emails: ['ada@example.com', 'ada.work@example.com'], usernames: ['ada_l'], phones: [] }));
    const p = await start({ agentExports: true, agentDownloads: true, agentChecks: true });
    await p.locator('[data-testid=toggle-checks]').click();
    await until(p, 'off', (x) => x.settings.agentChecks === false);
    await p.locator('[data-testid=setup-agent-browser-pick]').selectOption('brave');
    await p.locator('[data-testid="toggle-inbox-ada.work@example.com"]').click();
    await until(p, 'Brave, and one inbox', (x) => x.setup.agentBrowser?.id === 'brave' && x.setup.inboxes.filter((i) => i.on).length === 1);
    await act(p, 'discord', 'mark-requested');
    await wait(2500);
    assert.deepEqual(runs(), [], 'no look while it\'s off');
    await p.locator('[data-testid=toggle-checks]').click();
    await until(p, 'looked', () => runs().length > 0, 20_000);
    const { prompt } = runs()[0];
    assert.match(prompt, /signed in to Brave/);
    assert.match(prompt, /Their addresses: ada@example\.com \(/, 'only the inbox that\'s on');
    assert.doesNotMatch(prompt, /Chrome/, 'nowhere else');
    // Off while they go on: the next, due in three seconds, doesn't come.
    await p.locator('[data-testid=toggle-checks]').click();
    await until(p, 'off again', (x) => x.settings.agentChecks === false);
    const n = runs().length;
    await wait(4500);
    assert.equal(runs().length, n);
    assert.deepEqual(run!.errors, []);
  });

  test('Do It for Me off: Claude stops being offered its downloads and looks, and the page says what they need', async () => {
    sb = sandbox({ identity: true });
    const p = await start({ agentExports: true });
    await act(p, 'discord', 'mark-requested');
    await until(p, 'looking', () => runs().length > 0, 20_000);
    await p.locator('[data-testid=toggle-agent]').click();
    await until(p, 'off', (x) => x.settings.agentExports === false);
    await p.locator('[data-testid=ai-do-it]', { hasText: 'Turn on Do It for Me to use these.' }).waitFor();
    assert.equal(await p.locator('[data-testid=toggle-agent-downloads], [data-testid=toggle-checks]').count(), 0);
    const n = runs().length;
    await wait(4000);
    assert.equal(runs().length, n, 'none by itself');
    await p.locator('[data-testid=toggle-ai]').click();
    await until(p, 'AI off', (x) => x.settings.aiOn === false);
    await p.locator('[data-testid=ai-do-it]', { hasText: 'Turn on AI to use these.' }).waitFor();
  });

  test('Download when ready, with every way of hearing of one off: it says to turn one on', async () => {
    sb = sandbox({ identity: true });
    const p = await start({ agentExports: true, agentDownloads: true, agentChecks: false, mailChecks: false, notificationChecks: false });
    const row = p.locator('[data-testid=ai-downloads]');
    await row.getByText('Nothing says when one is').waitFor();
    await p.locator('[data-testid=toggle-checks]').click();
    await row.getByText('When a service says your data is ready').waitFor();
  });

  test('Check Chrome says whether the extension is connected, as it is now', async () => {
    sb = sandbox({ identity: true });
    const p = await start({ agentExports: true });
    const row = p.locator('[data-testid=ai-do-it-row]');
    await row.locator('button[data-action=ai-check-chrome]').click();
    await row.getByText('The extension is connected.').waitFor({ timeout: 20_000 });
    fs.writeFileSync(path.join(sb.root, 'no-extension'), '');
    await row.locator('button[data-action=ai-check-chrome]').click();
    const said = row.getByText('The extension isn\'t connected: open Chrome and turn it on.');
    await said.waitFor({ timeout: 20_000 });
    await p.locator('[data-testid=setup-agent-browser-pick]').selectOption('brave');
    await row.locator('button', { hasText: 'Check Brave' }).waitFor();
    await said.waitFor({ state: 'detached' }); // it was of Chrome
  });

  test('the two cards: one server on this Mac, set once; a key half typed doesn\'t come back; Escape leaves the model', async () => {
    sb = sandbox({ identity: true });
    const p = await start({}, { provider: 'local', yours: 'local' });
    const [assistant, yours] = [p.locator('[data-testid=provider-detail]'), p.locator('[data-testid=yours-detail]')];
    await assistant.locator('[data-testid=ask-local-url]').waitFor();
    assert.equal(await yours.locator('[data-testid=yours-same-server]').innerText(), 'The same as your assistant\'s');
    assert.equal(await yours.locator('[data-testid=yours-local-url]').count(), 0);
    await yours.locator('[data-testid=yours-model]').waitFor(); // its model is its own
    await p.locator('[data-testid=ai-provider-pick]').selectOption('anthropic');
    await yours.locator('[data-testid=yours-local-url]').waitFor(); // the only one on it now
    // A key: typed in one card, saved in the other, then removed.
    await p.locator('[data-testid=ai-your-model-pick]').selectOption('anthropic');
    await yours.locator('[data-testid=ask-key]').fill('sk-ant-half');
    await assistant.locator('[data-testid=ask-key]').fill('sk-ant-made-up');
    await assistant.locator('button[data-action=key-save]').click();
    await yours.getByText('Saved in your Keychain').waitFor();
    await assistant.locator('button[data-action=key-remove]').click();
    await p.locator('[data-testid=key-remove-confirm] button', { hasText: 'Remove' }).click();
    await yours.locator('[data-testid=ask-key]').waitFor();
    assert.deepEqual([await yours.locator('[data-testid=ask-key]').inputValue(), await assistant.locator('[data-testid=ask-key]').inputValue()], ['', '']);
    // Another model, by its name: Escape keeps the one there, Return takes it.
    const model = async (name: string, key: string) => {
      await assistant.locator('[data-testid=ask-model]').selectOption('…');
      await assistant.locator('[data-testid=ask-model-other]').fill(name);
      await p.keyboard.press(key);
      await assistant.locator('[data-testid=ask-model-other]').waitFor({ state: 'detached' });
    };
    await model('not-this-one', 'Escape');
    await model('this-one', 'Enter');
    await until(p, 'by its name', (x) => x.ask.settings.models.anthropic === 'this-one');
    await model('nor-this', 'Escape');
    await wait(300);
    assert.equal((await snap(p)).ask.settings.models.anthropic, 'this-one');
    assert.deepEqual(run!.errors, []);
  });

  test('each card\'s data settings: its own AI\'s, ticked there, and kept', async () => {
    sb = sandbox({ identity: true });
    const p = await start({}, { provider: 'claude-code', yours: 'codex' });
    const sheet = p.locator('[data-testid=ask-retention]');
    for (const [id, company, provider] of [['ai-retention', /Anthropic|Claude/, 'claude-code'], ['ai-your-model-retention', /OpenAI|ChatGPT/, 'codex']] as const) {
      const line = p.locator(`[data-testid=${id}]`);
      assert.match(await line.innerText(), /Check what .* keeps/);
      await line.click();
      assert.match(await sheet.innerText(), company);
      await sheet.locator('input[type=checkbox]').check();
      await sheet.locator('button[data-action=confirm-retention]').click();
      await line.getByText('Data settings checked').waitFor({ timeout: 10_000 });
      await until(p, `${provider}: kept`, () => !!readJson(path.join(sb.userData, 'state.json')).ask.retention?.[provider], 5000); // saved a moment later
    }
    assert.deepEqual(run!.errors, []);
  });
});
