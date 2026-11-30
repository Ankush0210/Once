// D10–D14 pages: Tests (E2E-15 / 15b logic), Debug (E2E-16 logic), Publish (E2E-17 logic, fake store) and the
// creator dashboard (E2E-18 logic: numbers equal the daily docs). Pages run inside the shell's services, so
// consent and confirm prompts come from the shell's single dialog layer.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import type { ReactElement } from 'react';
import { contentHash, err, ok } from '@once/spec';
import { ListingSchema, type Daily, type Listing, type Order, type Review } from '@once/store-client/types';
import { Tests } from '../src/sidepanel/pages/studio/Tests';
import { Debug } from '../src/sidepanel/pages/studio/Debug';
import { Publish } from '../src/sidepanel/pages/studio/Publish';
import { Dashboard } from '../src/sidepanel/pages/dashboard/Dashboard';
import { SALES_NOTE } from '@once/store-client/creator';
import { DialogLayer } from '../src/sidepanel/App';
import { AppServicesProvider } from '../src/sidepanel/state/services';
import { buildReport } from '../src/sidepanel/state/studio-test-runner';
import { StudioServicesProvider, type StudioServices, type StudioStoreApi } from '../src/sidepanel/state/studio-test-services';
import {
  actRecipe, byText, click, dataCase, dataRecipe, fakeServices, flush, MiniTabs, mount, productBinding, putDraft,
  registerFakeAct, shopBinding, storedDraft, typeInto, type Mounted,
} from './studio-b-fixtures';
import { fakeAppServices } from './shell-fixtures';

const undo: (() => void)[] = [];
let view: Mounted | undefined;
afterEach(() => { view?.unmount(); view = undefined; undo.splice(0).forEach((u) => u()); document.body.innerHTML = ''; });

function ListingStub() { return <p>Listing page {useParams().id}</p>; }

async function render(ui: ReactElement, s: StudioServices, path = '/studio/d1/tests') {
  view = await mount(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AppServicesProvider value={fakeAppServices({ studio: s })}>
        <StudioServicesProvider value={s}>
          <Routes>
            <Route path="/studio/:draftId/*" element={ui} />
            <Route path="/dashboard" element={ui} />
            <Route path="/store/l/:id" element={<ListingStub />} />
          </Routes>
          <DialogLayer />
        </StudioServicesProvider>
      </AppServicesProvider>
    </MemoryRouter>,
  );
  await flush(10);
  return view.el;
}

const row = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`tr[data-case="${id}"]`)!;
const HTML = '<html><body><span class="price">24.99</span><span class="stock">In stock</span></body></html>';
const OLD_AND_NEW = 'Blue kettle. Was 2.49. Now 24.99. In stock.';

