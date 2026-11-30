// @vitest-environment happy-dom
// Create tab → "Publish to the store": sign-in where needed, the fee lock, the request (no test inputs), success and
// the server gate's id/version errors.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type Recipe } from '@once/spec';
import { storeError, type PublishRecipeRequest } from '@once/store-client';
import { CreateTab } from '../src/hybrid/components/CreateTab';
import { bumpPatch, newRecipeId } from '../src/hybrid/components/PublishDialog';
import { SAMPLE_BILLS } from '../src/hybrid/samples';
import { fakeStore } from '../src/hybrid/store/fake';
import type { HybridStore, StoreUser } from '../src/hybrid/store/types';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

let root: Root | undefined;
let el: HTMLDivElement;
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { act(() => root?.unmount()); root = undefined; vi.unstubAllGlobals(); document.body.innerHTML = ''; });

const recipe = {
  specVersion: 1, id: 'bill-due-date', version: '1.0.0', kind: 'transform', category: 'money',
  title: 'Bill to reminder', description: 'Pull the biller, amount and due date out of a pasted bill.',
  trigger: { type: 'manual' }, permissions: [],
  inputs: [{ key: 'billText', label: 'Bill text', kind: 'longtext', required: true, scope: 'run' }],
  steps: [{
    id: 'facts', kind: 'ai.extract', instruction: 'Extract who the bill is from and the amount due.', input: '{{inputs.billText}}',
    output: { type: 'object', properties: { biller: { type: 'string' }, amount: { type: 'number' } }, required: ['biller', 'amount'] },
    route: 'local_first', checks: [{ type: 'grounded', fields: ['amount'] }],
  }],
} as unknown as Recipe;

const MAKER: StoreUser = { uid: 'u-maker', name: 'Demo Maker', google: true, sellerEligible: false };
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (text: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
const dialog = () => document.querySelector<HTMLElement>('[role=dialog]');

function setValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function mount(store: HybridStore | undefined, opts: { run?: boolean; onViewListing?: (id: string) => void } = {}) {
  localStorage.setItem('once.hybrid.recipe', JSON.stringify(recipe));
  const w = demoWorld();
  w.device.setScript([{ json: { biller: 'Northfield Water Services', amount: 48.2 }, times: 5 }]);
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(
    <CreateTab deps={w.deps as never} cloudReady nanoReady onSave={() => {}} onEntry={() => {}} store={store} onViewListing={opts.onViewListing} />,
  ));
  if (opts.run !== false) {
    setValue(el.querySelector<HTMLTextAreaElement>('.o-create__try textarea')!, SAMPLE_BILLS[0]!);
    await act(async () => { button('Run on Nano', el)!.click(); });
    await flush();
  }
}

async function openPublish() {
  await act(async () => { button('Publish to the store', el)!.click(); });
  return dialog()!;
}

