// Fixtures for the run tests: the shop-reorder recipe on the local demo shop, a v1 binding built the way
// configure builds one, installing into storage, and a RunEnv with fake AI.
import { DEFAULT_POLICY, FakeAIClient, type FakeRule } from '@once/ai';
import { fingerprintOf } from '@once/runtime/act/fingerprint';
import { makeLocator } from '@once/runtime/act/make-locator';
import { DEMO_ORIGIN, FakeTabDriver } from '@once/runtime/testing';
import { RecipeSchema, type Binding, type Json, type Recipe } from '@once/spec';
import type { RunEnv } from '../src/run/deps';
import { bindingsKey, type InstalledRecipe } from '../src/shared/keys';
import { local } from '../src/shared/storage';

export const SHOP = `${DEMO_ORIGIN}/demo/shop`;

const TARGETS = {
  search: { description: 'The product search box', role: 'searchbox', binding: 'shop' },
  firstResult: { description: 'The first product in the search results', role: 'link', binding: 'shop' },
  addToCart: { description: 'The button that adds this product to the cart', role: 'button', binding: 'shop' },
  cart: { description: 'The link that opens the cart', role: 'link', binding: 'shop' },
  placeOrder: { description: 'The button that places the order', role: 'button', commit: true, binding: 'shop' },
} as const;
type Key = keyof typeof TARGETS;
const WHERE: Record<Key, { path: string; css: string }> = {
  search: { path: '/demo/shop', css: '[data-testid=search-input]' },
  firstResult: { path: '/demo/shop/search?q=kettle', css: '[data-testid=result-link]' },
  addToCart: { path: '/demo/shop/product/kettle', css: '[data-testid=add-to-cart]' },
  cart: { path: '/demo/shop', css: '[data-testid=cart-link]' },
  placeOrder: { path: '/demo/shop/checkout', css: '[data-testid=place-order]' },
};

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
      { id: 'checkout', kind: 'act.navigate', with: { url: '{{inputs.shopUrl}}/checkout' } },
      { id: 'order', kind: 'act.click', target: 'placeOrder' },
    ],
    ...over,
  });
}

export async function v1Binding(): Promise<Binding> {
  const d = new FakeTabDriver({ layout: 'v1' });
  const locators: NonNullable<Binding['locators']> = {};
  for (const k of Object.keys(TARGETS) as Key[]) {
    const { tabId } = await d.open(DEMO_ORIGIN + WHERE[k].path, { background: false });
    const el = d.doc(tabId).querySelector(WHERE[k].css)!;
    locators[k] = { locator: makeLocator(el), fingerprint: fingerprintOf(el) };
  }
  return {
    recipeId: 'shop-reorder', recipeVersion: '1.0.0', bindingId: 'shop', url: SHOP, locators,
    createdAt: 1, createdBy: 'L1', tested: { at: 1, pageHash: 'test' }, status: 'ok', staleCount: 0,
  };
}

export async function install(recipe: Recipe, inputs: Record<string, Json>, o: Partial<InstalledRecipe> = {}, bindings?: Record<string, Binding>): Promise<void> {
  await local.update('installed', (i = {}) => ({
    ...i,
    [recipe.id]: { recipe, hash: 'h', version: recipe.version, inputs, installedAt: 1, enabled: true, unattended: false, driver: 'dom' as const, ...o },
  }));
  if (bindings) await local.set(bindingsKey(recipe.id), bindings);
}

export interface TestEnv extends RunEnv { device: FakeAIClient; cloud: FakeAIClient; confirms: string[]; consents: { purpose: string; preview: string }[] }

export function testEnv(o: { device?: FakeRule[]; deviceAvailable?: boolean; cloud?: FakeRule[]; confirm?: boolean; consent?: boolean; online?: boolean } = {}): TestEnv {
  const device = new FakeAIClient('L1', { available: o.deviceAvailable ?? true, rules: o.device ?? [] });
  const cloud = new FakeAIClient('L2', o.cloud ?? []);
  const confirms: string[] = [];
  const consents: TestEnv['consents'] = [];
  return {
    context: 'panel', device, cloud, confirms, consents,
    ai: async () => ({ device, cloud }),
    policy: () => DEFAULT_POLICY,
    allowLocalhost: true,
    online: () => o.online ?? true,
    confirm: async (r) => { confirms.push(r.summary); return o.confirm ?? false; },
    consentAsk: async (r) => { consents.push({ purpose: r.purpose, preview: r.preview }); return { ok: o.consent ?? false }; },
  };
}
