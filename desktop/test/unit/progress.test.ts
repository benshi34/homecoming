import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { assistantSteps, POPULARITY, progress, readyIn, recommended, STEP_GROUPS, stepIndex, type Waiting, wayTag } from '../../src/shared/progress.ts';
import { CATALOG, isAccount } from '../../src/shared/catalog.ts';
import type { FoundService } from '../../src/shared/types.ts';
import { H, hoursAgo, NOW, probe, state, stats, views } from './helpers.ts';

const macRead = () => stats(Object.fromEntries(CATALOG.filter((x) => x.group === 'mac').map((x) => [x.produces![0], { count: 1 }])));

describe('progress', () => {
  test('a fresh Mac: nothing collected, and things that need you', () => {
    const p = progress(views({ probe: probe({ identity: null, fda: false, sources: { imessage: 'blocked' } }) }), NOW);
    assert.equal(p.collected, 0);
    assert.equal(p.percent, 0);
    assert.ok(p.toDo > 0);
    assert.deepEqual(p.waiting, [], 'nothing requested, nothing to arrive');
  });

  test('this Mac read: part of the way', () => {
    const vs = views({ stats: macRead() });
    const p = progress(vs, NOW);
    assert.equal(p.collected, vs.filter((v) => v.group !== 'setup' && v.section === 'done' && v.records > 0).length);
    assert.ok(p.percent > 0 && p.percent < 1);
  });

  test('requests and arrivals', () => {
    const st = state((s) => {
      s.sources.discord = { requestedAt: hoursAgo(1) };
      s.sources.spotify = { requestedAt: hoursAgo(100) };
    });
    const s = stats({ linkedin: { count: 5 } }); // imported without a request in this app
    const p = progress(views({ state: st, stats: s }), NOW);
    assert.deepEqual(p.waiting.map((w) => w.id), ['spotify', 'discord'], 'soonest expected first');
    assert.equal(p.waiting[0].ready, true);
    assert.equal(p.waiting[1].ready, false);
  });

  test('skipped and optional sources are not part of the percentage', () => {
    const base = progress(views(), NOW);
    const st = state((s) => (s.sources.reddit = { skipped: 'I don\'t use it' }));
    const skipped = progress(views({ state: st }), NOW);
    assert.equal(skipped.applicable, base.applicable - 1);
  });

  test('one set aside for now doesn\'t count, so saying Not now never puts you further from done', () => {
    const base = progress(views(), NOW);
    const aside = progress(views({ state: state((s) => {
      for (const id of ['discord', 'reddit', 'spotify']) s.sources[id] = { skipped: 'Not now' };
      s.sources.slack = { skipped: 'Not now' }; // optional: not counted before, nor after
    }) }), NOW);
    assert.equal(aside.applicable, base.applicable - 3, 'out of three fewer');
    assert.equal(aside.collected, base.collected);
  });

  test('readyIn wording', () => {
    const w = (from: number, by: number, state: Waiting['state'] = from <= 0 ? 'due' : 'waiting') => ({ id: 'x', name: 'X', readyFrom: NOW.getTime() + from * H, readyBy: NOW.getTime() + by * H, ready: from <= 0, state });
    assert.equal(readyIn(w(0.5, 5), NOW), 'could be ready within the hour');
    assert.equal(readyIn(w(6, 48), NOW), 'could be ready in about 6 h');
    assert.equal(readyIn(w(72, 720), NOW), 'could be ready in about 3 days');
    assert.equal(readyIn(w(-1, 10, 'ready'), NOW), 'ready: it said so');
    assert.equal(readyIn(w(-500, -100, 'expired'), NOW), 'its link has probably expired');
    assert.equal(wayTag(w(-1, 10, 'ready'))?.text, 'Ready', 'Ready only once the service said so');
    assert.equal(wayTag(w(-1, 10, 'due'))?.text, 'Due');
    assert.equal(wayTag(w(-50, -2, 'late'))?.text, 'Late');
    assert.equal(wayTag(w(2, 10)), null, 'not yet due: no tag');
    assert.equal(readyIn(w(-1, 10), NOW), 'should be ready now');
    assert.equal(readyIn(w(-50, -2), NOW), 'should have arrived by now');
  });
});

