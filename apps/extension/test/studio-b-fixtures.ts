// Shared fixtures for the studio-b tests: a data recipe, an act recipe on a two-layout fake shop, a tiny tab driver
// and stand-in act executors (the real ones are card A15). The act fakes only exist to drive the bench and debugger.
import { act as reactAct, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DEFAULT_POLICY, FakeAIClient, createQuotaStore, memoryConsentStore } from '@once/ai';
import { registerStep, type ElementHandle, type Outline, type StepHandler, type TabDriver } from '@once/runtime';
import { PLACEHOLDER_PNG } from '@once/runtime/testing/fake-host';
import {
  ok, onceError, RecipeSchema, type ActStep, type Binding, type Fingerprint, type ImageRef, type Level, type Locator, type Recipe,
  type TestCase,
} from '@once/spec';
import type { Draft } from '../src/shared/keys';
import type { BenchEnv } from '../src/sidepanel/state/studio-test-runner';
import type { StudioServices } from '../src/sidepanel/state/studio-test-services';

export const SHOP = 'http://localhost:5174/demo/shop/';

export const dataRecipe = (): Recipe => RecipeSchema.parse({
  specVersion: 1, id: 'price-check', version: '1.0.0', kind: 'watch', category: 'shopping', title: 'Price check',
  description: 'Reads the price and stock of a product page.', trigger: { type: 'manual' },
  permissions: ['net.fetch', 'cloud.ai'],
  inputs: [{ key: 'url', label: 'Product page', kind: 'url', required: true, scope: 'install' }],
  setup: { bindings: [{ id: 'product', purpose: 'Price and stock on the page', page: '{{inputs.url}}', kind: 'fields',
    fields: [{ name: 'price', description: 'price', parse: 'price', required: true }, { name: 'inStock', description: 'stock', parse: 'match', required: true }] }] },
  steps: [
    { id: 'page', kind: 'code.fetch_page', with: { url: '{{inputs.url}}' } },
    { id: 'facts', kind: 'ai.extract', instruction: 'Extract the price as a number and whether it is in stock.', input: '{{steps.page.text}}',
      output: { type: 'object', properties: { price: { type: 'number' }, inStock: { type: 'boolean' } }, required: ['price', 'inStock'] },
      route: 'local_first', checks: [{ type: 'grounded', fields: ['price'] }], compile: { binding: 'product', source: '{{steps.page.html}}' } },
  ],
});

export const productBinding = (): Binding => ({
  recipeId: 'price-check', recipeVersion: '1.0.0', bindingId: 'product', url: 'https://shop.example/p',
  rules: [{ field: 'price', from: { css: '.price' }, parse: 'price' }, { field: 'inStock', from: { css: '.stock' }, parse: 'match', match: ['in stock'] }],
  createdAt: 1, createdBy: 'L1', tested: { at: 1, pageHash: 'x' }, status: 'ok', staleCount: 0,
});

export const dataCase = (id: string, over: Partial<TestCase> = {}): TestCase => ({
  id, name: `case ${id}`, kind: 'data', inputs: { url: 'https://shop.example/p' },
  source: { text: 'Blue kettle. Now 24.99. In stock.' }, expected: { 'facts.price': 24.99, 'facts.inStock': true }, ...over,
});

export const actRecipe = (): Recipe => RecipeSchema.parse({
  specVersion: 1, id: 'shop-buy', version: '1.0.0', kind: 'act', category: 'shopping', title: 'Buy it',
  description: 'Adds the product to the cart and places the order.', trigger: { type: 'manual' },
  permissions: ['act.sites', 'cloud.ai'], sites: [`${SHOP}*`],
  inputs: [{ key: 'shopUrl', label: 'Shop', kind: 'url', required: true, scope: 'install' }],
  targets: {
    addToCart: { description: 'The button that adds the product to the cart', role: 'button', binding: 'shop' },
    placeOrder: { description: 'The button that places the order', role: 'button', commit: true, binding: 'shop' },
  },
  setup: { bindings: [{ id: 'shop', purpose: 'Shop buttons', page: '{{inputs.shopUrl}}', kind: 'targets', targets: ['addToCart', 'placeOrder'] }] },
  steps: [
    { id: 'open', kind: 'act.open', with: { url: '{{inputs.shopUrl}}' } },
    { id: 'add', kind: 'act.click', target: 'addToCart' },
    { id: 'order', kind: 'act.click', target: 'placeOrder' },
  ],
});

const fp = (role: Fingerprint['role'], name: string): Fingerprint => ({ role, name, text: name, tag: 'button', near: '', region: 'main' });

/** The fake shop's buttons per layout; v2 renames ids and labels like the real demo apps. */
export const SHOP_ELEMENTS: Record<'v1' | 'v2', Record<string, Fingerprint>> = {
  v1: { '#add': fp('button', 'Add to cart'), '#place': fp('button', 'Place order') },
  v2: { '.basket-add': fp('button', 'Add to basket'), '.order-now': fp('button', 'Place order') },
};