describe('Publish to the store', () => {
  it('says so plainly when the store is not connected', async () => {
    await mount(undefined);
    expect(el.textContent).toContain('The store is not connected here.');
    expect(button('Publish to the store', el)).toBeUndefined();
  });

  it('signed out: shows the Google sign-in with why, then the button after sign-in', async () => {
    const store = fakeStore();
    await mount(store);
    expect(el.textContent).toContain('Publishing needs a Google sign-in.');
    expect(button('Publish to the store', el)).toBeUndefined();
    await act(async () => { button('Sign in with Google', el)!.click(); });
    const email = dialog()!.querySelector<HTMLInputElement>('input[type=email]')!;
    setValue(email, 'maker@example.com');
    await act(async () => { button('Sign in with local Google')!.click(); });
    expect(el.textContent).toContain('Signed in as');
    expect(button('Publish to the store', el)!.disabled).toBe(false);
  });

  it('needs a Nano run first', async () => {
    await mount(fakeStore({}, MAKER), { run: false });
    expect(button('Publish to the store', el)!.disabled).toBe(true);
    expect(el.textContent).toContain('Run it on Nano first');
  });

  it('locks the fee until the account may sell, says test mode, and shows the consent and test summary', async () => {
    await mount(fakeStore({}, MAKER));
    const d = await openPublish();
    const radios = d.querySelectorAll<HTMLInputElement>('input[type=radio]');
    expect(radios[0]!.checked).toBe(true);
    expect(radios[1]!.disabled).toBe(true);
    expect(d.textContent).toContain('Selling unlocks after');
    expect(d.textContent).toContain('Test mode: no real money moves.');
    expect(d.textContent).toContain('1 run · 1 passed the checks · 1 fully on device · 1 Nano calls · 0 cloud calls');
    expect(d.textContent).toContain('Your test inputs and Nano\'s answers stay on this device.');
    expect(d.querySelector('input[autocomplete^=cc]')).toBeNull();
  });

  it('on the local emulators a new creator can turn selling on, labelled as a demo grant, then set a fee', async () => {
    const store = fakeStore({}, MAKER);
    const grantSeller = vi.spyOn(store, 'grantSeller');
    await mount(store);
    const d = await openPublish();
    const radios = () => d.querySelectorAll<HTMLInputElement>('input[type=radio]');
    expect(radios()[1]!.disabled).toBe(true);
    await act(async () => { button('Let this account sell (local demo only)', d)!.click(); });
    await flush();
    expect(grantSeller).toHaveBeenCalledTimes(1);
    expect(radios()[1]!.disabled).toBe(false);
    expect(d.textContent).toContain('granted for the local demo, not earned by verified runs');
    expect(button('Let this account sell', d)).toBeUndefined();
  });

  it('never offers the demo grant off the emulators', async () => {
    await mount({ ...fakeStore({}, MAKER), emulators: false });
    const d = await openPublish();
    expect(d.textContent).toContain('Selling unlocks after');
    expect(button('Let this account sell', d)).toBeUndefined();
  });

  it('with Set a fee chosen and no fee yet, says what Publish is waiting for', async () => {
    await mount(fakeStore({}, { ...MAKER, sellerEligible: true }));
    const d = await openPublish();
    act(() => { d.querySelectorAll<HTMLInputElement>('input[type=radio]')[1]!.click(); });
    const fee = d.querySelector<HTMLInputElement>('input[inputmode=decimal]')!;
    const publish = [...d.querySelectorAll('button')].find((b) => b.textContent === 'Publish')!;
    expect(publish.disabled).toBe(true);
    expect(document.getElementById(fee.getAttribute('aria-describedby')!)!.textContent).toBe('Type a fee to publish, like 2.50.');
    expect(fee.getAttribute('aria-invalid')).toBe('false');
    setValue(fee, 'abc');
    expect(document.getElementById(fee.getAttribute('aria-describedby')!)!.textContent).toBe('Type an amount from 0.01 to 1000, like 2.50.');
    expect(fee.getAttribute('aria-invalid')).toBe('true');
  });

  it('"Published" is remembered per account and forgotten when the store no longer has the listing', async () => {
    localStorage.setItem('once.hybrid.published', JSON.stringify(['u-maker:bill-due-date@1.0.0']));
    // Another account on this browser: Publish, not "Published".
    await mount(fakeStore({}, { ...MAKER, uid: 'u-other' }), { run: false });
    expect(button('Published · View in store', el)).toBeUndefined();
    expect(button('Publish to the store', el)).toBeDefined();
    act(() => root?.unmount());
    // The same account, after the store data was reset: the listing is gone, so Publish comes back.
    const listing = vi.fn(async () => err(storeError('NOT_FOUND', 'Listing bill-due-date is not available')));
    await mount(fakeStore({ listing }, MAKER), { run: false });
    await flush();
    expect(listing).toHaveBeenCalledWith('bill-due-date');
    expect(button('Published · View in store', el)).toBeUndefined();
    expect(button('Publish to the store', el)).toBeDefined();
    expect(localStorage.getItem('once.hybrid.published')).toBe('[]');
  });

  it('publishes free or with a fee; the request carries counts only, never test inputs; then View in store', async () => {
    const publish = vi.fn(async (_req: PublishRecipeRequest) => ok({ id: recipe.id, version: '1.0.0', contentHash: 'a'.repeat(64), firstPublishedAt: 1 }));
    const onViewListing = vi.fn();
    await mount(fakeStore({ publish }, { ...MAKER, sellerEligible: true }), { onViewListing });
    const d = await openPublish();
    act(() => { d.querySelectorAll<HTMLInputElement>('input[type=radio]')[1]!.click(); });
    const fee = d.querySelector<HTMLInputElement>('input[inputmode=decimal]')!;
    setValue(fee, '1.234');
    expect([...d.querySelectorAll('button')].find((b) => b.textContent === 'Publish')!.disabled).toBe(true);
    setValue(fee, '2.50');
    await act(async () => { [...d.querySelectorAll('button')].find((b) => b.textContent === 'Publish')!.click(); });
    await flush();

    const req = publish.mock.calls[0]![0];
    expect(req).not.toHaveProperty('testCases');
    expect(req.listing).toMatchObject({ title: 'Bill to reminder', category: 'money', price: { amount: 250, currency: 'USD' } });
    expect(req.testReport).toMatchObject({ id: recipe.id, n: 1, pass: 1, levels: { L0: 0, L1: 1, L2: 0 } });
    expect(req.provenance).toEqual({ source: 'studio', model: 'Gemini Nano' });
    expect(JSON.stringify(req)).not.toContain('Northfield');

    expect(dialog()!.textContent).toContain('Published');
    await act(async () => { button('View in store')!.click(); });
    expect(onViewListing).toHaveBeenCalledWith(recipe.id);
    expect(button('Published · View in store', el)).toBeDefined();
    expect(localStorage.getItem('once.hybrid.published')).toContain('u-maker:bill-due-date@1.0.0');
  });

  it('ID_TAKEN: a new id clears the runs and saves the recipe, so it is tested again', async () => {
    const publish = vi.fn(async () => err(storeError('ID_TAKEN', 'This id belongs to another creator.')));
    await mount(fakeStore({ publish }, MAKER));
    const d = await openPublish();
    await act(async () => { [...d.querySelectorAll('button')].find((b) => b.textContent === 'Publish')!.click(); });
    await flush();
    expect(d.textContent).toContain('This id belongs to another creator.');
    expect(d.textContent).toContain('Another creator owns this id.');
    await act(async () => { button('Use a new id and test again')!.click(); });
    const saved = JSON.parse(localStorage.getItem('once.hybrid.recipe')!) as Recipe;
    expect(saved.id).toMatch(/^bill-due-date-[a-z0-9]{4}$/);
    expect(dialog()).toBeNull();
    expect(button('Publish to the store', el)!.disabled).toBe(true);
    expect(el.textContent).toContain('Run it on Nano first');
  });

  it('VERSION_EXISTS offers the next patch version', async () => {
    await mount(fakeStore({ publish: async () => err(storeError('VERSION_EXISTS', 'Version 1.0.0 exists.')) }, MAKER));
    const d = await openPublish();
    await act(async () => { [...d.querySelectorAll('button')].find((b) => b.textContent === 'Publish')!.click(); });
    await flush();
    await act(async () => { button('Use version 1.0.1 and test again')!.click(); });
    expect((JSON.parse(localStorage.getItem('once.hybrid.recipe')!) as Recipe).version).toBe('1.0.1');
  });
});

describe('id and version helpers', () => {
  it('a new id keeps to 64 characters; a patch bump drops a pre-release', () => {
    expect(newRecipeId('a'.repeat(64), () => 0)).toBe(`${'a'.repeat(59)}-aaaa`);
    expect(newRecipeId('bill', () => 0.99)).toBe('bill-9999');
    expect(bumpPatch('1.2.3')).toBe('1.2.4');
    expect(bumpPatch('1.2.3-beta.1')).toBe('1.2.4');
  });
});
