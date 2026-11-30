// The Studio fallback runner (LLD §15): runRecipe in the foreground in this page, no tabs, consent before cloud.
import { describe, expect, it, vi } from 'vitest';
import type { FirebaseApp } from 'firebase/app';
import { createQuotaStore, DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import { RecipeSchema, type Recipe } from '@once/spec';
import type { ConfirmRequest, HostAdapter } from '@once/runtime/context';
import politeJson from '../../../recipes/polite-reply/recipe.json';
import { NO_TABS, noTabs, studioRunner, webRunner } from '../src/studio/runner';
import { webHost } from '../src/studio/web-host';

const polite: Recipe = RecipeSchema.parse(politeJson);
const STARTER: Recipe = RecipeSchema.parse({
  specVersion: 1, id: 'my-recipe', version: '0.1.0', kind: 'transform', category: 'productivity',
  title: 'Page title', description: 'Reads the sample page and shows its title.',
  trigger: { type: 'manual' }, permissions: ['page.read'], inputs: [],
  steps: [
    { id: 'page', kind: 'code.read_page', with: {} },
    { id: 'out', kind: 'code.show', with: { text: 'Title: {{steps.page.title}}' } },
  ],
});

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; }, clear: () => m.clear(), getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null, removeItem: (k) => void m.delete(k), setItem: (k, v) => void m.set(k, String(v)),
  };
}

function host(answers: (req: ConfirmRequest) => boolean = () => true) {
  const shown: unknown[] = [];
  const asked: ConfirmRequest[] = [];
  const copied: string[] = [];
  const h: HostAdapter = {
    ...webHost({
      recipeId: 'r', storage: memoryStorage(),
      page: () => ({ text: 'Hello', html: '<p>Hello</p>', title: 'Sample page', url: 'about:blank' }),
      ui: { confirm: async (req) => { asked.push(req); return answers(req); }, show: (c) => void shown.push(c), notify: vi.fn() },
    }),
    copy: async (t) => void copied.push(t),
    online: () => true,
  };
  return { h, shown, asked, copied };
}

const fakes = () => {
  const device = new FakeAIClient('L1', { available: false, rules: [] });
  const cloud = new FakeAIClient('L2', [{ json: { text: 'Hi! Could you send the slides by 3pm? Thanks.', before: 'rude' } }]);
  const runner = webRunner({
    device, cloud, policy: () => DEFAULT_POLICY, quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }), allowLocalhost: true,
  });
  return { device, cloud, runner };
};
const signal = () => new AbortController().signal;

describe('webRunner', () => {
  it('runs a code-only recipe in the foreground on the sample page', async () => {
    const { runner } = fakes();
    const { h, shown } = host();
    const r = await runner({ recipe: STARTER, inputs: {}, host: h, signal: signal() });
    expect(r.status).toBe('ok');
    expect(shown).toEqual(['Title: Sample page']);
  });

  it('asks in the page before sending anything to the cloud, showing all of it', async () => {
    const { runner, cloud } = fakes();
    const draft = 'You still have not sent the slides. I need them by 3pm.';
    const { h, asked, shown, copied } = host();
    const r = await runner({ recipe: polite, inputs: { draft, tone: 'friendly' }, host: h, signal: signal() });
    expect(asked[0]?.kind).toBe('consent');
    expect(asked[0]?.preview).toContain(draft);
    expect(r.status).toBe('ok');
    expect(r.levels.reply).toBe('L2');
    expect(cloud.calls).toHaveLength(1);
    expect(shown).toEqual(['Hi! Could you send the slides by 3pm? Thanks.']);
    // code.copy has confirm: true, so it was asked too.
    expect(asked.map((a) => a.stepId)).toEqual(['reply', 'copy']);
    expect(copied).toEqual(['Hi! Could you send the slides by 3pm? Thanks.']);
  });

  it('sends nothing when the consent is declined', async () => {
    const { runner, cloud } = fakes();
    const { h } = host((req) => req.kind !== 'consent');
    const r = await runner({ recipe: polite, inputs: { draft: 'Send the slides now.', tone: 'brief' }, host: h, signal: signal() });
    expect(r.status).toBe('stopped');
    expect(r.error?.code).toBe('CONSENT_DECLINED');
    expect(cloud.calls).toHaveLength(0);
  });

  it('has no tabs', async () => {
    await expect(noTabs.open('http://localhost:5174/demo/shop', { background: false })).rejects.toThrow(NO_TABS);
  });
});

describe('studioRunner (what main.tsx passes as deps.runner)', () => {
  // A local config: project demo-once, no AI Logic backend. initOnce gives the same app options.
  const fb = { app: { options: { projectId: 'demo-once', apiKey: 'demo-key' } } as unknown as FirebaseApp, local: true };

  it('runs code-only recipes without a real Firebase project', async () => {
    const { h, shown } = host();
    const r = await studioRunner(fb, { allowLocalhost: true, storage: memoryStorage() })({ recipe: STARTER, inputs: {}, host: h, signal: signal() });
    expect(r.status).toBe('ok');
    expect(shown).toEqual(['Title: Sample page']);
  });

  it('reports the cloud unavailable for AI steps (with the reason) instead of crashing', async () => {
    const { h } = host();
    const r = await studioRunner(fb, { allowLocalhost: true, storage: memoryStorage() })({ recipe: polite, inputs: { draft: 'Send the slides now.' }, host: h, signal: signal() });
    expect(r.status).toBe('failed');
    expect(r.error?.code).toBe('CLOUD_UNAVAILABLE');
    expect(r.error?.message).toContain('demo');
  });
});