export const shopBinding = (): Binding => ({
  recipeId: 'shop-buy', recipeVersion: '1.0.0', bindingId: 'shop', url: SHOP,
  locators: {
    addToCart: { locator: { css: '#add', role: 'button', name: 'Add to cart' }, fingerprint: SHOP_ELEMENTS.v1['#add']! },
    placeOrder: { locator: { css: '#place', role: 'button', name: 'Place order' }, fingerprint: SHOP_ELEMENTS.v1['#place']! },
  },
  createdAt: 1, createdBy: 'L0', tested: { at: 1, pageHash: 'x' }, status: 'ok', staleCount: 0,
});

export const actCase = (id: string, over: Partial<TestCase> = {}): TestCase => ({
  id, name: `act ${id}`, kind: 'act', inputs: { shopUrl: SHOP }, startUrl: SHOP, asserts: [{ urlMatches: '/demo/shop/' }], ...over,
});

/** A tab driver over the fake shop. Opening /demo/control?layout=v2 switches the layout, like the demo apps. */
export class MiniTabs implements TabDriver {
  readonly driver: 'dom' | 'cdp';
  layout: 'v1' | 'v2' = 'v1';
  readonly urls = new Map<number, string>();
  readonly acted: string[] = [];
  readonly highlights: (string | undefined)[] = [];
  readonly closed: number[] = [];
  private next = 1;
  private handles = new Map<string, string>();

  constructor(driver: 'dom' | 'cdp' = 'dom') { this.driver = driver; }

  private visit(url: string) {
    const m = /\/demo\/control\?layout=(v1|v2)/.exec(url);
    if (m) this.layout = m[1] as 'v1' | 'v2';
  }
  private handle(css: string): ElementHandle {
    const id = `h_${this.handles.size + 1}`;
    this.handles.set(id, css);
    return { id, fingerprint: SHOP_ELEMENTS[this.layout][css]! };
  }
  async open(url: string) { this.visit(url); const tabId = this.next++; this.urls.set(tabId, url); return { tabId }; }
  async navigate(tabId: number, url: string) { this.visit(url); this.urls.set(tabId, url); }
  async url(tabId: number) { return this.urls.get(tabId) ?? ''; }
  async outline(tabId: number): Promise<Outline> {
    const candidates = Object.entries(SHOP_ELEMENTS[this.layout]).map(([, f], i) => ({ cid: `c${i + 1}`, role: f.role, name: f.name, text: f.text, region: f.region, near: '', kind: 'interactive' as const }));
    return { url: await this.url(tabId), title: 'Demo Shop', candidates, truncated: false, estTokens: 40 };
  }
  async query(_tabId: number, loc: Locator) { return SHOP_ELEMENTS[this.layout][loc.css] ? [this.handle(loc.css)] : []; }
  async fingerprintOf(_tabId: number, cid: string) {
    const css = Object.keys(SHOP_ELEMENTS[this.layout])[Number(cid.slice(1)) - 1]!;
    const handle = this.handle(css);
    return { handle, fingerprint: handle.fingerprint, locator: { css, role: handle.fingerprint.role, name: handle.fingerprint.name } };
  }
  async act(_tabId: number, h: ElementHandle) { this.acted.push(this.handles.get(h.id)!); return ok(undefined); }
  async waitFor() { return ok(undefined); }
  async readText(_tabId: number, h: ElementHandle | { css: string }) { return 'css' in h ? 'Demo Shop. Added to cart.' : h.fingerprint.name; }
  async highlight(_tabId: number, _h: ElementHandle | null, label?: string) { this.highlights.push(label); }
  async screenshot() { return PLACEHOLDER_PNG; }
  async html() { return ''; }
  async close(tabId: number) { this.closed.push(tabId); }
}

/**
 * Stand-in act executors: act.open uses the run's tab; act.click finds the target with the binding (L0), else
 * re-locates it by role (reported as L1, like a Nano pick). Commit targets are recorded in a dry run and
 * otherwise need host.confirm.
 */
