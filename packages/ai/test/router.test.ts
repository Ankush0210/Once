import { err, ok, onceError, type AIStep, type Binding, type Json, type Recipe, type Result, type Rule } from '@once/spec';
import { describe, expect, it, vi } from 'vitest';
import {
  createQuotaStore,
  createRouter,
  DEFAULT_POLICY,
  FakeAIClient,
  memoryConsentStore,
  verifier,
  type ConsentChoice,
  type FakeRule,
  type Policy,
  type QueuedStep,
  type RouterCtx,
  type StepOutcome,
  LEDGER_PREVIEW_CHARS,
} from '../src/index';
import { aiStep } from './helpers';

const PAGE_TEXT = 'Blue kettle. Price 24.99 EUR. In stock.';
const GOOD = { price: 24.99, inStock: true };
const BAD = { price: 99.99, inStock: true };                 // not grounded in the page
const pass: FakeRule[] = [{ json: GOOD }];
const failThenPass: FakeRule[] = [{ json: BAD, times: 1 }, { json: GOOD }];
const failTwice: FakeRule[] = [{ json: BAD }];

const grounded = (over: Partial<AIStep> = {}): AIStep =>
  aiStep({ checks: [{ type: 'grounded', fields: ['price'] }], ...over });

function binding(over: Partial<Binding> = {}): Binding {
  const rules: Rule[] = [{ field: 'price', from: { css: '.price' }, parse: 'price' }];
  return {
    recipeId: 'price-watch', recipeVersion: '1.0.0', bindingId: 'product', url: 'http://localhost:5174/demo-pages/product',
    rules, createdAt: 0, createdBy: 'L1', tested: { at: 0, pageHash: 'h' }, status: 'ok', staleCount: 0, ...over,
  };
}

type RulesOut = Result<Record<string, Json>, { field: string; reason: string }>;

interface Case {
  n: number;
  name: string;
  step?: AIStep;
  input?: string;
  device?: FakeRule[];
  deviceAvailable?: boolean;
  cloud?: FakeRule[];
  cloudAvailable?: boolean;
  online?: boolean;
  policy?: Partial<Policy>;
  consent?: ConsentChoice;
  askOk?: boolean;
  mode?: RouterCtx['mode'];
  bindings?: Record<string, Binding>;
  rules?: RulesOut;
  quotaLimit?: number;
  expect: {
    ok: boolean;
    level?: StepOutcome['level'];
    attempt?: number;
    code?: string;
    L1: number;
    L2: number;
    reason?: RegExp;
    queued?: number;
    asked?: number;
    leftDevice?: boolean;
  };
  after?: (s: Setup, out: StepOutcome) => void;
}

const compiled = grounded({ compile: { binding: 'product', source: '{{steps.page.html}}' } });

