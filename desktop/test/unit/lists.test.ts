import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byStep, generalBadge, inQueue, listFor, navOf, needsYou, setupBadge, setupNeeds, stepsDone, stepWord, tabBadge, todoBadge } from '../../src/shared/lists.ts';
import { progress } from '../../src/shared/progress.ts';
import { nextUp, summarize } from '../../src/shared/status.ts';
import type { SourceView } from '../../src/shared/types.ts';
import { hoursAgo, input, state, stats, views } from './helpers.ts';

const v = (id: string, section: SourceView['section'], over: Partial<SourceView> = {}) =>
  ({ id, name: id, group: 'setup', section, records: 0, optional: false, ...over }) as SourceView;
const ids = (g: { title?: string; rows: SourceView[] }[]) => g.map((x) => [x.title ?? 'main', x.rows.map((r) => r.id)]);

test('Setup Checks: to do (what holds the rest up first), then optional, then all set; its badge is the to-dos, in orange', () => {
  const all = [
    v('retention_google', 'todo', { needsYou: true }), v('identity', 'done'), v('iphone_notifications', 'todo', { optional: true }), v('python_env', 'todo'),
    v('fda', 'done'), v('retention_shell', 'todo', { needsYou: true }), v('disk_space', 'working'), v('retention_maps', 'todo', { later: true }),
    v('retention_codex', 'unavailable'), v('imessage', 'todo', { group: 'mac' }),
  ];
  assert.deepEqual(ids(listFor('setup', all)), [
    ['To do', ['retention_shell', 'retention_google', 'python_env', 'disk_space']], ['Optional', ['retention_maps', 'iphone_notifications']],
    ['All set', ['fda', 'retention_codex']],
  ], 'who you are is in General, not here');
  assert.deepEqual(setupBadge(all), { n: 3, alert: true }, 'to do, and not the one being checked, nor the optional ones');
  assert.equal(setupNeeds(all), 2, 'the ones with a dot');
  assert.deepEqual(setupBadge([v('fda', 'working'), v('disk_space', 'done')]), { n: 0, alert: false }, 'checking: nothing to do yet');
  assert.deepEqual(todoBadge(all.filter((x) => x.group === 'setup')), { n: 0, alert: false }, 'not on Sources as well');
});

test('In Progress is one list, by the step each source is on, the furthest along first', () => {
  const web = (id: string, section: SourceView['section'], over: Partial<SourceView> = {}) => v(id, section, { group: 'web', ...over });
  const act = (id: string) => ({ actions: [{ id, label: id, primary: true }] }) as Partial<SourceView>;
  const mixed = [web('instagram', 'working', { needsYou: true }), web('spotify', 'working'), web('discord', 'done', { needsYou: true }), web('reddit', 'todo'),
    web('slack', 'todo', { optional: true }), web('imessage', 'todo', { group: 'mac', blockedBy: 'fda' }), web('x', 'todo'), v('fda', 'todo', { needsYou: true }),
    web('notes', 'todo', { needsYou: true, blockedBy: 'fda' }), web('photos', 'todo', { group: 'mac' }), web('calendar', 'working', { group: 'mac', queued: true }),
    web('google', 'todo', { later: true }), web('linkedin', 'working', { onTheWay: 'ready', ...act('open-ready') })];
  const g = listFor('progress', mixed);
  assert.equal(g.length, 1);
  assert.deepEqual(g[0].rows.map((r) => [r.id, stepWord(stepsDone(r))]), [['discord', 'Read'], ['calendar', 'Reading'], ['linkedin', 'Ready'],
    ['instagram', 'Asked for'], ['spotify', 'Asked for'], ['reddit', 'Added'], ['imessage', 'Added'], ['x', 'Added'], ['notes', 'Added']],
  'within a step, what needs you first; the check a source waits on is only in Setup Checks');
  // On its way, offering to look for it early, or due by now: still only asked for. Found in Downloads: ready.
  const early = { actions: [{ id: 'agent-download', label: 'Look for It' }, { id: 'open-ready', label: 'Open the Download Page' }] } as Partial<SourceView>;
  assert.equal(stepsDone(web('discord', 'working', { waiting: true, onTheWay: 'waiting', ...early })), 2);
  assert.equal(stepsDone(web('discord', 'working', { needsYou: true, onTheWay: 'due', ...act('agent-download') })), 2);
  assert.equal(stepsDone(web('discord', 'working', { onTheWay: 'waiting', ...act('import-found') })), 3);
  // One being read now goes up with the others being read.
  assert.deepEqual(byStep(g[0].rows, (id) => id === 'spotify').slice(0, 4).map((r) => r.id), ['discord', 'calendar', 'spotify', 'linkedin']);
  assert.deepEqual(ids(listFor('more', mixed)), [['Ready to add', ['photos', 'google']], ['Optional', ['slack']]], 'not added: this Mac\'s, and an account still to be decided');
  assert.deepEqual(todoBadge(mixed), { n: 9, alert: true }, 'the badge: everything unfinished, in orange');
  assert.deepEqual(tabBadge('progress', mixed), { n: 9, alert: true }, 'on In Progress');
  assert.deepEqual(tabBadge('more', mixed), { n: 0, alert: false }, 'Add More never has one');
  assert.deepEqual(todoBadge([web('spotify', 'done')]), { n: 0, alert: false }, 'all finished: none');
});

