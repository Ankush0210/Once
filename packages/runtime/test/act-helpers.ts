// Shared fixtures for the act tests: the shop-reorder recipe for the local demo shop, a v1 binding built
// from the snapshots with the real makeLocator, and fake AI scripted to pick elements by name.
import { createQuotaStore, DEFAULT_POLICY, FakeAIClient, memoryConsentStore, type ConsentAnswer, type FakeRule } from '@once/ai';
import { RecipeSchema, type Binding, type Recipe } from '@once/spec';
import { fingerprintOf } from '../src/act/fingerprint';
import { makeLocator } from '../src/act/make-locator';
import { createLocatorEngine, type LocatorDeps, type LocatorEngineImpl } from '../src/act/resolve-target';
import { createActSteps } from '../src/act/index';
import type { RunContext } from '../src/context';
import { memoryRunStateStore } from '../src/run-state';
import { DEMO_ORIGIN } from '../src/testing/dom-snapshots/index';
import { FakeTabDriver, type FakeTabDriverOptions } from '../src/testing/fake-tab-driver';
import { makeCtx, type TestCtx } from './helpers';

export const SHOP = `${DEMO_ORIGIN}/demo/shop`;

export const TARGETS = {
  search: { description: 'The product search box', role: 'searchbox', binding: 'shop' },
  firstResult: { description: 'The first product in the search results', role: 'link', binding: 'shop' },
  addToCart: { description: 'The button that adds this product to the cart', role: 'button', binding: 'shop' },
  cart: { description: 'The link that opens the cart', role: 'link', binding: 'shop' },
  placeOrder: { description: 'The button that places the order', role: 'button', commit: true, binding: 'shop' },
} as const;
export type TargetKey = keyof typeof TARGETS;

/** Where each target lives on v1 (page path, selector) and its v2 name, for bindings and fake picks. */
export const WHERE: Record<TargetKey, { path: string; v1: string; v2Name: string }> = {
  search: { path: '/demo/shop', v1: '[data-testid=search-input]', v2Name: 'Product search' },
  firstResult: { path: '/demo/shop/search?q=kettle', v1: '[data-testid=result-link]', v2Name: 'Blue enamel kettle' },
  addToCart: { path: '/demo/shop/product/kettle', v1: '[data-testid=add-to-cart]', v2Name: 'Add to basket' },
  cart: { path: '/demo/shop', v1: '[data-testid=cart-link]', v2Name: 'Cart (0)' },
  placeOrder: { path: '/demo/shop/checkout', v1: '[data-testid=place-order]', v2Name: 'Place order' },
};

/** shop-reorder (LLD §2.6) for the local demo shop, ending at checkout with Place order. */
export function shopRecipe(over: Record<string, unknown> = {}): Recipe {
  return RecipeSchema.parse({
    specVersion: 1, id: 'shop-reorder', version: '1.0.0', kind: 'act', category: 'shopping',
    title: 'Reorder my usual items', description: 'Adds each item to the cart and stops at checkout.',
    trigger: { type: 'manual' }, permissions: ['act.sites', 'cloud.ai'], sites: [`${DEMO_ORIGIN}/demo/shop*`],
    inputs: [
      { key: 'shopUrl', label: 'Shop address', kind: 'url', required: true, scope: 'install' },
      { key: 'items', label: 'Items to reorder', kind: 'list', required: true, scope: 'install' },
    ],
    targets: TARGETS,
    setup: { bindings: [{ id: 'shop', purpose: 'Find the shop controls', page: '{{inputs.shopUrl}}', kind: 'targets', targets: Object.keys(TARGETS) }] },
    steps: [
      { id: 'open', kind: 'act.open', with: { url: '{{inputs.shopUrl}}' } },
      { id: 'find', kind: 'act.sequence', forEach: '{{inputs.items}}', with: { steps: [
        { kind: 'act.type', target: 'search', with: { text: '{{item}}', submit: true } },
        { kind: 'act.click', target: 'firstResult' },
        { kind: 'act.click', target: 'addToCart' },
        { kind: 'act.assert', with: { textContains: 'added' } },
      ] } },
      { id: 'toCart', kind: 'act.click', target: 'cart' },
      { id: 'review', kind: 'act.read', with: { css: 'main', as: 'text' } },
      { id: 'checkout', kind: 'act.navigate', with: { url: '{{inputs.shopUrl}}/checkout' } },
      { id: 'order', kind: 'act.click', target: 'placeOrder' },
    ],
    ...over,
  });
}