const CASES: Case[] = [
  { n: 1, name: 'valid binding, rules pass', step: compiled, bindings: { product: binding() }, rules: ok({ price: 24.99, inStock: true }),
    expect: { ok: true, level: 'L0', attempt: 0, L1: 0, L2: 0, reason: /binding rules passed/ } },
  { n: 2, name: 'binding rules fail, device pass', step: compiled, bindings: { product: binding({ staleCount: 0 }) },
    rules: err({ field: 'price', reason: 'price not found' }), device: pass, policy: { healAfterFailures: 2 },
    expect: { ok: true, level: 'L1', attempt: 1, L1: 1, L2: 0, reason: /^binding rule failed \(price: price not found\) → Nano passed$/ },
    after: (s, out) => {
      expect(s.bindings.product).toMatchObject({ staleCount: 1, status: 'ok' });
      expect(out.staleBinding).toBe('product');
      expect(s.onStale).toHaveBeenCalledWith(s.bindings.product);
    } },
  { n: 3, name: 'no binding, device pass first', device: pass,
    expect: { ok: true, level: 'L1', attempt: 1, L1: 1, L2: 0, reason: /^Nano passed$/, leftDevice: false } },
  { n: 4, name: 'device fail then pass', device: failThenPass,
    expect: { ok: true, level: 'L1', attempt: 2, L1: 2, L2: 0, reason: /^Nano failed \(grounded \(price\).*\) → Nano retry passed$/ },
    after: (s) => expect(s.device.calls[1]!.text).toContain('Your previous answer failed: grounded (price)') },
  { n: 5, name: 'device fail ×2, consent yes', device: failTwice, cloud: pass, askOk: true,
    expect: { ok: true, level: 'L2', attempt: 3, L1: 2, L2: 1, asked: 1, leftDevice: true, reason: /^device failed: grounded \(price\).* → cloud passed$/ },
    after: (s, out) => {
      expect(s.ask.mock.calls[0]![0]).toMatchObject({ purpose: 'run', recipeId: 'price-watch', stepId: 'facts', preview: PAGE_TEXT });
      expect(out.sentPreview).toBe(PAGE_TEXT);
      expect(s.device.calls[0]!.text).not.toContain('previous answer failed');
      expect(s.cloud.calls[0]!.text).not.toContain('previous answer failed');
    } },
  { n: 6, name: 'device fail ×2, consent no', device: failTwice, cloud: pass, askOk: false,
    expect: { ok: false, code: 'CONSENT_DECLINED', L1: 2, L2: 0, asked: 1, leftDevice: false } },
  { n: 7, name: 'device fail ×2, local_only', step: grounded({ route: 'local_only' }), device: failTwice, cloud: pass,
    expect: { ok: false, code: 'VERIFY_FAILED', level: 'L1', attempt: 2, L1: 2, L2: 0, asked: 0 } },
  { n: 8, name: 'device unavailable, cloud ok', deviceAvailable: false, cloud: pass, consent: 'always',
    expect: { ok: true, level: 'L2', attempt: 3, L1: 0, L2: 1, reason: /^device unavailable → cloud passed$/ } },
  { n: 9, name: 'device unavailable, offline', deviceAvailable: false, cloud: pass, online: false,
    expect: { ok: false, code: 'OFFLINE_QUEUED', L1: 0, L2: 0, queued: 1 },
    after: (s) => expect(s.queued[0]).toMatchObject({ runId: 'run-1', recipeId: 'price-watch', stepId: 'facts', input: PAGE_TEXT, at: 1000 }) },
  { n: 10, name: 'input over token limit', step: grounded({ maxInputChars: 40_000 }), input: `${PAGE_TEXT} ${'filler words '.repeat(2400)}`,
    device: pass, cloud: pass, consent: 'always',
    expect: { ok: true, level: 'L2', L1: 0, L2: 1, reason: /^input over device token limit \(\d+ > 8000\) → cloud passed$/ } },
  { n: 11, name: 'unsupported language', input: 'Синий чайник. Цена 24.99 евро. В наличии, доставка завтра, хорошая цена.',
    device: pass, cloud: pass, consent: 'always',
    expect: { ok: true, level: 'L2', L1: 0, L2: 1, reason: /^unsupported language \(ru\) → cloud passed$/ } },
  { n: 12, name: 'quota reached after device fails', device: failTwice, cloud: pass, consent: 'always', quotaLimit: 0,
    expect: { ok: false, code: 'QUOTA_REACHED', L1: 2, L2: 0 } },
  { n: 13, name: 'cloud_only', step: grounded({ route: 'cloud_only' }), device: pass, cloud: pass, consent: 'always',
    expect: { ok: true, level: 'L2', attempt: 3, L1: 0, L2: 1, reason: /^route cloud_only → cloud passed$/ },
    after: (s) => expect(s.device.calls).toHaveLength(0) },
  { n: 14, name: 'cloud_first, cloud disabled by policy', step: grounded({ route: 'cloud_first' }), device: pass, cloud: pass,
    policy: { cloudEnabled: false },
    expect: { ok: true, level: 'L1', attempt: 1, L1: 1, L2: 0 } },
  { n: 15, name: 'cloud result fails verifier', device: failTwice, cloud: failTwice, consent: 'always',
    expect: { ok: false, code: 'VERIFY_FAILED', level: 'L2', attempt: 3, L1: 2, L2: 1, leftDevice: true } },
  { n: 16, name: 'device timeout then pass', device: [{ fail: 'timeout', times: 1 }, { json: GOOD }],
    expect: { ok: true, level: 'L1', attempt: 2, L1: 2, L2: 0, reason: /^Nano failed \(timeout: .*\) → Nano retry passed$/ } },
  { n: 17, name: "background, consent 'ask'", mode: 'background', device: failTwice, cloud: pass, consent: 'ask',
    expect: { ok: false, code: 'OFFLINE_QUEUED', L1: 2, L2: 0, asked: 0, queued: 1, leftDevice: false },
    after: (s, out) => {
      expect(s.queued[0]!.reason).toMatch(/^needs consent for cloud AI: device failed/);
      expect(!out.ok && out.error.detail).toEqual({ queued: 'consent' });
    } },
  { n: 18, name: 'offline after device fails ×2', device: failTwice, cloud: pass, online: false, consent: 'always',
    expect: { ok: false, code: 'OFFLINE_QUEUED', level: 'L1', attempt: 2, L1: 2, L2: 0, queued: 1 } },
  { n: 19, name: "stale binding (status 'stale')", step: compiled, bindings: { product: binding({ status: 'stale', staleCount: 1 }) },
    rules: ok({ price: 24.99, inStock: true }), device: pass,
    expect: { ok: true, level: 'L1', attempt: 1, L1: 1, L2: 0, reason: /^Nano passed$/ },
    after: (s, out) => {
      expect(s.apply).not.toHaveBeenCalled();
      expect(s.bindings.product!.staleCount).toBe(1);
      expect(out.staleBinding).toBeUndefined();
    } },
  { n: 20, name: 'kill switch', device: pass, cloud: pass, policy: { killSwitch: ['price-watch'] },
    expect: { ok: false, code: 'DISABLED', L1: 0, L2: 0 } },
];

