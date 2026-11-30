// App services: store binding, the message run starter, and the real wiring without Firebase (local run).
import { describe, expect, it } from 'vitest';
import { FakeAIClient } from '@once/ai';
import { ok } from '@once/spec';
import { on, type MsgOf } from '../src/shared/messages';
import { STORE_FN_NAMES, bindStore, messageRunStarter } from '../src/sidepanel/state/services';
import { createAppServices } from '../src/sidepanel/state/wiring';
import { fakeServices } from './studio-b-fixtures';

describe('bindStore', () => {
  it('applies the Firebase handle to every store-client function', () => {
    const fb = { local: true, auth: { currentUser: { uid: 'u1' } } } as never;
    const store = bindStore(fb);
    for (const k of STORE_FN_NAMES) expect(typeof store[k]).toBe('function');
    expect(store.currentUid()).toBe('u1');
    expect(store.local).toBe(true);
    expect(store.fb).toBe(fb);
  });
});

describe('messageRunStarter', () => {
  it('sends RUN and RESUME to the service worker', async () => {
    const got: unknown[] = [];
    const stop = on('sw', {
      RUN: (m: MsgOf<'RUN'>) => { got.push(m); return ok({ runId: 'run_1' }); },
      RESUME: (m: MsgOf<'RESUME'>) => { got.push(m); return ok({ runId: m.runId }); },
    });
    const runs = messageRunStarter();
    expect(await runs.start('price-stock-alert', { mode: 'foreground', dryRun: true, inputs: { url: 'https://shop.example/p' } })).toEqual(ok({ runId: 'run_1' }));
    expect(await runs.resume('run_1', 'approve')).toEqual(ok({ runId: 'run_1' }));
    expect(got).toEqual([
      { t: 'RUN', recipeId: 'price-stock-alert', mode: 'foreground', dryRun: true, inputs: { url: 'https://shop.example/p' } },
      { t: 'RESUME', runId: 'run_1', decision: 'approve' },
    ]);
    stop();
  });
});

describe('createAppServices (local, no Firebase)', () => {
  it('reports the store and configurer as unavailable with reasons, and still starts the Studio', async () => {
    const s = await createAppServices({ fbReason: 'Not connected to the store: test' });
    expect(s.store).toBeNull();
    expect(s.storeReason).toBe('Not connected to the store: test');
    expect(s.configurer).toBeNull();
    expect(s.configurerReason).toMatch(/on-device AI each run/);
    expect(s.studio).not.toBeNull();
    expect(await s.studio!.cloud.available()).toBe(false);
    expect(s.builder).not.toBeNull();
    expect(s.devPages).toBe(true);
    const plan = await s.builder!.plan({ description: 'Tell me when the price drops' });
    expect(plan).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE' } });
  });

  it('asks build consent through the dialog host before any builder call', async () => {
    const studio = fakeServices({ builderClient: new FakeAIClient('L2', [{ json: { kind: 'watch' } }]) });
    const s = await createAppServices({ studio });
    const plan = s.builder!.plan({ description: 'Tell me when the price drops' });
    await new Promise((r) => setTimeout(r, 0));
    const item = s.dialogs.current();
    expect(item?.kind).toBe('build');
    expect(item?.kind === 'build' && item.ask.preview).toContain('Tell me when the price drops');
    s.dialogs.answer(item!.id, false);
    expect(await plan).toMatchObject({ ok: false, error: { code: 'CONSENT_DECLINED' } });
    expect((studio.builderClient as FakeAIClient).calls).toHaveLength(0);
  });

  it('gives remaining cloud quota and recipe titles for dialogs', async () => {
    const s = await createAppServices({ studio: fakeServices() });
    const limit = s.studio!.policy().quotas.userDailyCloud;
    expect(await s.quotaFor!({ recipeId: 'polite-reply', purpose: 'run', preview: 'x', reason: 'y' })).toEqual({ used: 0, limit });
    await s.studio!.quota.spend('run');
    expect(await s.quotaFor!({ recipeId: 'polite-reply', purpose: 'run', preview: 'x', reason: 'y' })).toEqual({ used: 1, limit });
    const setup = s.studio!.policy().quotas.setupPerInstall;
    expect(await s.quotaFor!({ recipeId: 'polite-reply', purpose: 'configure', preview: 'x', reason: 'y' })).toEqual({ used: 0, limit: setup });
    await chrome.storage.local.set({ installed: { 'polite-reply': { recipe: { title: 'Polite reply' } } } });
    expect(await s.recipeTitle!('polite-reply')).toBe('Polite reply');
    expect(await s.recipeTitle!('missing')).toBeUndefined();
  });
});