describe('Tests page', () => {
  it('runs all cases, shows pass/fail with levels, saves a report with the content hash, and Fix this makes the case pass', async () => {
    const s = fakeServices();
    s.device.setScript([{ match: /current selling price/, json: { price: 24.99, inStock: true } }, { json: { price: 2.49, inStock: true } }]);
    s.builderClient.setScript([{
      match: /You fix a Once recipe/,
      json: { ops: [{ op: 'replace', path: '/steps/1/instruction', value: JSON.stringify('Extract the current selling price as a number and whether it is in stock.') }], explanation: 'Use the current price, not the old one.' },
    }]);
    await putDraft('d1', { recipe: dataRecipe(), testCases: [dataCase('t01', { source: { text: OLD_AND_NEW } }), dataCase('t02', { source: { text: HTML } })] }, { product: productBinding() });
    const el = await render(<Tests />, s);

    expect(el.textContent).toContain('Tests always run as a dry run');
    await click(byText(el, 'Run all'));
    await flush(10);
    expect(row(el, 't01').textContent).toContain('Fail');
    expect(row(el, 't01').textContent).toContain('facts.price: expected 24.99, got 2.49');
    expect(row(el, 't02').textContent).toContain('Pass');
    expect(row(el, 't02').textContent).toContain('facts: No model');
    expect(row(el, 't01').textContent).toContain('facts: On device');

    const saved = await storedDraft('d1');
    expect(saved.lastReport).toMatchObject({ n: 2, pass: 1, levels: { L0: 1, L1: 1, L2: 0 }, contentHash: await contentHash(dataRecipe()) });
    expect(el.querySelector('[data-testid="report-summary"]')!.textContent).toContain('1 of 2 pass');

    // E2E-15b: Fix this → consent → diff → accept → the case passes.
    await click(byText(row(el, 't01'), 'Fix this'));
    expect(document.body.textContent).toContain('Exactly what will be sent');
    await click(byText(document.body, 'Send'));
    await flush(10);
    expect(document.body.textContent).toContain('Use the current price, not the old one.');
    expect(document.body.querySelector('[aria-label="Changes to the recipe"]')!.textContent).toContain('current selling price');
    await click(byText(document.body, 'Accept and re-run'));
    await flush(10);
    expect((await storedDraft('d1')).recipe.steps[1]).toMatchObject({ instruction: expect.stringContaining('current selling price') });
    expect(row(el, 't01').textContent).toContain('Pass');
    expect(el.textContent).toContain('Fix accepted. The case passes now.');

    // The old t02 result belongs to the previous version; Run all saves a fresh report.
    expect(row(el, 't02').textContent).toContain('older version');
    await click(byText(el, 'Run all'));
    await flush(10);
    expect((await storedDraft('d1')).lastReport).toMatchObject({ n: 2, pass: 2 });
  });

  it('rejecting a fix leaves the recipe as it was', async () => {
    const s = fakeServices();
    s.device.setScript([{ json: { price: 2.49, inStock: true } }]);
    s.builderClient.setScript([{ json: { ops: [{ op: 'replace', path: '/steps/1/instruction', value: '"Extract the current price and stock."' }], explanation: 'x' } }]);
    await putDraft('d1', { recipe: dataRecipe(), testCases: [dataCase('t01', { source: { text: OLD_AND_NEW } })] });
    const el = await render(<Tests />, s);
    await click(byText(el, 'Run'));
    await flush(10);
    await click(byText(row(el, 't01'), 'Fix this'));
    await click(byText(document.body, 'Send'));
    await flush(10);
    await click(byText(document.body, 'Reject'));
    expect((await storedDraft('d1')).recipe).toEqual(dataRecipe());
  });

  it('adds a case through the editor and refuses invalid ones', async () => {
    const s = fakeServices();
    await putDraft('d1', { recipe: dataRecipe() });
    const el = await render(<Tests />, s);
    expect(el.textContent).toContain('No test cases yet');
    await click(byText(el, 'Add case'));
    const area = document.body.querySelector('textarea')!;
    await typeInto(area, '{"id":"bad id","name":"x","kind":"data"}');
    await click(byText(document.body, 'Save case'));
    expect(document.body.querySelector('[role="alert"]')!.textContent).toContain('id');
    await typeInto(area, JSON.stringify(dataCase('t01')));
    await click(byText(document.body, 'Save case'));
    expect((await storedDraft('d1')).testCases.map((c) => c.id)).toEqual(['t01']);
    await click(byText(el, 'Delete case t01', 'button') ?? el.querySelector('[aria-label="Delete case t01"]'));
    expect((await storedDraft('d1')).testCases).toEqual([]);
  });

  it('generates cases with cloud AI after consent', async () => {
    const s = fakeServices();
    s.builderClient.setScript([{ match: /You write test cases/, json: { cases: JSON.stringify([{ name: 'normal', source: { text: 'Now 3.00 in stock' }, expected: { 'facts.price': 3 } }]) } }]);
    await putDraft('d1', { recipe: dataRecipe() });
    const el = await render(<Tests />, s);
    await click(byText(el, 'Generate cases'));
    await click(byText(document.body, 'Send'));
    await flush(10);
    expect((await storedDraft('d1')).testCases).toMatchObject([{ id: 't01', name: 'normal', kind: 'data' }]);
  });
});

describe('Debug page', () => {
  it('runs to the addToCart breakpoint, continues, and asks before turning dry run off', async () => {
    undo.push(registerFakeAct());
    const tabs = new MiniTabs();
    const s = fakeServices({ tabs: async () => tabs });
    await putDraft('d1', { recipe: actRecipe(), testCases: [{ id: 't01', name: 'a', kind: 'act', inputs: { shopUrl: 'http://localhost:5174/demo/shop/' } }] }, { shop: shopBinding() });
    const el = await render(<Debug />, s, '/studio/d1/debug');

    const status = () => el.querySelector('[data-testid="debug-status"]')!.textContent;
    expect(status()).toBe('Not started.');
    await click(el.querySelector('[aria-label="Break before add"]'));
    await click(byText(el, 'Run to breakpoint'));
    await flush(10);
    expect(status()).toBe('Paused before add.');
    expect(el.querySelector('[aria-current="step"]')!.getAttribute('data-step')).toBe('add');
    expect(tabs.highlights).toContain('add: addToCart');
    await click(byText(el, 'Continue'));
    await flush(10);
    expect(status()).toBe('Finished (ok).');
    expect(tabs.acted).toEqual(['#add']);

    await click(el.querySelector('[data-step="order"] button'));
    expect(el.textContent).toContain('would click: Place order');

    const dry = byText(el, /Dry run/, 'label')!.querySelector('input')!;
    await click(dry);
    expect(document.body.textContent).toContain('Turn off dry run?');
    await click(byText(document.body, 'Keep dry run'));
    expect(dry.checked).toBe(true);
    await click(dry);
    await click(byText(document.body, 'Turn off dry run'));
    expect(dry.checked).toBe(false);
    expect(el.textContent).toContain('Dry run is off');
  });
});