interface Setup {
  device: FakeAIClient;
  cloud: FakeAIClient;
  ask: ReturnType<typeof vi.fn>;
  apply: ReturnType<typeof vi.fn>;
  onStale: ReturnType<typeof vi.fn>;
  queued: QueuedStep[];
  bindings: Record<string, Binding>;
  run: () => Promise<StepOutcome>;
}

const recipe: Pick<Recipe, 'id' | 'permissions' | 'cloud'> = { id: 'price-watch', permissions: ['cloud.ai'], cloud: { allow: true } };

function setup(c: Partial<Case> = {}): Setup {
  const device = new FakeAIClient('L1', { available: c.deviceAvailable ?? true, rules: c.device ?? [] });
  const cloud = new FakeAIClient('L2', { available: c.cloudAvailable ?? true, rules: c.cloud ?? [] });
  const policy: Policy = { ...DEFAULT_POLICY, ...c.policy };
  const ask = vi.fn(async () => ({ ok: c.askOk ?? true }));
  const apply = vi.fn((): RulesOut => c.rules ?? ok({}));
  const onStale = vi.fn(async () => {});
  const queued: QueuedStep[] = [];
  const bindings = structuredClone(c.bindings ?? {});
  const router = createRouter({
    device, cloud, verifier, policy: () => policy,
    consent: { store: memoryConsentStore(c.consent ? { 'price-watch': { run: c.consent } } : {}), ask },
    online: () => c.online ?? true,
    quota: createQuotaStore({ limits: () => ({ ...policy.quotas, userDailyCloud: c.quotaLimit ?? 50 }) }),
    queue: async (q) => { queued.push(q); },
    rules: { apply, parseDoc: () => ({}) as Document },
    onStale,
  });
  const ctx: RouterCtx = {
    runId: 'run-1', mode: c.mode ?? 'foreground', recipe, bindings, now: () => 1000,
    resolve: (t) => (t === '{{steps.page.html}}' ? '<p class="price">24.99 EUR</p>' : ''),
  };
  return { device, cloud, ask, apply, onStale, queued, bindings, run: () => router.runStep(c.step ?? grounded(), c.input ?? PAGE_TEXT, ctx) };
}

