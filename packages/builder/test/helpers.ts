import { createQuotaStore, DEFAULT_POLICY, FakeAIClient, type FakeRule } from '@once/ai';
import { RecipeSchema, RecordingSchema, type Recipe, type Recording } from '@once/spec';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BuildConsentRequest, BuilderDeps } from '../src/call';

export const ALLOW_LOCALHOST = { allowLocalhost: true };

export function makeDeps(rules: FakeRule[] = [], over: Partial<BuilderDeps> & { buildLimit?: number } = {}) {
  const cloud = new FakeAIClient('L2', rules);
  const asked: BuildConsentRequest[] = [];
  const quota = createQuotaStore({ limits: () => ({ ...DEFAULT_POLICY.quotas, creatorDailyBuild: over.buildLimit ?? 50 }) });
  const deps: BuilderDeps = {
    cloud,
    quota,
    consent: async (req) => { asked.push(req); return true; },
    validate: ALLOW_LOCALHOST,
    now: () => 1_764_000_000_000,
    ...over,
  };
  return { deps, cloud, quota, asked };
}

export const recipeReply = (r: unknown) => ({ recipe: JSON.stringify(r) });

export function loadRecording(): Recording {
  const path = fileURLToPath(new URL('./fixtures/shop-reorder.recording.json', import.meta.url));
  return RecordingSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/** LLD §2.6 with a local demo site. */
export function shopRecipe(): Recipe {
  return RecipeSchema.parse({
    specVersion: 1, id: 'shop-reorder', version: '1.0.0', kind: 'act', category: 'shopping',
    title: 'Reorder my usual items',
    description: 'Opens the shop, finds each item on your list, adds it to the cart, and stops at checkout for you to confirm.',
    trigger: { type: 'manual' },
    permissions: ['act.sites', 'cloud.ai'],
    sites: ['http://localhost:5174/demo/shop/*'],
    inputs: [
      { key: 'shopUrl', label: 'Shop address', kind: 'url', required: true, scope: 'install' },
      { key: 'items', label: 'Items to reorder', kind: 'list', required: true, scope: 'install' },
    ],
    targets: {
      search: { description: 'The product search box', role: 'searchbox', binding: 'shop' },
      firstResult: { description: 'The first product in the search results', role: 'link', binding: 'shop' },
      addToCart: { description: 'The button that adds this product to the cart', role: 'button', binding: 'shop' },
      cart: { description: 'The link or button that opens the cart', role: 'link', binding: 'shop' },
      placeOrder: { description: 'The button that places the order', role: 'button', commit: true, binding: 'shop' },
    },
    setup: { bindings: [{ id: 'shop', purpose: 'Find the search box and shopping buttons on your shop', page: '{{inputs.shopUrl}}', kind: 'targets',
      targets: ['search', 'firstResult', 'addToCart', 'cart', 'placeOrder'] }] },
    steps: [
      { id: 'open', kind: 'act.open', with: { url: '{{inputs.shopUrl}}' } },
      { id: 'find', kind: 'act.sequence', forEach: '{{inputs.items}}', with: { steps: [
        { kind: 'act.type', target: 'search', with: { text: '{{item}}', submit: true } },
        { kind: 'act.click', target: 'firstResult' },
        { kind: 'act.click', target: 'addToCart' },
        { kind: 'act.assert', with: { textContains: 'added' } }] } },
      { id: 'toCart', kind: 'act.click', target: 'cart' },
      { id: 'review', kind: 'act.read', with: { css: 'main', as: 'text' } },
      { id: 'order', kind: 'act.click', target: 'placeOrder' },
    ],
  });
}
