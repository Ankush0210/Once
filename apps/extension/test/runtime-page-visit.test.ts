// page_visit triggers (PLAN §9.1): opening a page that matches an enabled recipe's urlPatterns starts a background
// run with {{trigger.url}} and the tab; a manual run of a page_visit recipe uses the active tab's URL.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ok, RecipeSchema } from '@once/spec';
import type { RunResult } from '@once/runtime';
import article from '../../../recipes/article-30s/recipe.json';
import { runWindowHandlers } from '../src/drivers/run-window';
import { offscreenHandlers } from '../src/offscreen/handlers';
import { startRun } from '../src/run/start-run';
import { on } from '../src/shared/messages';
import { local, session } from '../src/shared/storage';
import { initNotifications } from '../src/sw/notifications';
import { initPageVisits, onPageVisit, pageVisitRecipes, urlMatchesPattern } from '../src/sw/page-visit';
import { startRouter } from '../src/sw/router';
import { initTabs } from '../src/sw/tabs';
import { install, testEnv, type TestEnv } from './runtime-fixtures';
import { fakeBrowser, type FakeBrowser } from './runtime-world';

const ARTICLE = 'http://localhost:5174/demo-pages/article?id=pool';
const recipe = () => RecipeSchema.parse(article);
const SUMMARY = { summary: 'The town pool reopens on Monday with longer hours for swimmers.', points: ['Reopens Monday'], topic: 'local' };

let b: FakeBrowser;
let stops: (() => void)[] = [];
let results: RunResult[];

function wire(env: TestEnv) {
  results = [];
  stops.push(startRouter({ ...runWindowHandlers }));
  stops.push(on('offscreen', offscreenHandlers(async () => env)));
  stops.push(on('panel', { RUN_RESULT: (m) => { results.push(m.result as RunResult); return ok(undefined); } }));
  initTabs();
  initNotifications();
}
const nth = (n: number) => vi.waitFor(() => { if (results.length < n) throw new Error(`waiting for run ${n}`); return results[n - 1]!; }, { timeout: 8000 });
const notifiedUrls = async () => Object.entries(b.m.storage.session.data).filter(([k]) => k.startsWith('notif:')).map(([, v]) => (v as { url?: string }).url);

beforeEach(() => { b = fakeBrowser(); });
afterEach(() => { stops.forEach((s) => s()); stops = []; });

describe('URL patterns', () => {
  it('matches Chrome-style wildcards on http(s) pages only', () => {
    expect(urlMatchesPattern(ARTICLE, 'http://localhost:5174/demo-pages/article*')).toBe(true);
    expect(urlMatchesPattern('http://localhost:5174/demo-pages/bill', 'http://localhost:5174/demo-pages/article*')).toBe(false);
    expect(urlMatchesPattern('https://news.example/a/b', '*://news.example/*')).toBe(true);
    expect(urlMatchesPattern('https://news.example.evil.test/a', '*://news.example/*')).toBe(false);
    expect(urlMatchesPattern('chrome://settings', '*')).toBe(false);
  });

  it('picks enabled page_visit recipes whose patterns match; act recipes need unattended', async () => {
    const inst = { recipe: recipe(), enabled: true, unattended: false } as never;
    expect(pageVisitRecipes({ a: inst }, ARTICLE)).toHaveLength(1);
    expect(pageVisitRecipes({ a: { ...(inst as object), enabled: false } as never }, ARTICLE)).toHaveLength(0);
    const act = RecipeSchema.parse({ ...article, id: 'act-visit', kind: 'act', permissions: ['act.sites'], sites: ['http://localhost:5174/*'], steps: [{ id: 'o', kind: 'act.open', with: { url: '{{trigger.url}}' } }] });
    expect(pageVisitRecipes({ a: { recipe: act, enabled: true, unattended: false } as never }, ARTICLE)).toHaveLength(0);
  });
});

describe('page_visit runs', () => {
  it('opening a matching page runs article-30s in the background with trigger.url and that tab', async () => {
    const env = testEnv({ device: [{ json: SUMMARY }] });
    wire(env);
    initPageVisits();
    await install(recipe(), {});
    const tab = await b.m.tabs.create({ url: ARTICLE, active: true });
    const r = await nth(1);
    expect(r).toMatchObject({ status: 'ok' });
    expect(env.device.calls).toHaveLength(1);
    expect(await notifiedUrls()).toEqual([ARTICLE]);       // {{trigger.url}} filled in
    expect(b.m.tabsById.has(tab.id)).toBe(true);           // the person's tab is left alone
  });

  it('does nothing for other pages, turned-off recipes, ungranted sites, run tabs and a repeated load', async () => {
    const env = testEnv({ device: [{ json: SUMMARY }] });
    wire(env);
    await install(recipe(), {});
    const tab = await b.m.tabs.create({ url: 'http://localhost:5174/demo-pages/bill', active: true });
    expect(await onPageVisit(tab.id, 'http://localhost:5174/demo-pages/bill', 1)).toEqual([]);

    await session.set('runTabs', { run_x: [tab.id] });
    expect(await onPageVisit(tab.id, ARTICLE, 10_000)).toEqual([]);
    await session.set('runTabs', {});

    const perms = (b.m as unknown as { permissions: { contains: ReturnType<typeof vi.fn> } }).permissions;
    perms.contains.mockResolvedValueOnce(false);
    expect(await onPageVisit(tab.id, `${ARTICLE}&a=1`, 20_000)).toEqual([]);

    await local.update('installed', (i = {}) => ({ ...i, 'article-30s': { ...i['article-30s']!, enabled: false } }));
    expect(await onPageVisit(tab.id, `${ARTICLE}&a=2`, 30_000)).toEqual([]);
    await local.update('installed', (i = {}) => ({ ...i, 'article-30s': { ...i['article-30s']!, enabled: true } }));

    expect(await onPageVisit(tab.id, ARTICLE, 40_000)).toEqual(['article-30s']);
    expect(await onPageVisit(tab.id, ARTICLE, 40_500)).toEqual([]);   // the same load reported twice
    await nth(1);
    expect(results).toHaveLength(1);
  });

  it('a manual run of a page_visit recipe uses the active tab as trigger.url', async () => {
    const env = testEnv({ device: [{ json: SUMMARY }] });
    wire(env);
    await install(recipe(), {});
    await b.m.tabs.create({ url: ARTICLE, active: true });
    await b.settle();
    const r = await startRun({ recipeId: 'article-30s', mode: 'foreground' }, env);
    expect(r.status).toBe('ok');
    expect(await notifiedUrls()).toEqual([ARTICLE]);
  });

  it('read_page refuses a trigger tab that moved to another page', async () => {
    const env = testEnv({ device: [{ json: SUMMARY }] });
    wire(env);
    await install(recipe(), {});
    const tab = await b.m.tabs.create({ url: 'http://localhost:5174/demo-pages/bill', active: true });
    await b.settle();
    const r = await startRun({ recipeId: 'article-30s', mode: 'background', triggerUrl: ARTICLE, tabId: tab.id }, env);
    expect(r).toMatchObject({ status: 'failed', error: { message: expect.stringMatching(/page changed/) } });
    expect(env.device.calls).toHaveLength(0);
  });
});