describe('router: cloud not available (no real Firebase config)', () => {
  it('never asks consent for a cloud call that cannot happen, and says why', async () => {
    const s = setup({ device: failTwice, cloud: pass, cloudAvailable: false });
    const out = await s.run();
    expect(out).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE' }, level: 'L1', attempt: 2, calls: { L1: 2, L2: 0 } });
    expect(s.ask).not.toHaveBeenCalled();
    expect(s.cloud.calls).toHaveLength(0);
    expect(out.reason).toMatch(/cloud AI is not available/);
    expect(!out.ok && out.error.message).toBe('cloud AI is not available: it needs a real Firebase config');
  });

  it('device unavailable too: CLOUD_UNAVAILABLE with no calls and no dialog', async () => {
    const s = setup({ deviceAvailable: false, cloud: pass, cloudAvailable: false, consent: 'ask' });
    const out = await s.run();
    expect(out).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE' }, calls: { L1: 0, L2: 0 } });
    expect(s.ask).not.toHaveBeenCalled();
  });
});

describe('router (LLD §5.3)', () => {
  it.each(CASES)('$n. $name', async (c) => {
    const s = setup(c);
    const out = await s.run();
    const e = c.expect;
    expect(out.ok, out.ok ? '' : out.error.message).toBe(e.ok);
    if (!out.ok) expect(out.error).toMatchObject({ code: e.code, stepId: 'facts' });
    if (out.ok) expect(out.value).toEqual(GOOD);
    if ('level' in e) expect(out.level).toBe(e.level);
    if ('attempt' in e) expect(out.attempt).toBe(e.attempt);
    expect(s.device.calls).toHaveLength(e.L1);
    expect(s.cloud.calls).toHaveLength(e.L2);
    expect(out.calls).toEqual({ L1: e.L1, L2: e.L2 });
    if (e.reason) expect(out.reason).toMatch(e.reason);
    expect(s.queued).toHaveLength(e.queued ?? 0);
    if (e.asked !== undefined) expect(s.ask).toHaveBeenCalledTimes(e.asked);
    expect(out.leftDevice).toBe(e.leftDevice ?? e.L2 > 0);
    c.after?.(s, out);
  });
});

