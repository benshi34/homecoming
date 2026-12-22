import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { accountChoices, assistantSteps, commonAccounts, defaultChosen, nextExportStep, partOf, POPULARITY, progress, readyIn, RECOMMENDED, recommended, STEP_GROUPS, stepIndex, type Waiting, wayTag } from '../../src/shared/progress.ts';
import { CATALOG, setServices } from '../../src/shared/catalog.ts';
import type { FoundService } from '../../src/shared/types.ts';
import { H, hoursAgo, NOW, probe, state, stats, views } from './helpers.ts';

const macRead = () => stats(Object.fromEntries(CATALOG.filter((x) => x.group === 'mac').map((x) => [x.produces![0], { count: 1 }])));

describe('progress', () => {
  test('a fresh Mac: nothing collected, setup is where to start', () => {
    const p = progress(views({ probe: probe({ identity: null, fda: false, sources: { imessage: 'blocked' } }) }), NOW);
    assert.equal(p.collected, 0);
    assert.equal(p.percent, 0);
    assert.deepEqual(p.phases.map((x) => x.id), ['setup', 'mac', 'iphone', 'request', 'arrive', 'extras']);
    assert.equal(p.phases[0].status, 'active');
    assert.ok(p.toDo > 0);
    assert.equal(p.phases.find((x) => x.id === 'arrive')!.status, 'skipped', 'nothing requested, nothing to arrive');
  });

  test('phases count what they should', () => {
    const vs = views({ stats: macRead() });
    const p = progress(vs, NOW);
    const mac = p.phases.find((x) => x.id === 'mac')!;
    assert.equal(mac.done, mac.total);
    assert.equal(mac.status, 'done');
    const req = p.phases.find((x) => x.id === 'request')!;
    assert.equal(req.done, 0);
    assert.equal(req.total, vs.filter((v) => v.group === 'web' && !v.optional && v.section !== 'unavailable').length);
    assert.equal(req.sourceIds.length, req.total);
    assert.ok(p.collected >= mac.total);
    assert.ok(p.percent > 0 && p.percent < 1);
  });

  test('Claude still asking for one (waiting its turn, or at it) isn\'t counted as asked until it has', () => {
    const asking = (status: 'queued' | 'running', requestedAt?: string) => state((s) => {
      Object.assign(s.settings, { aiOn: true, agentExports: true });
      s.sources.instagram = { requestedAt, agent: { mode: 'request', status, at: hoursAgo(0) } };
    });
    const req = (st: ReturnType<typeof state>) => progress(views({ state: st }), NOW).phases.find((x) => x.id === 'request')!.done;
    assert.equal(req(asking('queued')), 0, 'waiting its turn');
    assert.equal(req(asking('running')), 0, 'Claude at it');
    assert.equal(req(state((s) => (s.sources.instagram = { requestedAt: hoursAgo(0) }))), 1, 'asked');
  });

  test('requests and arrivals', () => {
    const st = state((s) => {
      s.sources.discord = { requestedAt: hoursAgo(1) };
      s.sources.spotify = { requestedAt: hoursAgo(100) };
    });
    const s = stats({ linkedin: { count: 5 } }); // imported without a request in this app: counts as asked and arrived
    const p = progress(views({ state: st, stats: s }), NOW);
    const req = p.phases.find((x) => x.id === 'request')!;
    const arr = p.phases.find((x) => x.id === 'arrive')!;
    assert.equal(req.done, 3);
    assert.equal(arr.total, 3);
    assert.equal(arr.done, 1);
    assert.equal(arr.status, 'active');
    assert.deepEqual(p.waiting.map((w) => w.id), ['spotify', 'discord'], 'soonest expected first');
    assert.equal(p.waiting[0].ready, true);
    assert.equal(p.waiting[1].ready, false);
  });

  test('skipped and optional sources are not part of the percentage', () => {
    const base = progress(views(), NOW);
    const st = state((s) => (s.sources.reddit = { skipped: 'I don\'t use it' }));
    const skipped = progress(views({ state: st }), NOW);
    assert.equal(skipped.applicable, base.applicable - 1);
    assert.ok(!base.phases.find((x) => x.id === 'request')!.sourceIds.includes('google_photos_drive'));
  });

  test('one set aside for now still counts, as not collected yet; an optional one set aside doesn\'t start to', () => {
    const base = progress(views(), NOW);
    const aside = progress(views({ state: state((s) => {
      for (const id of ['discord', 'reddit', 'spotify']) s.sources[id] = { skipped: 'Not now' };
      s.sources.slack = { skipped: 'Not now' }; // optional: not counted before, nor after
    }) }), NOW);
    assert.equal(aside.applicable, base.applicable, 'still out of the same number');
    assert.equal(aside.collected, base.collected);
    const req = aside.phases.find((x) => x.id === 'request')!;
    assert.equal(req.total, base.phases.find((x) => x.id === 'request')!.total);
    assert.ok(req.sourceIds.includes('discord') && !req.sourceIds.includes('slack'));
    assert.notEqual(req.detail, 'Nothing to do here');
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
  test('library problems stay visible until fixed; an old progress page resumes at identity', () => {
    const pending = assistantSteps(views({ probe: null }));
    assert.equal(pending[stepIndex(pending, 'library')].id, 'library', 'wait for a check before skipping its saved page');
    const p = probe();
    for (const broken of [
      { ...p, corpus: { ...p.corpus, in_icloud: true } },
      { ...p, corpus: { ...p.corpus, free_bytes: 1e9 } },
      { ...p, python: { ...p.python, cryptography: false } },
    ]) {
      const steps = assistantSteps(views({ probe: broken }));
      assert.ok(steps.some((s) => s.id === 'library'));
      assert.equal(steps[stepIndex(steps, 'library')].id, 'library');
      assert.ok(!steps.some((s) => s.id === 'mac'));
    }
    const fixed = assistantSteps(views());
    assert.equal(fixed[stepIndex(fixed, 'library')].id, 'identity');
  });

  test('account defaults use evidence and prior collection, not popularity', () => {
    const found = (slug: string, extra: Partial<FoundService> = {}): FoundService => ({
      slug, name: slug, domains: [`${slug}.com`], emails: 0, automated: 0, visits: 0, apps: [], ...extra,
    });
    const vs = views({ state: state((s) => { s.sources.reddit = { skipped: 'Not now' }; }), stats: stats({ linkedin: { count: 3 } }) });
    vs.find((v) => v.id === 'spotify')!.signIn = { state: 'in' };
    const picks = defaultChosen(vs, {
      services: 5, unmatched: [],
      accounts: {
        instagram: [found('instagram', { automated: 2 })],
        reddit: [found('reddit', { visits: 20 })],
        google_photos_drive: [found('google', { visits: 40 })],
      },
      found: [found('duolingo', { apps: ['Duolingo'] }), found('newsletter', { emails: 100 }), found('strava', { visits: 5 })],
    });
    assert.deepEqual(new Set(picks), new Set(['spotify', 'instagram', 'linkedin', 'found:duolingo', 'found:strava']));
    assert.deepEqual(defaultChosen(views()), []);
  });

  test('setting up ends once this Mac is being read; the iPhone and accounts are a part of their own, for later', () => {
    const setup = assistantSteps(views());
    assert.deepEqual(setup.map((s) => s.id), ['welcome', 'access', 'identity', 'ai', 'done'],
      'who you are once there is data on this Mac; AI for Ask; nothing to request or back up');
    const more = assistantSteps(views(), ['other_mail', 'maps_timeline'], 'more');
    assert.deepEqual(more.slice(0, 3).map((s) => s.id), ['iphone', 'accounts', 'notifications'], 'notifications asked for before anything waits on them');
    assert.deepEqual(more.slice(-2).map((s) => s.id), ['keep', 'added'], 'keeping history going last');
    assert.ok(![...setup, ...more].some((s) => s.id === 'mail' || s.id === 'extras'), 'no Extras section');
    const ids = more.map((s) => s.id);
    assert.ok(ids.includes('export:other_mail') && ids.includes('export:maps_timeline'), 'Outlook and Maps Timeline are accounts, each with its page');
    assert.ok(!ids.includes('export:slack') && !ids.includes('export:whatsapp_chats'), 'optional ones start off; gap-fillers are not accounts');
    for (const steps of [setup, more]) {
      for (const s of steps) assert.ok(STEP_GROUPS.includes(s.group), s.group);
      assert.equal(new Set(steps.map((s) => s.id)).size, steps.length);
    }
    assert.equal(new Set([...setup, ...more].map((s) => s.id)).size, setup.length + more.length, 'no page in both');
  });

  test('a saved page says which part it belongs to', () => {
    for (const s of assistantSteps(views())) assert.equal(partOf(s.id), 'setup', s.id);
    for (const s of assistantSteps(views(), undefined, 'more')) assert.equal(partOf(s.id), 'more', s.id);
    assert.equal(partOf('export:spotify'), 'more', 'an account dropped since');
    assert.equal(partOf('mail'), 'more', 'a page of it that is gone');
    assert.equal(partOf('history'), 'setup');
    assert.equal(partOf(undefined), 'setup', 'nothing saved: from the start');
  });

  test('one export page per chosen account, longest wait first', () => {
    const vs = views();
    const exports = assistantSteps(vs, undefined, 'more').filter((s) => s.kind === 'export').map((s) => s.sourceId);
    assert.deepEqual(exports, defaultChosen(vs));
    assert.deepEqual(exports, [], 'no evidence: no accounts assumed');
    const ordered = assistantSteps(vs, ['google_takeout', 'spotify'], 'more').map((s) => s.sourceId);
    assert.ok(ordered.indexOf('spotify') < ordered.indexOf('google_takeout'));
    const picked = assistantSteps(vs, ['instagram', 'discord'], 'more').filter((s) => s.kind === 'export').map((s) => s.sourceId);
    assert.deepEqual(picked, ['discord', 'instagram']);
    assert.deepEqual(assistantSteps(vs, [], 'more').filter((s) => s.kind === 'export'), []);
  });

  test('the account list puts optional ones last', () => {
    const list = accountChoices(views()).map((v) => v.id);
    assert.ok(['google_photos_drive', 'slack', 'zoom'].includes(list[list.length - 1]), list.join());
    assert.deepEqual(list.slice(-3).sort(), ['google_photos_drive', 'slack', 'zoom']);
    assert.equal(list.length, CATALOG.filter((s) => s.group === 'web').length + 4, 'every web account, and Outlook, Maps Timeline, Slack and Zoom');
  });

  test('the accounts most people use are listed most used first, without the ones you added', () => {
    setServices([{ id: 'svc_wattpad', slug: 'wattpad', name: 'Wattpad', folder: 'wattpad', domains: ['wattpad.com'], addedAt: hoursAgo(1), from: 'you' }]);
    try {
      const list = commonAccounts(views({ state: state((s) => (s.services = [])) })).map((v) => v.id);
      assert.deepEqual(list, POPULARITY, 'every built-in web account, in that order');
      assert.deepEqual(list.slice(0, 4), ['google_takeout', 'google_photos_drive', 'facebook', 'instagram']);
      assert.ok(!list.includes('svc_wattpad'));
    } finally {
      setServices([]);
    }
  });

  test('recommendations: what you seem to use most first, and only the top few', () => {
    const f = (slug: string, emails: number, visits: number, apps: string[] = [], exportUrl?: string): FoundService =>
      ({ slug, name: slug, domains: [`${slug}.com`], emails, automated: 0, visits, apps, ...(exportUrl ? { export: { url: exportUrl } } : {}) });
    const found = [f('newsletter', 300, 0), f('duolingo', 2, 10, ['Duolingo on your iPhone']), f('strava', 40, 400),
      f('goodreads', 120, 120, [], 'https://goodreads.example/export'), f('etsy', 120, 120), ...Array.from({ length: 12 }, (_, i) => f(`shop${i}`, 1, 0))];
    const top = recommended(found).map((x) => x.slug);
    assert.equal(top.length, RECOMMENDED);
    assert.deepEqual(top.slice(0, 5), ['strava', 'duolingo', 'goodreads', 'etsy', 'newsletter'],
      'an app or a lot of visits beats a pile of mail; a tie goes to the one with export steps');
    assert.deepEqual(recommended([]), []);
  });

  test('the exports start with a list of them, so you can do them in any order', () => {
    const vs = views();
    const steps = assistantSteps(vs, ['instagram', 'discord', 'reddit'], 'more');
    const ids = steps.map((s) => s.id);
    assert.equal(ids[ids.indexOf('export:discord') - 1], 'exports', 'the list comes right before the pages');
    assert.deepEqual(ids.slice(ids.indexOf('accounts'), ids.indexOf('accounts') + 3), ['accounts', 'notifications', 'exports']);
    assert.ok(assistantSteps(vs).some((s) => s.id === 'ai'), 'AI is decided in setting up, before the export pages, which offer Do It for Me');
    assert.ok(!assistantSteps(vs, [], 'more').some((s) => s.kind === 'exports'), 'no accounts, no list');
    const order = steps.filter((s) => s.kind === 'export').map((s) => s.sourceId);
    // From the list: the first not yet asked for. Jumping to the last and asking: back round to the first.
    assert.equal(nextExportStep(steps, vs), `export:${order[0]}`);
    assert.equal(nextExportStep(steps, vs, order[2]), `export:${order[0]}`);
    // Once the others are asked for or skipped, on to the step after the exports.
    const asked = views({ state: state((s) => {
      s.sources[order[0]!] = { requestedAt: hoursAgo(1) };
      s.sources[order[1]!] = { skipped: 'Not now' };
    }) });
    assert.equal(nextExportStep(steps, asked, order[0]), `export:${order[2]}`, 'skips what is handled');
    assert.equal(nextExportStep(steps, asked, order[2]), ids[ids.indexOf(`export:${order[2]}`) + 1]);
    const none = assistantSteps(vs, [], 'more');
    assert.equal(none[stepIndex(none, 'exports')].id, 'keep', 'all turned off: on past the exports, not back to the start');
    // Two left undone: Continue goes on to the other, then on past the exports, not back and forth between them.
    const after = ids[ids.indexOf(`export:${order[2]}`) + 1];
    assert.equal(nextExportStep(steps, vs, order[1], new Set([order[0]!, order[1]!])), `export:${order[2]}`);
    assert.equal(nextExportStep(steps, vs, order[2], new Set([order[0]!, order[1]!, order[2]!])), after, 'all seen: on, not round again');
    // Started in the middle (from the list): round to the ones before it not seen yet, then on.
    assert.equal(nextExportStep(steps, vs, order[2], new Set([order[1]!, order[2]!])), `export:${order[0]}`);
    assert.equal(nextExportStep(steps, vs, order[0], new Set([order[0]!, order[1]!, order[2]!])), `export:${order[1]}`, 'down the list from there: one passed over is still offered once');
  });

  test('the export pages keep their order as imports finish', () => {
    const before = assistantSteps(views(), ['discord', 'reddit'], 'more').map((s) => s.id);
    const after = assistantSteps(views({ stats: stats({ discord: { count: 3 } }) }), ['discord', 'reddit'], 'more').map((s) => s.id);
    assert.deepEqual(after, before, 'Discord collected: still the same pages in the same order');
    assert.deepEqual(assistantSteps([...views()].reverse(), ['discord', 'reddit'], 'more').map((s) => s.id), before);
  });

  test('a saved step survives the step list changing', () => {
    const steps = assistantSteps(views(), ['discord'], 'more');
    assert.equal(steps[stepIndex(steps, 'keep')].id, 'keep');
    assert.equal(steps[stepIndex(steps, 'export:spotify')].id, 'keep', 'an account dropped since: carry on after the exports');
    assert.equal(steps[stepIndex(steps, 'mail')].id, 'keep', 'a page that is gone (Outlook and other email): carry on there');
    assert.equal(steps[stepIndex(steps, 'extras')].id, 'keep');
    const setup = assistantSteps(views());
    for (const id of ['history', 'library', 'mac']) assert.equal(setup[stepIndex(setup, id)].id, 'identity', 'resume at the next decision');
    assert.equal(stepIndex(setup, undefined), 0);
    assert.equal(stepIndex(setup, 'nonsense'), 0);
  });
});