export function registerFakeAct(opts: { relocate?: boolean } = {}): () => void {
  const open: StepHandler = async (p, env) => {
    const url = String(p.url);
    if (env.tab.id === undefined) env.tab.id = (await env.ctx.tabs.open(url, { background: false })).tabId;
    else await env.ctx.tabs.navigate(env.tab.id, url);
    return { ok: true, value: { tabId: env.tab.id, url } };
  };
  const click: StepHandler = async (_p, env) => {
    const { ctx } = env;
    const key = (env.step as ActStep).target!;
    const t = ctx.recipe.targets![key]!;
    const tabId = env.tab.id!;
    const entry = ctx.bindings[t.binding]?.locators?.[key];
    let hs = entry ? await ctx.tabs.query(tabId, entry.locator) : [];
    let level: Level = 'L0';
    if (!hs.length && opts.relocate === false) return { ok: false, error: onceError('TARGET_NOT_FOUND', `could not find ${key}`), level: 'L0', target: key };
    if (!hs.length) {
      const o = await ctx.tabs.outline(tabId, 'interactive');
      const words = t.description.toLowerCase();
      const c = o.candidates.find((x) => x.role === t.role && x.name.toLowerCase().split(' ').some((w) => w.length >= 3 && words.includes(w)));
      if (!c) return { ok: false, error: onceError('TARGET_NOT_FOUND', `could not find ${key}`), level: 'L1', target: key };
      hs = [(await ctx.tabs.fingerprintOf(tabId, c.cid)).handle];
      level = 'L1';
    }
    const h = hs[0]!;
    const located = { level, score: 1, name: h.fingerprint.name };
    if (t.commit) {
      if (ctx.dryRun) return { ok: true, value: {}, level, located, target: key, risk: 'commit', dryRun: true, reason: `would click: ${h.fingerprint.name}` };
      const yes = await ctx.host.confirm({ runId: ctx.runId, recipeId: ctx.recipe.id, stepId: env.step.id, kind: 'act.click', summary: `click ${h.fingerprint.name}` });
      if (!yes) return { ok: false, error: onceError('CONFIRM_DECLINED', 'declined'), level, located, target: key };
    }
    await ctx.tabs.act(tabId, h, { type: 'click' });
    return { ok: true, value: {}, level, located, target: key, risk: t.commit ? 'commit' : 'interact' };
  };
  const undo = [registerStep('act.open', open), registerStep('act.click', click)];
  return () => undo.forEach((u) => u());
}

export function benchEnv(over: Partial<BenchEnv> = {}): BenchEnv & { device: FakeAIClient; cloud: FakeAIClient; asked: unknown[] } {
  const asked: unknown[] = [];
  let t = 1_000;
  const env = {
    device: new FakeAIClient('L1', [{ json: { price: 24.99, inStock: true } }]),
    cloud: new FakeAIClient('L2', [{ json: { price: 24.99, inStock: true } }]),
    policy: () => DEFAULT_POLICY,
    quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }),
    consent: { store: memoryConsentStore(), ask: async (q: unknown) => { asked.push(q); return { ok: true }; } },
    allowLocalhost: true,
    now: () => (t += 5),
    asked,
    ...over,
  };
  return env as BenchEnv & { device: FakeAIClient; cloud: FakeAIClient; asked: unknown[] };
}

// ---- Rendering (no @testing-library in this package) --------------------------------------------

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export interface Mounted { root: Root; el: HTMLElement; unmount: () => void }

export async function mount(ui: ReactElement): Promise<Mounted> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await reactAct(async () => { root.render(ui); });
  return { root, el, unmount: () => { reactAct(() => root.unmount()); el.remove(); } };
}

/** Lets pending promises and effects settle inside act(). */
export async function flush(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) await reactAct(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

export async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error('nothing to click');
  await reactAct(async () => { (el as HTMLElement).click(); });
  await flush();
}

/** Sets an input's value the way React notices (native setter + input event). */
export async function typeInto(el: Element | null | undefined, value: string): Promise<void> {
  if (!el) throw new Error('nothing to type into');
  const input = el as HTMLInputElement;
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await reactAct(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

export const byText = (root: ParentNode, text: string | RegExp, selector = 'button'): HTMLElement | undefined =>
  [...root.querySelectorAll<HTMLElement>(selector)].find((b) => (typeof text === 'string' ? b.textContent?.trim() === text : text.test(b.textContent ?? '')));

// ---- Fake StudioServices for page tests ------------------------------------------------------------

export function fakeServices(over: Partial<StudioServices> = {}): StudioServices & { device: FakeAIClient; cloud: FakeAIClient; builderClient: FakeAIClient } {
  const env = benchEnv();
  const shots = new Map<string, ImageRef>();
  return {
    device: env.device, cloud: env.cloud, builderClient: new FakeAIClient('L2', []),
    policy: env.policy, publishMinPassRate: 0.6, quota: env.quota, consentStore: memoryConsentStore(),
    screens: { put: async (img) => { const id = `s_${shots.size + 1}`; shots.set(id, img); return id; }, get: async (id) => shots.get(id) },
    ledger: async () => [], allowLocalhost: true, now: env.now,
    ...over,
  } as StudioServices & { device: FakeAIClient; cloud: FakeAIClient; builderClient: FakeAIClient };
}

export async function putDraft(id: string, d: Partial<Draft> & Pick<Draft, 'recipe'>, bindings?: Record<string, Binding>) {
  await chrome.storage.local.set({ drafts: { [id]: { testCases: [], updatedAt: 1, ...d } } });
  if (bindings) await chrome.storage.local.set({ [`creatorBindings:${id}`]: bindings });
}

export const storedDraft = async (id: string): Promise<Draft> => ((await chrome.storage.local.get('drafts')) as { drafts: Record<string, Draft> }).drafts[id]!;