const listing = (over: Partial<Listing> = {}): Listing => ListingSchema.parse({
  id: 'price-check', ownerUid: 'u1', authorName: 'Demo creator', title: 'Price check', description: 'd', kind: 'watch', category: 'shopping',
  tags: [], trigger: { type: 'manual' }, permissions: ['net.fetch'], sites: [], price: { amount: 0, currency: 'USD' }, status: 'published',
  latestVersion: '1.0.0', firstPublishedAt: 1, updatedAt: 1, firstHash: 'a'.repeat(64), latestHash: 'a'.repeat(64), structureHash: 'b'.repeat(64),
  stats: { installs: 12, activeUsers7d: 5, runs7d: 40, success7d: 36, L0_7d: 30, L1_7d: 8, L2_7d: 2, reports: 0 },
  ...over,
});

function fakeStore(over: Partial<StudioStoreApi> = {}): StudioStoreApi {
  return {
    account: async () => ({ uid: 'u1', googleLinked: true, profile: { uid: 'u1', displayName: 'Me', createdAt: 1, roles: [], trusted: false, sellerEligible: false, stats: { listings: 1, installs: 0, ratingAvg: 0 } } }),
    publish: vi.fn(async (req) => ok({ id: req.recipe.id, version: req.recipe.version, contentHash: req.testReport.contentHash!, firstPublishedAt: 1 })),
    uploadIcon: vi.fn(async () => ok('up_1')),
    myListings: async () => ok([listing()]),
    daily: async () => ok([]),
    reviews: async () => ok([]),
    reply: vi.fn(async () => ok({ ok: true })),
    sales: async () => ok([]),
    ...over,
  };
}

describe('Publish page', () => {
  it('lists pre-check problems with links to fix them, and locks the price with a reason', async () => {
    const s = fakeServices({ store: fakeStore() });
    await putDraft('d1', { recipe: dataRecipe() });
    const el = await render(<Publish />, s, '/studio/d1/publish');
    const problems = el.querySelector('[aria-label="Problems to fix before publishing"]')!;
    expect(problems.textContent).toContain('There is no test report yet.');
    expect(problems.querySelector('a')!.getAttribute('href')).toBe('/studio/d1/tests');
    const price = el.querySelector<HTMLInputElement>('#pub-price')!;
    expect(price.disabled).toBe(true);
    expect(el.textContent).toContain('Selling unlocks after one of your free listings');
    expect(byText(el, 'Publish')!.hasAttribute('disabled')).toBe(true);
  });

  it('publishes with the report and goes to the listing page (E2E-17 logic)', async () => {
    const store = fakeStore();
    const s = fakeServices({ store });
    const recipe = dataRecipe();
    const tc = dataCase('t01');
    const report = await buildReport(recipe, [{ id: 't01', pass: true, levels: { facts: 'L1' }, failedChecks: [], ms: 5 }]);
    await putDraft('d1', { recipe, testCases: [tc], lastReport: report });
    const el = await render(<Publish />, s, '/studio/d1/publish');
    expect(el.textContent).toContain('All checks pass on this computer');
    await typeInto(el.querySelector('#pub-tags'), 'price, alert');
    await typeInto(el.querySelector('#pub-log'), 'First version');
    await click(byText(el, 'Publish'));
    await flush(10);
    expect(store.publish).toHaveBeenCalledWith({
      recipe, testReport: report, testCases: [tc],
      listing: { title: 'Price check', description: recipe.description, category: 'shopping', tags: ['price', 'alert'], price: { amount: 0, currency: 'USD' }, changelog: 'First version' },
      provenance: { source: 'studio' },
    });
    expect(view!.el.textContent).toContain('Listing page price-check');
  });

  it('maps a gate error to a fix', async () => {
    const store = fakeStore({ publish: vi.fn(async () => err({ code: 'DUPLICATE' as const, message: 'This recipe matches another listing.' })) });
    const s = fakeServices({ store });
    const recipe = dataRecipe();
    await putDraft('d1', { recipe, lastReport: await buildReport(recipe, [{ id: 't01', pass: true, levels: {}, failedChecks: [], ms: 1 }]) });
    const el = await render(<Publish />, s, '/studio/d1/publish');
    await click(byText(el, 'Publish'));
    await flush(10);
    const alert = el.querySelector('[aria-label="The store did not publish this"]')!;
    expect(alert.textContent).toContain('This recipe matches another listing.');
    expect(alert.textContent).toContain('Remix it from the store');
  });
});