test('a source lives in Collected once it\'s in; In Progress while it\'s in your queue; Add More until then: jumping to one goes there', () => {
  assert.equal(navOf(v('instagram', 'working', { group: 'web', needsYou: true })), 'progress');
  assert.equal(navOf(v('spotify', 'working', { group: 'web' })), 'progress', 'on its way');
  assert.equal(navOf(v('imessage', 'todo', { group: 'mac', blockedBy: 'fda' })), 'progress', 'waiting on a setup check');
  assert.equal(navOf(v('reddit', 'todo', { group: 'web' })), 'progress', 'an account on your list: up next');
  assert.equal(navOf(v('google', 'todo', { group: 'web', later: true })), 'more', 'still to be decided: one you could add');
  assert.equal(navOf(v('photos', 'todo', { group: 'mac' })), 'more', 'this Mac\'s, not added');
  assert.equal(navOf(v('photos', 'todo', { group: 'mac', queued: true })), 'progress', 'added');
  assert.equal(navOf(v('slack', 'todo', { group: 'web', optional: true })), 'more', 'set aside: optional, in Add More');
  assert.equal(navOf(v('discord', 'done', { group: 'web', needsYou: true })), 'done');
  assert.equal(navOf(v('fda', 'todo', { needsYou: true })), 'setup', 'a setup check, in Setup Checks');
  assert.equal(navOf(v('identity', 'todo')), 'general', 'who you are, in General');
  assert.equal(navOf(v('reddit', 'unavailable', { group: 'web' })), 'more', 'not collected: in Add More\'s catalog');
  assert.equal(inQueue(v('reddit', 'unavailable', { group: 'web', queued: true })), false, 'skipped: out of the queue');
  // New finds to look at: counted on General, not Setup Checks.
  const fresh = [v('identity', 'todo'), v('retention_safari', 'todo')];
  assert.deepEqual(generalBadge(fresh), { n: 1, alert: true });
  assert.equal(setupBadge(fresh).n, 1);
  assert.equal(generalBadge([v('identity', 'done')]).n, 0);
});

test('Claude stopped for a sign-in: the export stays at the step it was on, with a dot, first of those there', () => {
  const at = (status: 'running' | 'needs_you') => views({ state: state((s) => {
    Object.assign(s.settings, { aiOn: true, agentExports: true });
    s.sources.instagram = { agent: { mode: 'request', status, at: hoursAgo(0), ...(status === 'needs_you' ? { note: 'Sign in to Instagram in Chrome.' } : {}) } };
  }) });
  const find = (vs: SourceView[], id: string) => vs.find((x) => x.id === id)!;
  const running = at('running');
  const stopped = at('needs_you');
  assert.equal(find(running, 'instagram').section, 'working');
  assert.equal(find(stopped, 'instagram').section, 'working', 'the same place it was');
  assert.equal(needsYou(find(stopped, 'instagram')), true);
  const rows = (vs: SourceView[]) => listFor('progress', vs)[0].rows;
  assert.equal(stepsDone(find(stopped, 'instagram')), stepsDone(find(running, 'instagram')), 'the same step');
  const at2 = rows(stopped).filter((r) => stepsDone(r) === stepsDone(find(stopped, 'instagram')));
  assert.equal(at2[0].id, 'instagram');
  assert.equal(rows(stopped).length, rows(running).length, 'in the list once, either way');
});

