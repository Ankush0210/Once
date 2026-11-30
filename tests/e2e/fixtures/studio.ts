// Studio specs (E2E-14..18): drafts put straight into chrome.storage (`drafts`, `creatorBindings:<id>`) as test setup,
// a small data recipe whose fake on-device answers depend on the instruction, the shop-reorder recipe with its test
// cases, and the fake cloud answer for "Fix this". The pages, the runner, the store and the callables stay real.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { fillCart } from './demo';
import type { Ext } from './extension';
import type { FakeRuleJson } from './fake-ai';
import { ROOT } from './paths';
import { recipe, type RecipeJson } from './recipes';
import { installAndSetUpShop } from './shop';

export interface CaseJson { id: string; name: string; kind: 'data' | 'act'; layout?: 'v1' | 'v2'; deviceAvailable?: boolean; [k: string]: unknown }
export interface DraftJson {
  recipe: RecipeJson; testCases: CaseJson[]; updatedAt: number; source?: string; parent?: { id: string; version: string };
  lastReport?: { n: number; pass: number; levels: { L0: number; L1: number; L2: number }; contentHash?: string; cases: { id: string; pass: boolean }[] };
}

/** Writes a draft (and its creator bindings) as the Studio stores it. */
export async function putDraft(ext: Ext, id: string, d: { recipe: RecipeJson; testCases?: CaseJson[]; bindings?: Record<string, unknown>; parent?: DraftJson['parent'] }): Promise<void> {
  const sw = await ext.sw();
  await sw.evaluate(async ({ id: did, draft, bindings }) => {
    const all = (await chrome.storage.local.get('drafts')).drafts ?? {};
    all[did] = draft;
    await chrome.storage.local.set({ drafts: all, ...(bindings ? { [`creatorBindings:${did}`]: bindings } : {}) });
  }, {
    id,
    draft: { recipe: d.recipe, testCases: d.testCases ?? [], updatedAt: Date.now(), source: 'blank', ...(d.parent ? { parent: d.parent } : {}) },
    bindings: d.bindings,
  });
}

export async function draft(ext: Ext, id: string): Promise<DraftJson | undefined> {
  return (await ext.get<Record<string, DraftJson>>('drafts'))?.[id];
}

/** recipes/<id>/tests/*.json in file order. */
export function recipeCases(id: string): CaseJson[] {
  const dir = resolve(ROOT, 'recipes', id, 'tests');
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as CaseJson);
}

// ---- A data recipe for the editor, the fix flow and publishing -------------------------------------------

export const FIXED_INSTRUCTION = 'Extract the current selling price as a number and whether it is in stock.';
/** A page with an old and a new price: the first instruction makes the fake model read the old one. */
export const OLD_AND_NEW = 'Blue kettle. Was 2.49. Now 24.99. In stock.';
export const PLAIN = 'Blue kettle. Now 24.99. In stock.';

/** Fetches a page and extracts price and stock at L1 (no setup, so no compiled rules). `tag` keeps its structure unique. */
export function priceCheck(id: string, o: { title?: string; tag?: string } = {}): RecipeJson {
  return {
    specVersion: 1, id, version: '1.0.0', kind: 'watch', category: 'shopping', title: o.title ?? 'Price check',
    description: 'Reads the price and stock of a product page and shows them.', tags: ['price', 'stock'],
    trigger: { type: 'manual' }, permissions: ['net.fetch', 'cloud.ai'],
    inputs: [{ key: 'url', label: 'Product page', kind: 'url', required: true, scope: 'install' }],
    steps: [
      { id: 'page', kind: 'code.fetch_page', with: { url: '{{inputs.url}}' } },
      {
        id: 'facts', kind: 'ai.extract', instruction: `Extract the price as a number and whether it is in stock.${o.tag ? ` Listing ${o.tag}.` : ''}`,
        input: '{{steps.page.text}}', route: 'local_first', checks: [{ type: 'grounded', fields: ['price'] }],
        output: { type: 'object', properties: { price: { type: 'number' }, inStock: { type: 'boolean' } }, required: ['price', 'inStock'] },
      },
    ],
  };
}

export const priceCase = (id: string, text: string): CaseJson => ({
  id, name: `case ${id}`, kind: 'data', inputs: { url: 'https://shop.example/p' }, source: { text },
  expected: { 'facts.price': 24.99, 'facts.inStock': true },
});

/** On device: the fixed instruction reads the current price; otherwise a page with an old price gets the old one. */
export const priceAnswers = (): FakeRuleJson[] => [
  { match: 'current selling price', json: { price: 24.99, inStock: true } },
  { match: 'Was 2\\.49', json: { price: 2.49, inStock: true } },
  { json: { price: 24.99, inStock: true } },
];

/** The fake cloud "Fix this" answer: one patch op on the instruction, with an explanation. */
export const FIX_EXPLANATION = 'Use the current price, not the old one.';
export const fixAnswer = (): FakeRuleJson => ({
  match: '^You fix a Once recipe',
  json: { ops: [{ op: 'replace', path: '/steps/1/instruction', value: JSON.stringify(FIXED_INSTRUCTION) }], explanation: FIX_EXPLANATION },
});

// ---- shop-reorder with real creator bindings ---------------------------------------------------------------

/**
 * A shop-reorder draft whose creator bindings are the ones the real setup flow saved on the Demo Shop v1 (Library
 * "Set up again" with on-device picks), copied to the draft as the Studio keeps them. The installed copy is removed.
 */
export async function shopDraft(ext: Ext, panel: Page, id: string, testCases: CaseJson[]): Promise<RecipeJson> {
  await fillCart(panel.context());                // checkout shows "Place order" only with items in the cart
  await installAndSetUpShop(ext, panel);
  const saved = await ext.get<Record<string, Record<string, unknown>>>('bindings:shop-reorder');
  expect(saved?.shop, 'setup saved the shop binding').toBeDefined();
  const r = { ...recipe('shop-reorder'), id };
  await ext.removeInstalled('shop-reorder');
  await putDraft(ext, id, { recipe: r, testCases, bindings: { shop: { ...saved!.shop, recipeId: id } } });
  return r;
}

/**
 * Opens a Studio page with a fresh panel load: the Studio makes its AI clients when the panel starts, from the fake
 * script stored at that moment, so set the script (ext.fakeAi) before calling this.
 */
export async function openStudio(ext: Ext, panel: Page, hash: string): Promise<void> {
  await panel.goto(ext.url(hash));
  await panel.reload();
  await expect(panel.locator('#root')).not.toBeEmpty();
}

/** The test bench row of a case. */
export const caseRow = (panel: Page, id: string) => panel.locator(`tr[data-case="${id}"]`);

/** The cloud consent dialog: Studio build calls use an alert dialog, run-time consent (e.g. relocate) a dialog. */
export const consentDialog = (panel: Page) =>
  panel.getByRole('alertdialog', { name: 'Send to cloud AI?' }).or(panel.getByRole('dialog', { name: 'Send to cloud AI?' }));

/** Answers the cloud consent dialog with Send and returns the text it showed. */
export async function sendConsent(panel: Page): Promise<string> {
  const consent = consentDialog(panel);
  await expect(consent).toBeVisible();
  const preview = (await consent.getByLabel('Text that will be sent').textContent()) ?? '';
  await consent.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(consent).toBeHidden();
  return preview;
}
