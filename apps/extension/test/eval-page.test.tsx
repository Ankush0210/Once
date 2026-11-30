// Eval page (card F4): dev builds only, lists the bundled recipes, needs the eval-session cloud consent before a
// run, shows progress and a summary, and downloads the results file under its date.
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import type { Bundle, EvalPackage } from '../src/sidepanel/pages/eval/bundle';
import { Eval, type EvalPageProps } from '../src/sidepanel/pages/eval/Eval';
import type { EvalFile } from '../src/sidepanel/pages/eval/results';
import { evalConsentStore, evalQuota, type EvalEnv } from '../src/sidepanel/pages/eval/runner';
import { AppServicesProvider, type AppServices } from '../src/sidepanel/state/services';
import { fakeAppServices } from './shell-fixtures';
import { byText, click, dataCase, dataRecipe, fakeServices, flush, mount, productBinding, type Mounted } from './studio-b-fixtures';

const PAGE = '<html><body><p class="price">24.99</p><p class="stock">In stock</p></body></html>';
const pkg = (): EvalPackage => ({
  id: 'price-check', recipe: dataRecipe(), cases: [dataCase('t01', { source: { htmlFile: 'p.html' } }), dataCase('t02')],
  rules: { product: productBinding().rules! }, files: ['p.html'], text: () => PAGE, image: () => { throw new Error('none'); },
});

const env = (): EvalEnv => {
  const reply = [{ json: { price: 24.99, inStock: true } }];
  return {
    device: new FakeAIClient('L1', reply), cloud: new FakeAIClient('L2', reply), policy: () => DEFAULT_POLICY,
    consent: { store: evalConsentStore(), ask: async () => ({ ok: false }) }, quota: evalQuota(), allowLocalhost: true,
  };
};

let view: Mounted | undefined;
afterEach(() => { view?.unmount(); view = undefined; });

async function render(services: AppServices, props: EvalPageProps = {}) {
  const bundle: Bundle = { packages: [pkg()], issues: [] };
  view = await mount(
    <AppServicesProvider value={services}>
      <Eval loadRecipes={async () => bundle} makeEnv={() => env()} {...props} />
    </AppServicesProvider>,
  );
  await flush(5);
  return view;
}

const consentBox = (el: HTMLElement) => el.querySelector<HTMLInputElement>('.ev-consent input')!;

describe('Eval page', () => {
  it('is only in development builds', async () => {
    const v = await render(fakeAppServices({ devPages: false }));
    expect(v.el.textContent).toContain('only in development builds');
    expect(v.el.querySelector('.ev-consent')).toBeNull();
  });

  it('lists the recipes and their cases, with metadata prefilled', async () => {
    const v = await render(fakeAppServices({ studio: fakeServices() }));
    expect(v.el.querySelector('h1')!.textContent).toBe('Eval');
    expect(v.el.textContent).toContain('Price check');
    expect(v.el.textContent).toContain('price-check · watch · 2 cases');
    const date = v.el.querySelector<HTMLInputElement>('.ev-meta input')!;
    expect(date.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const inputs = [...v.el.querySelectorAll<HTMLInputElement>('.ev-meta input')].map((i) => i.value);
    expect(inputs).toContain(DEFAULT_POLICY.cloudModel);
  });

  it('runs only after the eval-session cloud consent is ticked, then downloads the results', async () => {
    const saved: { name: string; text: string }[] = [];
    const v = await render(fakeAppServices({ studio: fakeServices() }), { save: (name, text) => saved.push({ name, text }) });
    const runBtn = byText(v.el, /^Run \d+ runs$/)!;
    expect(runBtn.textContent).toBe('Run 7 runs');
    expect((runBtn as HTMLButtonElement).disabled).toBe(true);
    await click(consentBox(v.el));
    expect((runBtn as HTMLButtonElement).disabled).toBe(false);
    await click(runBtn);
    await flush(20);
    expect(v.el.querySelector('[role="status"]')!.textContent).toContain('7 of 7 runs');
    expect(v.el.querySelector('progress')!.getAttribute('value')).toBe('7');
    const row = v.el.querySelector('.ev-table tbody tr')!;
    expect(row.textContent).toContain('2/2 (100%)');
    await click(byText(v.el, /^Download \d{4}-\d{2}-\d{2}\.json$/));
    expect(saved).toHaveLength(1);
    const file = JSON.parse(saved[0]!.text) as EvalFile;
    expect(saved[0]!.name).toBe(`${file.date}.json`);
    expect(file).toMatchObject({ complete: true, recipes: [{ id: 'price-check', n: 2, pass: 2 }] });
    expect(v.el.textContent).toContain(`eval/results/${file.date}.json`);
  });

  it('runs only the selected recipes', async () => {
    const v = await render(fakeAppServices({ studio: fakeServices() }));
    await click(byText(v.el, 'Select none'));
    expect(byText(v.el, 'Run 0 runs')).toBeDefined();
    await click(consentBox(v.el));
    expect((byText(v.el, 'Run 0 runs') as HTMLButtonElement).disabled).toBe(true);
  });

  it('says why when the models are not available', async () => {
    const v = await render(fakeAppServices({ studio: null, studioReason: 'no Firebase config' }));
    expect(v.el.querySelector('[role="alert"]')!.textContent).toContain('no Firebase config');
    await click(consentBox(v.el));
    expect((byText(v.el, /^Run \d+ runs$/) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reports files that could not be read', async () => {
    const services = fakeAppServices({ studio: fakeServices() });
    const v = await render(services, { loadRecipes: async () => ({ packages: [pkg()], issues: [{ recipe: 'x', file: 'tests/t01.json', message: 'bad id' }] }) });
    expect(v.el.textContent).toContain('x/tests/t01.json: bad id');
  });
});