test('an account on your list not asked for yet is in your queue, added, without a dot', () => {
  const vs = views();
  const discord = vs.find((x) => x.id === 'discord')!;
  assert.equal(discord.section, 'todo');
  assert.ok(!discord.needsYou);
  assert.ok(listFor('progress', vs)[0].rows.some((r) => r.id === 'discord'));
  assert.equal(stepWord(stepsDone(discord)), 'Added');
  assert.ok(!listFor('more', vs)[0].rows.some((r) => r.id === 'discord'), 'not offered to add again');
  assert.ok(!listFor('progress', vs)[0].rows.some((r) => r.group === 'web' && needsYou(r)), 'no export needs you before anything has happened');
});

test('the Dock badge counts what needs you: In Progress\'s sources and Setup Checks\' checks, each once', () => {
  for (const vs of [views(), views({ probe: undefined }), views({ stats: stats({ imessage: { count: 10 } }) })]) {
    assert.equal(summarize(vs, input().stats).needsYou, listFor('progress', vs)[0].rows.filter(needsYou).length + setupNeeds(vs));
    assert.ok(!listFor('progress', vs)[0].rows.some((r) => r.group === 'setup'));
  }
});

test('set up with just this Mac: the iPhone, accounts and history settings are not added yet, among the optional ones and not counted', () => {
  const after = views({ state: state((s) => { s.onboarding = { done: true }; }) });
  const later = after.filter((x) => x.later).map((x) => x.id);
  for (const id of ['google_takeout', 'spotify', 'other_mail', 'iphone_backup', 'retention_google']) assert.ok(later.includes(id), `${id}: ${later.join()}`);
  for (const id of ['imessage', 'disk_space', 'fda', 'identity']) assert.ok(!later.includes(id), `${id}: this Mac and setting up's own checks are what they are`);
  const todo = listFor('more', after);
  const group = (t: string) => todo.find((g) => g.title === t)!.rows.map((r) => r.id);
  assert.ok(group('Ready to add').includes('google_takeout'), 'one you could add, in Add More');
  assert.ok(!listFor('progress', after).some((g) => g.rows.some((r) => later.includes(r.id))), 'not in your queue: you haven\'t added it');
  assert.ok(group('Optional').includes('google_photos_drive'), 'an optional account stays with the optional ones');
  assert.equal(todoBadge(after).n, listFor('progress', after).reduce((n, g) => n + g.rows.length, 0), 'the badge: all that\'s in In Progress, nothing not added yet');
  // Added (Add), it's in your queue, and no longer waiting to be decided.
  const added = views({ state: state((s) => { s.onboarding = { done: true }; s.sources.google_takeout = { queuedAt: hoursAgo(0) }; }) });
  const gt = added.find((x) => x.id === 'google_takeout')!;
  assert.ok(gt.queued && !gt.later);
  assert.equal(navOf(gt), 'progress');
  assert.ok(listFor('setup', after).find((g) => g.title === 'Optional')!.rows.some((r) => r.id === 'retention_google'));
  const checks = listFor('setup', after)[0].rows;
  assert.equal(setupBadge(after).n, checks.filter((r) => r.section === 'todo').length, 'not added yet: not counted');
  assert.ok(!checks.some((r) => r.later));
  const next = nextUp(after);
  const nv = after.find((x) => x.id === next);
  assert.ok(!nv || (!nv.later && (nv.group !== 'setup' || !!nv.needsYou)), `up next: ${next}, not a check that doesn't need you, nor one not added yet`);
  assert.ok(!nv?.optional, 'nor an optional one: what\'s not added yet comes first');
  // The percentage is of what's been added; the phases to come still show what's ahead.
  const chosen = views({ state: state((s) => { s.onboarding = { done: true, chosen: ['google_takeout', 'spotify'] }; }) });
  const p = progress(after, new Date());
  assert.ok(p.applicable < progress(chosen, new Date()).applicable);
  assert.ok(p.phases.find((x) => x.id === 'request')!.total > 0 && p.phases.find((x) => x.id === 'iphone')!.total === 1);
  assert.ok(!p.phases.find((x) => x.id === 'setup')!.sourceIds.includes('retention_google'), 'setting up isn\'t waiting on the history settings');
  // Accounts chosen (the second part's Accounts page, or a setup finished before the split), or it gone through: as before.
  assert.equal(chosen.filter((x) => x.later).length, 0);
  assert.equal(views({ state: state((s) => { s.onboarding = { done: true, moreDone: true }; }) }).filter((x) => x.later).length, 0);
  // Skipped, it's the same as setting up with just this Mac; while setting up, nothing is set apart.
  assert.ok(views({ state: state((s) => { s.onboarding = { done: false, skippedAt: hoursAgo(1) }; }) }).some((x) => x.later));
  assert.equal(views().filter((x) => x.later).length, 0);
});