describe('Setup Assistant steps', () => {
  test('library problems stay visible until fixed; an old progress page resumes at the iPhone\'s', () => {
    const pending = assistantSteps(views({ probe: null }));
    assert.equal(pending[stepIndex(pending, 'library')].id, 'library', 'wait for a check before skipping its saved page');
    assert.equal(pending.find((s) => s.id === 'library')!.pending, true, 'only being checked: not drawn among the steps, to vanish a moment later');
    const p = probe();
    for (const broken of [
      { ...p, corpus: { ...p.corpus, in_icloud: true } },
      { ...p, corpus: { ...p.corpus, free_bytes: 1e9 } },
      { ...p, python: { ...p.python, cryptography: false } },
    ]) {
      const steps = assistantSteps(views({ probe: broken }));
      assert.ok(steps.some((s) => s.id === 'library'));
      assert.equal(steps[stepIndex(steps, 'library')].id, 'library');
      assert.ok(!steps.find((s) => s.id === 'library')!.pending, 'a real problem is a step');
      assert.ok(!steps.some((s) => s.id === 'mac'));
    }
    const fixed = assistantSteps(views());
    assert.equal(fixed[stepIndex(fixed, 'library')].id, 'iphone');
  });

  test('setting up ends once this Mac is being read: the iPhone, for its contacts, and nothing for accounts or exports', () => {
    const steps = assistantSteps(views());
    assert.deepEqual(steps.map((s) => s.id), ['welcome', 'access', 'iphone', 'identity', 'ai', 'done'],
      'your iPhone, whose contacts put names on it all; who you are once there is data on this Mac; AI for Ask; nothing to request');
    for (const s of steps) assert.ok(STEP_GROUPS.includes(s.group), s.group);
  });

  test('the accounts most people use are all ones the app has', () => {
    for (const id of POPULARITY) assert.ok(isAccount(CATALOG.find((s) => s.id === id)!), id);
  });

  test('found services: what you seem to use most first', () => {
    const f = (slug: string, emails: number, visits: number, apps: string[] = [], exportUrl?: string): FoundService =>
      ({ slug, name: slug, domains: [`${slug}.com`], emails, automated: 0, visits, apps, ...(exportUrl ? { export: { url: exportUrl } } : {}) });
    const found = [f('newsletter', 300, 0), f('duolingo', 2, 10, ['Duolingo on your iPhone']), f('strava', 40, 400),
      f('goodreads', 120, 120, [], 'https://goodreads.example/export'), f('etsy', 120, 120), ...Array.from({ length: 12 }, (_, i) => f(`shop${i}`, 1, 0))];
    const top = recommended(found).map((x) => x.slug);
    assert.equal(top.length, found.length);
    assert.deepEqual(top.slice(0, 5), ['strava', 'duolingo', 'goodreads', 'etsy', 'newsletter'],
      'an app or a lot of visits beats a pile of mail; a tie goes to the one with export steps');
    assert.deepEqual(recommended([]), []);
  });

  test('a saved step survives the step list changing', () => {
    const steps = assistantSteps(views());
    for (const id of ['history', 'library', 'mac']) assert.equal(steps[stepIndex(steps, id)].id, 'iphone', 'resume at the next decision');
    assert.equal(steps[stepIndex(steps, 'iphone')].id, 'iphone');
    for (const id of ['accounts', 'notifications', 'exports', 'export:spotify', 'keep', 'added', 'mail', 'extras']) {
      assert.equal(steps[stepIndex(steps, id)].id, 'done', `${id}: a page that is gone, and everything before it gone through`);
    }
    assert.equal(stepIndex(steps, undefined), 0);
    assert.equal(stepIndex(steps, 'nonsense'), 0);
  });
});
