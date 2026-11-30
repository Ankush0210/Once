// Fixtures for configure and heal tests: the real price-stock-alert recipe over the demo product page, the
// shop recipe over the demo shop (with per-target pages), FakeAIClient picks computed from the real outlines.
import {
  createQuotaStore, DEFAULT_POLICY, FakeAIClient, memoryConsentStore, type ConsentAnswer, type ConsentState, type FakeRule,
  type Policy,
} from '@once/ai';
import { outlineFromHtml } from '@once/runtime';
import { DEMO_ORIGIN, FakeHost, FakeTabDriver, snapshotHtml } from '@once/runtime/testing';
import { RecipeSchema, type Recipe } from '@once/spec';
import type { ConfigureCtx } from '../src/configure';
import priceJson from '../../../recipes/price-stock-alert/recipe.json';

export const PRODUCT_URL = `${DEMO_ORIGIN}/demo-pages/product`;
export const SHOP = `${DEMO_ORIGIN}/demo/shop`;

export function priceRecipe(over: Record<string, unknown> = {}): Recipe {
  return RecipeSchema.parse({ ...priceJson, ...over });
}
export const priceInputs = { url: PRODUCT_URL, target: 20 };

/** The field cid whose text is `text` on the product page (outlines are deterministic). */
export function fieldCid(layout: 'v1' | 'v2', text: string): string {
  const c = outlineFromHtml(snapshotHtml(`pages-product-${layout}`), 'fields', { url: PRODUCT_URL }).outline.candidates.find((x) => x.text === text);
  if (!c) throw new Error(`no field candidate "${text}"`);
  return c.cid;
}

export const fieldPicks = (picks: Record<string, string>, extra: Partial<FakeRule> = {}): FakeRule =>
  ({ match: /^price — /m, json: { picks: Object.entries(picks).map(([key, cid]) => ({ key, cid })) }, ...extra });

/** Correct picks on the product page: price and stock line. */
export const goodFieldPicks = (layout: 'v1' | 'v2') =>
  fieldPicks({ price: fieldCid(layout, '$24.99'), inStock: fieldCid(layout, layout === 'v1' ? 'In stock' : 'Available now') });

// ---- Shop -----------------------------------------------------------------------------------------

export const TARGETS = {
  search: { description: 'The product search box', role: 'searchbox', binding: 'shop' },
  firstResult: { description: 'The first product in the search results', role: 'link', page: '{{inputs.shopUrl}}/search?q=kettle', binding: 'shop' },
  addToCart: { description: 'The button that adds this product to the cart', role: 'button', page: '{{inputs.shopUrl}}/product/kettle', binding: 'shop' },
  cart: { description: 'The link that opens the cart', role: 'link', binding: 'shop' },
  placeOrder: { description: 'The button that places the order', role: 'button', commit: true, page: '{{inputs.shopUrl}}/checkout', binding: 'shop' },
} as const;
export type TargetKey = keyof typeof TARGETS;
export const KEYS = Object.keys(TARGETS) as TargetKey[];

const PATH: Record<TargetKey, string> = {
  search: '/demo/shop', firstResult: '/demo/shop/search?q=kettle', addToCart: '/demo/shop/product/kettle', cart: '/demo/shop', placeOrder: '/demo/shop/checkout',
};
export const NAMES: Record<'v1' | 'v2', Record<TargetKey, string>> = {
  v1: { search: 'Search products', firstResult: 'Blue enamel kettle', addToCart: 'Add to cart', cart: 'Cart (0)', placeOrder: 'Place order' },
  v2: { search: 'Product search', firstResult: 'Blue enamel kettle', addToCart: 'Add to basket', cart: 'Cart (0)', placeOrder: 'Place order' },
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
    setup: { bindings: [{ id: 'shop', purpose: 'Find the shop controls', page: '{{inputs.shopUrl}}', kind: 'targets', targets: KEYS }] },
    steps: [
      { id: 'open', kind: 'act.open', with: { url: '{{inputs.shopUrl}}' } },
      { id: 'find', kind: 'act.sequence', forEach: '{{inputs.items}}', with: { steps: [
        { kind: 'act.type', target: 'search', with: { text: '{{item}}', submit: true } },
        { kind: 'act.click', target: 'firstResult' },
        { kind: 'act.click', target: 'addToCart' },
      ] } },
      { id: 'toCart', kind: 'act.click', target: 'cart' },
      { id: 'checkout', kind: 'act.navigate', with: { url: '{{inputs.shopUrl}}/checkout' } },
      { id: 'order', kind: 'act.click', target: 'placeOrder' },
    ],
    ...over,
  });
}
export const shopInputs = { shopUrl: SHOP, items: ['kettle'] };