describe('router details', () => {
  it('marks a binding stale once staleCount reaches healAfterFailures', async () => {
    const s = setup({ step: compiled, bindings: { product: binding() }, rules: err({ field: 'price', reason: 'price not found' }), device: pass });
    const out = await s.run();
    expect(out).toMatchObject({ ok: true, level: 'L1', staleBinding: 'product' });
    expect(s.bindings.product).toMatchObject({ staleCount: 1, status: 'stale' });
  });

  it('L0 output that fails the verifier falls through to the device and marks stale', async () => {
    const s = setup({ step: compiled, bindings: { product: binding() }, rules: ok({ price: 5, inStock: true }), device: pass });
    const out = await s.run();
    expect(out).toMatchObject({ ok: true, level: 'L1', staleBinding: 'product' });
    expect(out.reason).toMatch(/^binding rule failed \(grounded \(price\).*\) → Nano passed$/);
    expect(s.apply).toHaveBeenCalledWith('<p class="price">24.99 EUR</p>', binding().rules, expect.any(Function));
  });

  it('a binding without rules skips L0', async () => {
    const s = setup({ step: compiled, bindings: { product: binding({ rules: undefined }) }, device: pass });
    expect(await s.run()).toMatchObject({ ok: true, level: 'L1' });
    expect(s.apply).not.toHaveBeenCalled();
  });

  it("'never' consent declines without asking, even in the background", async () => {
    const s = setup({ mode: 'background', device: failTwice, cloud: pass, consent: 'never' });
    const out = await s.run();
    expect(out).toMatchObject({ ok: false, error: { code: 'CONSENT_DECLINED' } });
    expect(s.ask).not.toHaveBeenCalled();
    expect(s.queued).toHaveLength(0);
  });

  it('a recipe without the cloud.ai permission never leaves the device', async () => {
    const s = setup({ device: failTwice, cloud: pass, consent: 'always' });
    const router = createRouter({
      device: s.device, cloud: s.cloud, verifier, policy: () => DEFAULT_POLICY,
      consent: { store: memoryConsentStore({ 'price-watch': { run: 'always' } }), ask: s.ask },
      online: () => true, quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }), queue: async () => {},
      rules: { apply: s.apply, parseDoc: () => ({}) as Document },
    });
    const out = await router.runStep(grounded(), PAGE_TEXT, { runId: 'r', mode: 'foreground', recipe: { id: 'price-watch', permissions: [] }, bindings: {}, resolve: () => '' });
    expect(out).toMatchObject({ ok: false, error: { code: 'VERIFY_FAILED' } });
    expect(s.cloud.calls).toHaveLength(0);
  });

  it('spends one run quota per cloud call', async () => {
    const s = setup({ deviceAvailable: false, cloud: pass, consent: 'always', quotaLimit: 1 });
    expect(await s.run()).toMatchObject({ ok: true, level: 'L2' });
    expect(await s.run()).toMatchObject({ ok: false, error: { code: 'QUOTA_REACHED' } });
    expect(s.cloud.calls).toHaveLength(1);
  });

  it('cloud_only refuses when cloud is off instead of calling it', async () => {
    const s = setup({ step: grounded({ route: 'cloud_only' }), cloud: pass, consent: 'always', policy: { cloudEnabled: false } });
    expect(await s.run()).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE' } });
    expect(s.cloud.calls).toHaveLength(0);
  });

  it('cloud_only offline is queued', async () => {
    const s = setup({ step: grounded({ route: 'cloud_only' }), cloud: pass, online: false });
    expect(await s.run()).toMatchObject({ ok: false, error: { code: 'OFFLINE_QUEUED' } });
    expect(s.queued).toHaveLength(1);
  });

  it('cloud_first with cloud allowed goes straight to cloud', async () => {
    const s = setup({ step: grounded({ route: 'cloud_first' }), device: pass, cloud: pass, consent: 'always' });
    expect(await s.run()).toMatchObject({ ok: true, level: 'L2', reason: 'route cloud_first → cloud passed' });
    expect(s.device.calls).toHaveLength(0);
  });

  it('device unavailable and local_only gives DEVICE_UNAVAILABLE with the reason', async () => {
    const s = setup({ step: grounded({ route: 'local_only' }), deviceAvailable: false, cloud: pass, consent: 'always' });
    const out = await s.run();
    expect(out).toMatchObject({ ok: false, error: { code: 'DEVICE_UNAVAILABLE', message: expect.stringContaining('device unavailable') } });
    expect(s.cloud.calls).toHaveLength(0);
  });

  it('a cloud error is passed through', async () => {
    const s = setup({ deviceAvailable: false, cloud: [{ fail: 'error' }], consent: 'always' });
    expect(await s.run()).toMatchObject({ ok: false, level: 'L2', error: { code: 'CLOUD_UNAVAILABLE' }, leftDevice: true });
  });

  it('a cloud timeout counts as a verify failure', async () => {
    const s = setup({ deviceAvailable: false, cloud: [{ fail: 'timeout' }], consent: 'always' });
    const out = await s.run();
    expect(out).toMatchObject({ ok: false, error: { code: 'VERIFY_FAILED' }, failedChecks: ['timeout'] });
  });

  it('an agree check pays for a second device answer and fails when it differs', async () => {
    const step = aiStep({ checks: [{ type: 'agree', fields: ['price'] }], route: 'local_only' });
    const s = setup({ step, device: [{ json: GOOD, times: 1 }, { json: BAD, times: 1 }, { json: GOOD }] });
    const out = await s.run();
    // attempt 1: GOOD vs BAD disagree; attempt 2: GOOD vs GOOD agree.
    expect(out).toMatchObject({ ok: true, level: 'L1', attempt: 2 });
    expect(s.device.calls).toHaveLength(4);
    expect(out.calls).toEqual({ L1: 4, L2: 0 });
  });

  it('reports verdict and failed checks for the ledger', async () => {
    const s = setup({ step: grounded({ route: 'local_only' }), device: failTwice });
    const out = await s.run();
    expect(out).toMatchObject({ verdict: 'fail', failedChecks: ['grounded'] });
    const okOut = await setup({ device: pass }).run();
    expect(okOut).toMatchObject({ verdict: 'pass', failedChecks: [] });
  });

  it('passes the run signal to the clients', async () => {
    const s = setup({ device: pass });
    const signal = new AbortController().signal;
    const router = createRouter({
      device: s.device, cloud: s.cloud, verifier, policy: () => DEFAULT_POLICY,
      consent: { store: memoryConsentStore(), ask: s.ask }, online: () => true,
      quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }), queue: async () => {},
      rules: { apply: () => err(onceError('STEP_FAILED', 'x')), parseDoc: () => ({}) as Document },
    });
    await router.runStep(grounded(), PAGE_TEXT, { runId: 'r', mode: 'test', recipe, bindings: {}, resolve: () => '', signal });
    expect(s.device.calls[0]!.opts?.signal).toBe(signal);
  });

  it('passes the step image (env.image) to the device and to the cloud', async () => {
    const image = { mime: 'image/png' as const, data: 'iVBORw0KGgo=' };
    const mk = (s: Setup) => createRouter({
      device: s.device, cloud: s.cloud, verifier, policy: () => DEFAULT_POLICY,
      consent: { store: memoryConsentStore({ 'price-watch': { run: 'always' } }), ask: s.ask }, online: () => true,
      quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }), queue: async () => {},
      rules: { apply: () => err(onceError('STEP_FAILED', 'x')), parseDoc: () => ({}) as Document },
    });
    const ctx: RouterCtx = { runId: 'r', mode: 'foreground', recipe, bindings: {}, resolve: () => '' };
    const d = setup({ device: pass });
    await mk(d).runStep(grounded(), PAGE_TEXT, ctx, { image });
    expect(d.device.calls[0]!.opts?.image).toBe(image);
    const c = setup({ deviceAvailable: false, cloud: pass });
    expect(await mk(c).runStep(grounded(), PAGE_TEXT, ctx, { image })).toMatchObject({ ok: true, level: 'L2' });
    expect(c.cloud.calls[0]!.opts?.image).toBe(image);
    // No image: no image option at all.
    const n = setup({ device: pass });
    await mk(n).runStep(grounded(), PAGE_TEXT, ctx);
    expect(n.device.calls[0]!.opts).not.toHaveProperty('image');
  });
});

describe('router consent preview', () => {
  it('shows the full user text sent to the cloud, not the first 500 chars; only the ledger copy is cut and labeled', async () => {
    // Long inputs are exactly the ones that go to the cloud (over the device token limit).
    const input = `${PAGE_TEXT} ${'filler words '.repeat(2400)}`;
    const s = setup({ step: grounded({ maxInputChars: 40_000 }), input, device: pass, cloud: pass, askOk: true });
    const out = await s.run();
    expect(out).toMatchObject({ ok: true, level: 'L2' });
    const sent = s.cloud.calls[0]!.prompt;
    const shown = s.ask.mock.calls[0]![0].preview as string;
    expect(shown.length).toBeGreaterThan(LEDGER_PREVIEW_CHARS);
    expect(shown).toBe(sent.userText);
    expect(shown).toBe(input);
    expect(sent.text).toContain(shown);
    expect(out.sentPreview!.startsWith(input.slice(0, LEDGER_PREVIEW_CHARS))).toBe(true);
    expect(out.sentPreview).toMatch(new RegExp(`truncated: first ${LEDGER_PREVIEW_CHARS} of ${input.length} chars`));
  });
});
