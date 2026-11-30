// Starter pack (PLAN §9: recipes 1–6 pre-installed on first run): installed off, with input defaults, once.
import { describe, expect, it } from 'vitest';
import { contentHash } from '@once/spec';
import { installStarterPack, STARTER_IDS, starterRecipes } from '../src/shared/starter-pack';
import { local } from '../src/shared/storage';
import { chromeMock } from './chrome-mock';

describe('starter pack', () => {
  it('bundles recipes 1–6 from recipes/', () => {
    expect(STARTER_IDS).toEqual(['page-watcher', 'price-stock-alert', 'morning-digest', 'article-30s', 'bill-to-calendar', 'polite-reply']);
    expect(starterRecipes().map((r) => r.id)).toEqual(STARTER_IDS);
  });

  it('installs every valid starter recipe turned off, with input defaults and its content hash', async () => {
    const r = await installStarterPack({ allowLocalhost: true, now: 1000 });
    expect(r).toEqual({ installed: STARTER_IDS, skipped: [] });
    const all = (await local.get('installed'))!;
    expect(Object.keys(all).sort()).toEqual([...STARTER_IDS].sort());
    const polite = all['polite-reply']!;
    expect(polite).toMatchObject({ version: '1.0.0', installedAt: 1000, enabled: false, unattended: false, driver: 'dom', inputs: { tone: 'friendly' } });
    expect(polite.hash).toBe(await contentHash(polite.recipe));
    // Off means no alarm: nothing runs in the background until the person turns it on in the Library.
    expect(Object.values(all).every((i) => !i.enabled)).toBe(true);
    expect(await local.get('starterPackAt')).toBe(1000);
  });

  it('runs once: an uninstalled starter recipe stays uninstalled, and existing installs are never replaced', async () => {
    await local.set('installed', { 'polite-reply': { recipe: starterRecipes()[5]!, hash: 'mine', version: '1.0.0', inputs: { tone: 'formal' }, installedAt: 1, enabled: true, unattended: false, driver: 'dom' } });
    const first = await installStarterPack({ allowLocalhost: true, now: 5 });
    expect(first.installed).not.toContain('polite-reply');
    expect((await local.get('installed'))!['polite-reply']).toMatchObject({ hash: 'mine', enabled: true, inputs: { tone: 'formal' } });

    await local.update('installed', (all = {}) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== 'page-watcher')));
    expect(await installStarterPack({ allowLocalhost: true })).toEqual({ installed: [], skipped: [] });
    expect((await local.get('installed'))!['page-watcher']).toBeUndefined();
  });

  it('skips a recipe the validator rejects for this build, with the reason (release: no localhost patterns)', async () => {
    const r = await installStarterPack({ allowLocalhost: false });
    expect(r.skipped.map((s) => s.id)).toEqual(['article-30s']);
    expect(r.skipped[0]!.reason).toMatch(/localhost|rule/i);
    expect(r.installed).toHaveLength(5);
    expect(chromeMock().storage.local.data.installed).not.toHaveProperty('article-30s');
  });
});
