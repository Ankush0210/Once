import { FakeAIClient } from '@once/ai';
import { OutSchemaSchema } from '@once/spec';
import { describe, expect, it } from 'vitest';
import { plan, PLAN_OUT, type Plan } from '../src/plan';
import { buildPlanPrompt, PAGE_CONTEXT_CHARS, pageContextText } from '../src/prompts/plan';
import { loadRecording, makeDeps } from './helpers';

const goodPlan: Plan = {
  title: 'Price and stock alert',
  summary: 'Checks a product page hourly and notifies you when the price drops below your number.',
  kind: 'watch',
  trigger: 'schedule',
  inputs: [{ key: 'url', label: 'Product page', kind: 'url' }, { key: 'target', label: 'Alert below price', kind: 'number' }],
  targets: [],
  steps: [
    { kind: 'code.fetch_page', does: 'Fetch the product page' },
    { kind: 'ai.extract', does: 'Read the price and stock', target: null },
    { kind: 'code.notify', does: 'Notify when cheaper' },
  ],
  permissions: ['net.fetch', 'notify', 'cloud.ai'],
  questions: [],
};

const input = { description: 'Tell me when the kettle on this page drops below 20.' };

describe('plan', () => {
  it('returns the plan from one L2 call and spends one build quota', async () => {
    const { deps, cloud, quota } = makeDeps([{ json: goodPlan }]);
    const r = await plan(deps, input);
    expect(r).toEqual({ ok: true, value: goodPlan });
    expect(cloud.calls).toHaveLength(1);
    expect(cloud.calls[0]!.schema).toBe(PLAN_OUT);
    expect(await quota.remaining('build')).toBe(49);
  });

  it('rejects a plan that does not match its schema', async () => {
    const { deps } = makeDeps([{ json: { ...goodPlan, kind: 'robot' } }]);
    const r = await plan(deps, input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('VERIFY_FAILED');
  });

  it('asks consent with exactly the creator data that will be sent', async () => {
    const { deps, cloud, asked } = makeDeps([{ json: goodPlan }]);
    await plan(deps, input);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.call).toBe('plan');
    expect(asked[0]!.preview).toBe(cloud.calls[0]!.prompt.userText);
    expect(cloud.calls[0]!.text).toContain(asked[0]!.preview);
  });

  it('sends nothing when consent is declined', async () => {
    const { deps, cloud, quota } = makeDeps([{ json: goodPlan }], { consent: async () => false });
    const r = await plan(deps, input);
    expect(!r.ok && r.error.code).toBe('CONSENT_DECLINED');
    expect(cloud.calls).toHaveLength(0);
    expect(await quota.remaining('build')).toBe(50);
  });

  it('stops at the build quota', async () => {
    const { deps, cloud } = makeDeps([{ json: goodPlan }], { buildLimit: 1 });
    expect((await plan(deps, input)).ok).toBe(true);
    const r = await plan(deps, input);
    expect(!r.ok && r.error.code).toBe('QUOTA_REACHED');
    expect(cloud.calls).toHaveLength(1);
  });

  it('reports cloud unavailable without calling it', async () => {
    const { deps, cloud } = makeDeps([{ json: goodPlan }]);
    cloud.setAvailable(false);
    const r = await plan(deps, input);
    expect(!r.ok && r.error.code).toBe('CLOUD_UNAVAILABLE');
    expect(cloud.calls).toHaveLength(0);
  });

  it('passes cloud errors through without spending quota', async () => {
    const { deps, quota } = makeDeps([{ fail: 'timeout' }]);
    const r = await plan(deps, input);
    expect(!r.ok && r.error.code).toBe('TIMEOUT');
    expect(await quota.remaining('build')).toBe(50);
  });

  it('refuses an on-device client', async () => {
    const { deps } = makeDeps([], { cloud: new FakeAIClient('L1', [{ json: goodPlan }]) });
    const r = await plan(deps, input);
    expect(!r.ok && r.error.code).toBe('INTERNAL');
  });

  it('PLAN_OUT is a valid OutSchema', () => {
    expect(OutSchemaSchema.safeParse(PLAN_OUT).success).toBe(true);
  });
});

describe('plan prompt', () => {
  const page = {
    url: 'https://shop.example.org/p/kettle', title: 'Blue kettle',
    candidates: [{ cid: 'c1', role: 'heading', name: 'Blue kettle', region: 'main', near: '' }, { cid: 'c2', role: 'button', name: 'Add to basket', region: 'main', near: '24.99' }],
  };

  it('carries the catalog, the hard rules and the input', () => {
    const p = buildPlanPrompt({ ...input, pageContext: page });
    expect(p.text).toContain('Step catalog');
    expect(p.text).toContain('Hard rules:');
    expect(p.text).toContain('code.fetch_page | url, selector?');
    expect(p.userText).toContain(input.description);
    expect(p.userText).toContain('c2|button|Add to basket|main|near:24.99');
    expect(p.estTokens).toBe(Math.ceil(p.text.length / 3.5));
  });

  it('keeps the page context to 3,000 chars', () => {
    const big = { ...page, text: 'x'.repeat(10_000) };
    expect(pageContextText(big).length).toBe(PAGE_CONTEXT_CHARS + 1);
  });

  it('includes the code-made recording summary', () => {
    const p = buildPlanPrompt({ description: 'Reorder my groceries', recording: loadRecording() });
    expect(p.userText).toContain('repeat 2 times over typed values ["oat milk","coffee beans"]');
  });

  it('matches the snapshot', () => {
    expect(buildPlanPrompt({ ...input, pageContext: page }).text).toMatchSnapshot();
  });
});
