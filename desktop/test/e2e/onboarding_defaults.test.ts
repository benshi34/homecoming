// First-run AI uses an existing account, without changing the saved provider before the person decides.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DESKTOP, launch, sandbox, sandboxEnv, shot, snap, until } from './harness.ts';

test('setup suggests the signed-in provider, keeps alternatives available, and saves the accepted choice', async () => {
  const sb = sandbox({ identity: true });
  fs.mkdirSync(sb.userData, { recursive: true });
  fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify({ version: 1, onboarding: { step: 'ai' } }));
  const env = sandboxEnv(sb, {
    UMP_NO_AUTORUN: '1',
    UMP_CLAUDE_CMD: path.join(DESKTOP, 'test/fakes/fake_claude.py'), FAKE_CLAUDE_AUTH: 'out',
    UMP_CODEX_CMD: path.join(DESKTOP, 'test/fakes/fake_codex.py'),
  });
  let run = await launch(env, { assistant: true });
  try {
    let p = run.page;
    await until(p, 'existing sign-ins', (s) => s.ask.signIn?.codex?.state === 'in' && s.ask.signIn?.['claude-code']?.state === 'out');
    await p.locator('[data-testid=ai-provider-codex]').waitFor();
    assert.equal(await p.locator('[data-testid^=ai-provider-]').count(), 1);
    assert.equal(await p.locator('[data-testid=ask-model]').count(), 0);
    assert.equal((await snap(p)).ask.settings.provider, 'claude-code', 'preview only');
    assert.notEqual((await snap(p)).settings.aiOn, true, 'discovery is not consent');
    await shot(p, 'onboarding-ai-suggested');
    await p.locator('[data-action=ai-advanced]').click();
    assert.equal(await p.locator('[data-testid^=ai-provider-]').count(), 5);
    await p.locator('[data-testid=ai-provider-claude-code]').click();
    await p.locator('[data-action=ai-advanced]').click();
    await until(p, 'explicit provider saved', (s) => !!s.ask.settings.providerChosen);
    await run.close();
    run = await launch(env, { assistant: true });
    p = run.page;
    await p.locator('[data-testid=ai-provider-claude-code]').waitFor();
    await p.evaluate(() => (window as any).api.ask({ op: 'check' }));
    assert.equal(await p.locator('[data-testid=ai-provider-claude-code]').count(), 1, 'relaunch and refresh preserve an explicit choice');
    await p.locator('[data-action=ai-advanced]').click();
    await p.locator('[data-testid=ai-provider-codex]').click();
    await p.locator('[data-action=ai-advanced]').click();
    await p.locator('[data-action=assistant-continue]').click();
    await p.locator('[data-testid=assistant][data-step=done]').waitFor();
    const s = await snap(p);
    assert.equal(s.ask.settings.provider, 'codex');
    assert.equal(s.settings.aiOn, true);
    assert.ok(s.settings.aiAgreedAt);
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});

test('a saved library problem waits for its check, then continues automatically when fixed', async () => {
  const sb = sandbox({ identity: true });
  const free = path.join(sb.root, 'free.txt');
  fs.writeFileSync(free, '1000000000');
  const mods = path.join(sb.root, 'mods');
  fs.mkdirSync(mods);
  fs.writeFileSync(path.join(mods, 'sitecustomize.py'), `import shutil\nfrom pathlib import Path\nreal_usage = shutil.disk_usage\nshutil.disk_usage = lambda p: real_usage(p)._replace(free=int(Path(${JSON.stringify(free)}).read_text()))\n`);
  fs.mkdirSync(sb.userData, { recursive: true });
  fs.writeFileSync(path.join(sb.userData, 'state.json'), JSON.stringify({ version: 1, onboarding: { step: 'library' } }));
  const run = await launch(sandboxEnv(sb, { UMP_NO_AUTORUN: '1', PYTHONPATH: mods }), { assistant: true });
  try {
    const p = run.page;
    await until(p, 'low disk check', (s) => !!s.probeTime);
    await p.locator('[data-testid=assistant][data-step=library]').waitFor();
    await p.locator('[data-testid=check-disk_space]', { hasText: /free/ }).waitFor(); // once this Mac is checked: "Checking this Mac…" until then
    fs.writeFileSync(free, '100000000000');
    await p.evaluate(() => (window as any).api.action('*', 'recheck'));
    await p.locator('[data-testid=assistant][data-step=identity]').waitFor();
    await until(p, 'next decision saved', (s) => s.onboarding.step === 'identity');
    assert.equal(await p.locator('[data-testid=sb-Library]').count(), 0);
    assert.deepEqual(run.errors, []);
  } finally {
    await run.close();
    sb.cleanup();
  }
});
