// Quitting in the middle of things. The app is killed (as a crash or a forced quit would) while it reads the Mac;
// the next launch has to pick up where it was: nothing stuck as "working", every source read, the corpus whole.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { find, launch, readJson, type Running, type Sandbox, sandbox, sandboxEnv, until } from './harness.ts';

let sb: Sandbox;
let run: Running | null = null;

before(() => {
  sb = sandbox({ identity: true }); // knowing who you are, it starts reading the Mac on its own
});
after(async () => {
  await run?.close();
  sb?.cleanup();
});

test('killed mid-read, the next launch finishes the job', async () => {
  const env = sandboxEnv(sb);
  run = await launch(env);
  await until(run.page, 'a read under way', (x) => x.jobs.some((j) => j.state === 'running'));
  run.app.process().kill('SIGKILL');
  run = null;
  await new Promise((r) => setTimeout(r, 500));

  run = await launch(env);
  // Read again, not just idle: right after launch there's a moment before the read is queued, when what the killed
  // run read already shows as done. The index, built last, says the job was finished.
  const ids = ['ai_coding', 'documents', 'git_commits']; // what this fake Mac has
  const db = path.join(sb.corpus, 'corpus.db');
  const s = await until(run.page, 'everything read', (x) => !x.jobs.length && ids.every((id) => find(x, id).section === 'done') && fs.existsSync(db), 120_000);
  for (const id of ids) {
    assert.equal(find(s, id).section, 'done', `${id} read after the restart`);
    assert.ok((find(s, id).records ?? 0) > 0, `${id} has its records`);
  }
  const manifest = readJson(path.join(sb.corpus, 'manifest.json')); // whole, not half-written
  assert.ok(manifest.documents?.count > 0);
  assert.ok(fs.existsSync(db));
});

test('the window\'s page reaches nothing outside the app: no site, no camera, no other window or page', async () => {
  const p = run!.page;
  const at = p.url();
  const got = await p.evaluate(async () => {
    const works = (x: Promise<unknown> | undefined) => (x ?? Promise.reject(new Error())).then(() => true, () => false);
    const frame = document.createElement('iframe');
    frame.src = 'https://example.com/';
    document.body.append(frame);
    const site = await works(fetch('https://example.com/'));
    const file = await works(fetch('file:///etc/hosts'));
    const camera = await works(navigator.mediaDevices?.getUserMedia({ video: true }));
    const place = (await navigator.permissions.query({ name: 'geolocation' })).state;
    frame.remove();
    location.href = 'https://example.com/';
    return { site, file, camera, place, opened: !!window.open('https://example.com/') };
  });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(got, { site: false, file: false, camera: false, place: 'denied', opened: false });
  assert.equal(p.url(), at, 'it stays where it is');
  assert.equal(await run!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
});

test('the window\'s page crashes: it loads again, and something nobody caught is kept in errors.log rather than stopping the app', async () => {
  const there = () => run!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript('!!document.querySelector("[data-testid=app]")').catch(() => false));
  assert.equal(await there(), true);
  await run!.app.evaluate(({ BrowserWindow }) => {
    setTimeout(() => { throw new Error('made up'); }, 0);
    void Promise.reject(new Error('made up too'));
    BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer();
  });
  await new Promise((r) => setTimeout(r, 1000));
  const end = Date.now() + 20_000;
  while (!(await there()) && Date.now() < end) await new Promise((r) => setTimeout(r, 250));
  assert.equal(await there(), true, 'the window is back');
  const said = fs.readFileSync(path.join(sb.userData, 'errors.log'), 'utf8');
  assert.match(said, /The window: its page stopped: /);
  assert.match(said, /Homecoming: Error: made up\n/);
  assert.match(said, /Homecoming \(not caught\): Error: made up too/);
});

test('Help → Acknowledgements opens the licenses the app carries', async () => {
  run ??= await launch(sandboxEnv(sb));
  await run.app.evaluate(({ Menu }) => {
    const help = Menu.getApplicationMenu()!.items.find((i) => i.role === 'help')!;
    help.submenu!.items.find((i) => i.label === 'Acknowledgements')!.click();
  });
  const said = fs.readFileSync(path.join(sb.userData, 'opened.txt'), 'utf8').split('\n').filter((l) => l.startsWith('file: '));
  assert.equal(said.length, 1);
  const text = fs.readFileSync(said[0].slice('file: '.length), 'utf8');
  for (const name of ['Electron', 'React', 'iLEAPP', 'simplekml']) assert.ok(text.includes(name), `${name} is there`);
});

test('Help → Report a Problem opens a new issue in the browser, with the version and nothing of yours', async () => {
  await run!.app.evaluate(({ Menu }) => {
    const help = Menu.getApplicationMenu()!.items.find((i) => i.role === 'help' || i.label === 'Help')!;
    help.submenu!.items.find((i) => i.label === 'Report a Problem…')!.click();
  });
  const url = new URL(fs.readFileSync(path.join(sb.userData, 'opened.txt'), 'utf8').trim().split('\n').at(-1)!);
  assert.equal(url.origin + url.pathname, 'https://github.com/benshi34/homecoming/issues/new');
  assert.match(url.searchParams.get('body')!, /Homecoming \d+\.\d+\.\d+, macOS \d+[\s\S]*Anyone can read this page/);
});

test('quit while a file is still being opened (macOS is asking about its folder, say): it quits all the same', async () => {
  run ??= await launch(sandboxEnv(sb));
  // A pipe nobody writes to: opening it waits, as opening a file does while macOS asks.
  const pipe = path.join(sb.root, 'never');
  execFileSync('mkfifo', [pipe]);
  await run.app.evaluate((_, f) => void process.getBuiltinModule('node:fs').promises.readFile(f).catch(() => {}), pipe);
  const app = run.app.process();
  run = null;
  const gone = new Promise<true>((r) => app.once('exit', () => r(true)));
  app.kill('SIGTERM'); // as the installer asks
  const quit = await Promise.race([gone, new Promise<false>((r) => setTimeout(() => r(false), 20_000))]);
  if (!quit) app.kill('SIGKILL');
  assert.ok(quit, 'still there 20 seconds on');
});