/** The interactive cid of `name` on a shop page. */
export async function cidOf(layout: 'v1' | 'v2', path: string, name: string): Promise<string> {
  const d = new FakeTabDriver({ layout });
  const { tabId } = await d.open(DEMO_ORIGIN + path, { background: false });
  const c = (await d.outline(tabId, 'interactive')).candidates.find((x) => x.name === name);
  if (!c) throw new Error(`no candidate "${name}" on ${path}`);
  return c.cid;
}

/**
 * One rule per target key: it answers any prompt that asks for that key with picks for every key, each
 * computed on its own page (keys asked together always share a page). `override` replaces some names.
 */
export async function targetRules(layout: 'v1' | 'v2', override: Partial<Record<TargetKey, string>> = {}, extra: Partial<FakeRule> = {}): Promise<FakeRule[]> {
  const names = { ...NAMES[layout], ...override };
  const picks = await Promise.all(KEYS.map(async (k) => ({ key: k, cid: await cidOf(layout, PATH[k], names[k]) })));
  return KEYS.map((k) => ({ match: new RegExp(`^${k} — `, 'm'), json: { picks }, ...extra }));
}

export interface World {
  ctx: ConfigureCtx;
  host: FakeHost;
  tabs: FakeTabDriver;
  device: FakeAIClient;
  cloud: FakeAIClient;
  asks: { purpose: string; preview: string }[];
  consent: ReturnType<typeof memoryConsentStore>;
}

export interface WorldOpts {
  layout?: 'v1' | 'v2';
  device?: FakeRule[];
  deviceAvailable?: boolean;
  cloud?: FakeRule[];
  answer?: ConsentAnswer;
  consent?: ConsentState;
  policy?: Partial<Policy>;
  ctx?: Partial<ConfigureCtx>;
  online?: boolean;
}

export function world(o: WorldOpts = {}): World {
  const layout = o.layout ?? 'v1';
  const host = new FakeHost({ pages: { [PRODUCT_URL]: { html: snapshotHtml(`pages-product-${layout}`) } }, online: o.online ?? true });
  const tabs = new FakeTabDriver({ layout });
  const device = new FakeAIClient('L1', { available: o.deviceAvailable ?? true, rules: o.device ?? [] });
  const cloud = new FakeAIClient('L2', o.cloud ?? []);
  const asks: World['asks'] = [];
  const consent = memoryConsentStore(o.consent);
  const policy = { ...DEFAULT_POLICY, ...o.policy };
  const ctx: ConfigureCtx = {
    tabs, host, device, cloud, mode: 'install', allowLocalhost: true, policy: () => policy, now: () => 5000,
    consent: { store: consent, ask: async (r) => { asks.push({ purpose: r.purpose, preview: r.preview }); return o.answer ?? { ok: true }; } },
    quota: createQuotaStore({ limits: () => policy.quotas, now: () => 5000 }),
    ...o.ctx,
  };
  return { ctx, host, tabs, device, cloud, asks, consent };
}

/** Switches the world's pages to another layout (the demo apps' v1 → v2 switch). */
export function setLayout(w: World, layout: 'v1' | 'v2'): void {
  w.tabs.layout = layout;
  w.host.pages[PRODUCT_URL] = { html: snapshotHtml(`pages-product-${layout}`) };
}