describe('Dashboard', () => {
  it('shows numbers equal to the daily docs, level share, failures per step, reviews with reply and revenue (E2E-18 logic)', async () => {
    const daily: Daily[] = [
      { date: '20261128', runs: 10, success: 9, L0: 14, L1: 4, L2: 2, installs: 3 },
      { date: '20261127', runs: 6, success: 5, L0: 6, L1: 0, L2: 0, installs: 1 },
    ];
    const reviews: Review[] = [{ uid: 'r1', rating: 4, text: 'Works well', createdAt: 1, updatedAt: 1, verifiedRuns: 3 }];
    const orders: Order[] = [{ id: 'o1', buyerUid: 'b', sellerUid: 'u1', recipeId: 'price-check', amount: 250, currency: 'USD', mode: 'test', status: 'paid', createdAt: 1 }];
    const store = fakeStore({ daily: async () => ok(daily), reviews: async () => ok(reviews), sales: async () => ok(orders) });
    const base = { recipeId: 'price-check', recipeVersion: '1.0.0', at: 1, attempt: 1, reason: 'ok', ms: 1, leftDevice: false };
    const ledger = [
      { ...base, runId: 'r1', stepId: 'page', kind: 'code.fetch_page', level: 'code' as const },
      { ...base, runId: 'r1', stepId: 'facts', kind: 'ai.extract', level: 'L1' as const, verdict: 'pass' as const },
      { ...base, runId: 'r2', stepId: 'page', kind: 'code.fetch_page', level: 'code' as const },
      { ...base, runId: 'r2', stepId: 'facts', kind: 'ai.extract', level: 'L1' as const, verdict: 'fail' as const },
    ];
    const s = fakeServices({ store, ledger: async () => ledger, localRecipe: async () => dataRecipe() });
    const el = await render(<Dashboard />, s, '/dashboard');
    const val = (id: string) => el.querySelector(`[data-testid="${id}"]`)!.textContent;
    expect(val('installs')).toBe('12');
    expect(val('active')).toBe('5');
    expect(val('runs')).toBe('16');
    expect(val('success')).toBe('88%');
    expect(val('daily-installs')).toBe('4');
    expect(val('level-L0')).toBe('20');
    expect(val('level-L1')).toBe('4');
    expect(val('level-L2')).toBe('2');
    expect(el.textContent).toContain('No model 77%');
    expect(val('revenue')).toBe('$2.50');
    expect(val('revenue-total')).toBe('$2.50');
    // Same words and numbers as the Once app's Creator tab: gross test-mode sales, no fee, no money.
    expect(el.textContent).toContain('Test-mode gross, all listings: $2.50 from 1 test-mode sale');
    expect(el.textContent).toContain(SALES_NOTE);
    expect(el.querySelector('a[href="once.html#/app/creator"]')?.textContent).toBe('Open the Creator tab in Once');
    expect(el.textContent).toContain('Classic view, same store.');
    expect(el.textContent).toContain('Build calls today');
    const failures = [...el.querySelectorAll('tr')].find((r) => r.querySelector('th')?.textContent === 'facts')!;
    expect(failures.textContent).toBe('facts2150%');

    await typeInto(el.querySelector('#reply-r1'), 'Thanks!');
    await click(byText(el, 'Reply'));
    expect(store.reply).toHaveBeenCalledWith('price-check', 'r1', 'Thanks!');
  });

  it('says why when the store is not connected', async () => {
    const el = await render(<Dashboard />, fakeServices({ storeReason: 'Not connected to the store in this context.' }), '/dashboard');
    expect(el.textContent).toContain('Not connected to the store in this context.');
  });
});
