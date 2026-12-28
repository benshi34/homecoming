// The AI page: turned on once, with which agent, and off again. The agent picked shows what it needs right under it
// (an API key's field). With it off, nothing offers AI: Ask says so and turns it on in place (through the agreement if
// it was never agreed to), and the export pages have no Do It for Me. Claude Code and Codex are stand-ins (test/fakes).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DESKTOP, find, launch, type Running, type Sandbox, sandbox, sandboxEnv, selectSource, shot, snap, until } from './harness.ts';

const SHOTS = process.env.UMP_SHOTS; // also save the screens looked at here, to this folder
const look = async (name: string) => {
  await shot(run.page, name);
  if (SHOTS) await run.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

let sb: Sandbox;
let run: Running;

before(async () => {
  sb = sandbox({ identity: true });
  fs.mkdirSync(path.join(sb.home, 'Applications/Google Chrome.app'), { recursive: true }); // a browser Claude in Chrome runs in
  run = await launch(sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1',
    UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py'), UMP_CODEX_CMD: path.join(DESKTOP, 'test/fakes/fake_codex.py'),
  }));
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await until(run.page, 'first probe', (x) => !!x.probeTime);
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

// What either of the two can run on.
const CHOICES = ['Codex · Your ChatGPT account', 'Codex · An OpenAI API key', 'Claude Code · Your claude.ai account', 'Claude Code · An Anthropic API key', 'A model on this Mac · Ollama or LM Studio'];

test('Not Now on Ask\'s first page: AI is off, and turning it on there goes through the agreement', async () => {
  const p = run.page;
  await p.locator('[data-testid=nav-ask]').click();
  await p.locator('[data-testid=ask-ai-gate] [data-testid=ai-agreement]').waitFor();
  await p.locator('button[data-action=ai-not-now]').click();
  await until(p, 'not now', (x) => x.settings.aiOn === false && !x.settings.aiAgreedAt);
  const off = p.locator('[data-testid=ask-ai-off]');
  await off.locator('button[data-action=ask-ai-on]', { hasText: 'Turn On AI…' }).click();
  await p.locator('[data-testid=ask-ai-gate] [data-testid=ai-agreement]').waitFor();
  assert.equal((await snap(p)).settings.aiOn, false, 'not turned on by itself');
  await p.locator('button[data-action=ai-not-now]').click();
  await off.waitFor();
  assert.equal((await snap(p)).settings.aiOn, false);
});

test('a model on this Mac, picked before AI is agreed to, is the one that replies as you too', async () => {
  const pick = (provider: string) => run.page.evaluate((x) => (window as unknown as { api: { ask(o: object): Promise<unknown> } }).api.ask({ op: 'settings', patch: { provider: x } }), provider);
  const was = (await snap(run.page)).ask.settings;
  await pick('local');
  assert.equal((await snap(run.page)).ask.settings.yours, 'local', 'setup says nothing leaves this Mac');
  await pick(was.provider);
  assert.equal((await snap(run.page)).ask.settings.yours, was.yours, 'and with another, it goes back');
  // Picked itself, it stays as picked, whatever the assistant is moved to.
  const yours = (provider: string) => run.page.evaluate((x) => (window as unknown as { api: { ask(o: object): Promise<unknown> } }).api.ask({ op: 'settings', patch: { provider: x }, whose: 'you' }), provider);
  for (const mine of ['local', 'anthropic']) {
    await yours(mine);
    for (const p of ['local', 'claude-code', was.provider]) {
      await pick(p);
      assert.equal((await snap(run.page)).ask.settings.yours, mine, `${mine}, with the assistant on ${p}`);
    }
  }
  await yours('codex');
});

test('AI is agreed to once, its agent picked, and turned off and on', async () => {
  const p = run.page;
  // AI Settings, so it isn't taken for a place to talk to an AI: in the Settings section (after General), last.
  assert.match(await p.locator('[data-testid=sidebar]').innerText(), /Setup Checks[\s\S]*\bSettings\s+General\s+(\d+\s+)?AI Settings\s+[\d,]+ of [\d,]+ sources collected/);
  await p.locator('[data-testid=nav-ai]').click();
  const page = p.locator('[data-testid=ai-page]');
  await page.waitFor();
  assert.equal(await page.locator('.toolbar h1').innerText(), 'AI Settings');
  // Not Now was said on Ask's page: it's off here too, not asked again until you do.
  assert.match(await page.locator('[data-testid=ai-declined]').innerText(), /Off: no AI is used/);
  assert.equal(await page.locator('[data-testid=ai-agreement]').count(), 0);
  await page.locator('button[data-action=ai-ask-again]').click();
  assert.match(await page.locator('[data-testid=ai-agreement]').innerText(), /Nothing goes to an AI until you turn this on/);
  assert.match(await page.locator('[data-testid=ai-agreement]').innerText(), /Query a Past You writes replies as you/, 'every use of AI is named');
  await shot(p, 'ai-page-agreement');
  await page.locator('button[data-action=ai-on]').click();
  let s = await until(p, 'on', (x) => x.settings.aiOn === true && !!x.settings.aiAgreedAt);
  await page.locator('[data-testid=toggle-ai][aria-checked=true]').waitFor();
  assert.equal(await page.locator('[data-testid=ai-agreement]').count(), 0, 'asked once');
  // It says what it is: two AIs, side by side. Your assistant works for you; your model is a model of you.
  assert.match(await page.locator('.ai-hero p').innerText(), /^One AI works for you\. The other is a model of you\.$/);
  assert.doesNotMatch(await page.innerText(), /turn each use of it on or off/);
  const assistant = page.getByTestId('ai-assistant');
  const yours = page.getByTestId('ai-your-model');
  assert.match(await assistant.innerText(), /^Your assistant\s+Works for you\s+Runs on[\s\S]*Used by\s+Ask\s+Do It for Me\s+New downloads/);
  assert.match(await yours.innerText(), /Your model\s+A model of you\s+Predicts what you'd say, as you on any day\.\s+Runs on\s+Codex · Your ChatGPT account/);
  assert.match(await yours.innerText(), /Used by\s+Query a Past You/);
  // Side by side, the same width.
  const [ab, yb] = [await assistant.boundingBox(), await yours.boundingBox()];
  assert.ok(ab && yb && Math.abs(ab.y - yb.y) < 1 && Math.abs(ab.width - yb.width) < 1 && yb.x > ab.x + ab.width, 'two columns');
  // Your model runs on any of the same, or on one you train: one or the other. On Codex, nothing here is about training.
  // Its (i) says what it does, and that nothing is trained.
  assert.deepEqual(await yours.locator('[data-testid=ai-your-model-pick] option').allInnerTexts(), [...CHOICES, 'Train your own · Tinker']);
  assert.equal(await yours.getByTestId('ai-your-model-pick').inputValue(), 'codex');
  assert.equal(await yours.locator('.ai-card-rows').count(), 0);
  assert.equal(await yours.locator('[data-testid=yours-model] option:checked').innerText(), 'GPT-6.2 Sol (default)');
  await yours.getByTestId('ai-your-model-info').click();
  assert.match(await yours.getByTestId('ai-your-model-pop').innerText(), /^It answers as you, up to the day you pick\. Nothing is trained on you\.$/);
  await look('ai-your-model-info');
  await p.keyboard.press('Escape');
  await yours.getByTestId('ai-your-model-pop').waitFor({ state: 'detached' });
  // Your assistant's choices: Claude Code or Codex, signed in each way, in one pop-up menu.
  assert.deepEqual((await assistant.locator('[data-testid=ai-provider-pick] option').allInnerTexts()).map((t) => t.replace(/ \(not on this Mac\)$/, '')), CHOICES);

  // An API key: its field is right under the choice, focused, saying where to get one. No other sheet to find.
  assert.equal(await page.locator('[data-testid=ai-model]').count(), 0, 'no "Model, key and server…" row');
  await page.locator('[data-testid=ai-provider-pick]').selectOption('anthropic');
  const key = page.locator('[data-testid=provider-detail] [data-testid=ask-key]');
  await key.waitFor();
  assert.equal(await key.evaluate((e) => e === document.activeElement), true, 'ready to paste into');
  assert.match(await page.locator('[data-testid=key-anthropic]').innerText(), /Paste it here\. It's kept in your Keychain\. Make one at console\.anthropic\.com\./);
  assert.match(await page.locator('[data-testid=ai-assistant-status] .warn-text').innerText(), /Needs a key/);
  await look('ai-page-anthropic-key');
  // Its model, from a menu: the default until another is picked.
  assert.equal(await page.locator('[data-testid=provider-detail] [data-testid=ask-model] option:checked').innerText(), 'Opus 5.6 (default)');

  // Codex for your assistant. Do It for Me isn't there with it yet, and says it's coming.
  await page.locator('[data-testid=ai-provider-pick]').selectOption('codex');
  const notYet = p.locator('[data-testid=agent-not-yet]');
  assert.equal(await notYet.locator('h2').innerText(), 'Do It for Me isn\'t here yet with this AI');
  assert.match(await notYet.innerText(), /Do It for Me doesn't work with Codex \(your ChatGPT account\) yet: it's coming soon/);
  await look('ai-codex-not-yet');
  await notYet.locator('button[data-action=agent-not-yet-ok]').click();
  s = await until(p, 'Codex picked', (x) => x.ask.settings.provider === 'codex' && x.claude === 'codex');
  // Its model can be picked too, and its row says whether it's signed in.
  await page.locator('[data-testid=provider-detail] [data-testid=ask-model]').waitFor();
  await page.locator('[data-testid=ai-assistant-status]', { hasText: /Signed in with ChatGPT|Uses the sign-in in Codex/ }).waitFor();
  assert.match(await page.locator('[data-testid=ai-do-it]').innerText(), /Coming soon with this AI/);
  assert.equal(await page.locator('[data-testid=toggle-agent]').count(), 0, 'no switch for what it can\'t do yet');
  assert.match(await page.innerText(), /Do It for Me\s[\s\S]*Coming soon/);
  await look('ai-page-codex');
  await p.emulateMedia({ colorScheme: 'dark' });
  await look('ai-page-dark');
  await p.emulateMedia({ colorScheme: 'light' });

  // Off: Ask says so, and nothing offers to do an export for you.
  await page.locator('[data-testid=toggle-ai]').click();
  s = await until(p, 'off', (x) => x.settings.aiOn === false);
  assert.ok(!find(s, 'instagram').actions.some((a) => a.id.startsWith('agent-')));
  await p.locator('[data-testid=nav-ask]').click();
  await p.locator('[data-testid=ask-ai-off]').waitFor();
  await look('ai-off-ask');
  await selectSource(p, 'instagram');
  assert.equal(await p.locator('button[data-action=agent-request]').count(), 0);

  // Back on from Ask's notice, in place (agreed to before), or from AI Settings.
  await p.locator('[data-testid=nav-ask]').click();
  assert.equal(await p.locator('button[data-action=open-ai]').count(), 1);
  await p.locator('[data-testid=ask-ai-off] button[data-action=ask-ai-on]', { hasText: /^Turn On AI$/ }).click();
  s = await until(p, 'on again', (x) => x.settings.aiOn === true);
  await p.locator('[data-testid=ask-input]').waitFor();
  assert.ok(find(s, 'instagram').actions.some((a) => a.id === 'agent-request' && a.ai));
  // With Codex still picked, Do It for Me on an export's page says it's coming, and AI Settings is a click away.
  await selectSource(p, 'instagram');
  await p.locator('button[data-action=agent-request]').click();
  await notYet.getByText(/it's coming soon/).waitFor();
  assert.equal(find(await snap(p), 'instagram').status, 'Not requested yet', 'nothing started');
  await notYet.locator('button[data-action=agent-not-yet-settings]').click();
  await page.locator('[data-testid=toggle-ai][aria-checked=true]').waitFor();
  // Back to Claude Code with your claude.ai account: Do It for Me has its switch again.
  await page.locator('[data-testid=ai-provider-pick]').selectOption('claude-code');
  await page.locator('[data-testid=toggle-agent]').waitFor();
  assert.equal(await yours.getByTestId('ai-your-model-pick').inputValue(), 'codex', 'your model stays Codex');

  // Your model on another: its own key field and models, and your assistant stays as it is.
  await yours.getByTestId('ai-your-model-pick').selectOption('anthropic');
  const yourKey = yours.locator('[data-testid=yours-detail] [data-testid=ask-key]');
  await yourKey.waitFor();
  assert.equal(await yourKey.evaluate((e) => e === document.activeElement), true, 'ready to paste into');
  assert.match(await yours.getByTestId('ai-your-model-status').innerText(), /Needs a key/);
  await yours.getByTestId('yours-model').selectOption('claude-opus-5-5');
  await look('ai-your-model-key');
  s = await until(p, 'its model', (x) => x.ask.settings.yourModels?.anthropic === 'claude-opus-5-5');
  assert.deepEqual([s.ask.settings.provider, s.ask.settings.yours, s.ask.settings.models.anthropic], ['claude-code', 'anthropic', undefined]);
  // Any model by its name, where the menu has none.
  await yours.getByTestId('ai-your-model-pick').selectOption('openai');
  await yours.getByTestId('yours-model').locator('option:checked', { hasText: 'GPT-6.2 Sol (default)' }).waitFor({ state: 'attached' });
  await yours.getByTestId('yours-model').selectOption({ label: 'Other…' });
  await yours.getByTestId('yours-model-other').fill('gpt-made-up');
  await yours.getByTestId('yours-model-other').press('Enter');
  await until(p, 'by name', (x) => x.ask.settings.yourModels?.openai === 'gpt-made-up');
  await yours.getByTestId('yours-model').locator('option:checked', { hasText: 'gpt-made-up' }).waitFor({ state: 'attached' });
  await yours.getByTestId('yours-model').selectOption('gpt-6.2-sol');
  await until(p, 'the default again', (x) => x.ask.settings.yourModels?.openai === '');
  // Its (i) says the same for any of them.
  await yours.getByTestId('ai-your-model-pick').selectOption('claude-code');
  await yours.getByTestId('ai-your-model-info').click();
  await yours.getByTestId('ai-your-model-pop').filter({ hasText: 'Nothing is trained on you.' }).waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await notYet.count(), 0, 'nothing to say for Claude Code');
  assert.deepEqual(run.errors, []);
});