/** A binding made on v1 the way configure would: makeLocator + fingerprint of each target element. */
export async function v1Binding(keys: TargetKey[] = Object.keys(TARGETS) as TargetKey[]): Promise<Binding> {
  const d = new FakeTabDriver({ layout: 'v1' });
  const locators: NonNullable<Binding['locators']> = {};
  for (const k of keys) {
    const { tabId } = await d.open(DEMO_ORIGIN + WHERE[k].path, { background: false });
    const el = d.doc(tabId).querySelector(WHERE[k].v1)!;
    locators[k] = { locator: makeLocator(el), fingerprint: fingerprintOf(el) };
  }
  return {
    recipeId: 'shop-reorder', recipeVersion: '1.0.0', bindingId: 'shop', url: SHOP, locators,
    createdAt: 1, createdBy: 'L1', tested: { at: 1, pageHash: 'test' }, status: 'ok', staleCount: 0,
  };
}

/** The outline cid of the element named `name` on a page (outlines are deterministic). */
export async function cidOf(layout: 'v1' | 'v2', path: string, name: string, pages?: Record<string, string>): Promise<string> {
  const d = new FakeTabDriver({ layout, ...(pages ? { pages } : {}) });
  const { tabId } = await d.open(DEMO_ORIGIN + path, { background: false });
  const c = (await d.outline(tabId, 'interactive')).candidates.find((x) => x.name === name);
  if (!c) throw new Error(`no candidate "${name}" on ${path}`);
  return c.cid;
}

/** FakeAIClient rules that pick `cid` when the prompt asks for `key`. */
export const pickRule = (key: string, cid: string, extra: Partial<FakeRule> = {}): FakeRule =>
  ({ match: new RegExp(`^${key} — `, 'm'), json: { picks: [{ key, cid }] }, ...extra });

/** Rules picking every target correctly on v2. */
export async function v2Picks(keys: TargetKey[] = Object.keys(TARGETS) as TargetKey[]): Promise<FakeRule[]> {
  return Promise.all(keys.map(async (k) => pickRule(k, await cidOf('v2', WHERE[k].path, WHERE[k].v2Name))));
}

export interface ActWorld {
  ctx: TestCtx;
  tabs: FakeTabDriver;
  device: FakeAIClient;
  cloud: FakeAIClient;
  engine: LocatorEngineImpl;
  consentAsks: { purpose: string; preview: string }[];
  shots: string[];
  binding: Binding;
  state: ReturnType<typeof memoryRunStateStore>;
}

export interface WorldOpts {
  layout?: 'v1' | 'v2';
  tabs?: FakeTabDriverOptions;
  device?: FakeRule[];
  deviceAvailable?: boolean;
  cloud?: FakeRule[];
  consent?: ConsentAnswer;
  ctx?: Partial<RunContext>;
  recipe?: Recipe;
  items?: string[];
  binding?: Binding | null;
  locator?: Partial<LocatorDeps>;
}

/** A full act run setup over FakeTabDriver with the real locator engine and act executors. */
export async function actWorld(o: WorldOpts = {}): Promise<ActWorld> {
  const tabs = new FakeTabDriver({ layout: o.layout ?? 'v1', ...o.tabs });
  const device = new FakeAIClient('L1', { available: o.deviceAvailable ?? true, rules: o.device ?? [] });
  const cloud = new FakeAIClient('L2', o.cloud ?? []);
  const consentAsks: ActWorld['consentAsks'] = [];
  const engine = createLocatorEngine({
    device, cloud,
    consent: { store: memoryConsentStore(), ask: async (r) => { consentAsks.push({ purpose: r.purpose, preview: r.preview }); return o.consent ?? { ok: true }; } },
    quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }),
    ...o.locator,
  });
  const shots: string[] = [];
  const binding = o.binding === null ? undefined : (o.binding ?? await v1Binding());
  const state = memoryRunStateStore();
  const ctx = makeCtx({
    mode: 'foreground', recipe: o.recipe ?? shopRecipe(), inputs: { shopUrl: SHOP, items: o.items ?? ['kettle'] },
    bindings: binding ? { shop: binding } : {}, tabs, locate: engine, state, allowLocalhost: true,
    executors: createActSteps({ saveScreenshot: async (_img, m) => { const id = `shot_${m.stepId}`; shots.push(id); return id; } }),
    ...o.ctx,
  });
  return { ctx, tabs, device, cloud, engine, consentAsks, shots, binding: binding!, state };
}
