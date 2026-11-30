import { subStepsOf, validateRecipe, type Fingerprint, type RecordedEvent, type Recipe } from '@once/spec';
import { describe, expect, it } from 'vitest';
import {
  creatorBindings, enforceRecordedCommits, findLoop, fromRecording, preprocessRecording, recordingSkeleton, sitePatterns,
} from '../src/from-recording';
import { buildRecordingPrompt, RECORDING_OUT, recordingText } from '../src/prompts/recording';
import { ALLOW_LOCALHOST, loadRecording, makeDeps, recipeReply } from './helpers';

const B = 'http://localhost:5174/demo/shop';

describe('preprocessRecording (shop fixture)', () => {
  const sum = preprocessRecording(loadRecording());

  it('merges typing, drops focus clicks and folds Enter, submit and navigation into actions', () => {
    expect(sum.actions.map((a) => `${a.kind}:${a.fingerprint?.name ?? a.url}`)).toEqual([
      'type:Search products', 'click:Oat milk, 1 litre', 'click:Add to cart',
      'type:Search products', 'click:Dark roast coffee beans, 500 g', 'click:Add to cart',
      'click:Cart (2)', 'click:Proceed to checkout', 'click:Place order',
    ]);
    expect(sum.actions[0]).toMatchObject({ value: 'oat milk', submit: true, navigatesTo: `${B}/search?q=oat+milk` });
    expect(sum.actions[1]!.navigatesTo).toBe(`${B}/product/oat-milk`);
    expect(sum.actions[2]!.navigatesTo).toBeUndefined();
  });

  it('marks commit by words and by form submit', () => {
    expect(sum.actions.filter((a) => a.commit).map((a) => a.fingerprint?.name)).toEqual(['Proceed to checkout', 'Place order']);
    const extra = preprocessRecording(loadRecording(), ['add to cart']);   // Remote Config commit_words
    expect(extra.actions.filter((x) => x.commit).map((x) => x.fingerprint?.name)).toContain('Add to cart');
  });

  it('finds the repeated block over the typed values', () => {
    expect(sum.loop).toEqual({ start: 0, length: 3, times: 2, typeAt: 0, values: ['oat milk', 'coffee beans'] });
  });

  it('derives the site pattern from every URL', () => {
    expect(sum.sites).toEqual([`${B}*`]);
    expect(sum.masked).toBe(0);
  });
});

describe('recordingSkeleton (shop fixture)', () => {
  const sum = preprocessRecording(loadRecording());
  const { recipe, sources } = recordingSkeleton(sum);

  it('is a valid recipe with targets, a list input, a forEach and a commit target', () => {
    const v = validateRecipe(recipe, ALLOW_LOCALHOST);
    expect(v.ok ? [] : v.error).toEqual([]);
    expect(Object.keys(recipe.targets ?? {})).toEqual(['searchProducts', 'itemLink', 'addToCart', 'cart', 'proceedToCheckout', 'placeOrder']);
    expect(recipe.inputs.map((i) => [i.key, i.kind])).toEqual([['startUrl', 'url'], ['items', 'list']]);
    const loop = recipe.steps.find((s) => s.forEach);
    expect(loop).toMatchObject({ id: 'eachItem', kind: 'act.sequence', forEach: '{{inputs.items}}' });
    expect(recipe.targets?.placeOrder?.commit).toBe(true);
    expect(recipe.targets?.addToCart?.commit).toBeUndefined();
  });

  it('builds the loop body from the first repeat, with asserts after navigation', () => {
    const loop = recipe.steps.find((s) => s.kind === 'act.sequence')!;
    expect(subStepsOf(loop)).toEqual([
      { kind: 'act.type', target: 'searchProducts', with: { text: '{{item}}', submit: true } },
      { kind: 'act.assert', with: { urlMatches: '/demo/shop/search' } },
      { kind: 'act.click', target: 'itemLink' },
      { kind: 'act.assert', with: { urlMatches: '/demo/shop/product/' } },
      { kind: 'act.click', target: 'addToCart' },
    ]);
    expect(recipe.steps.map((s) => s.id)).toEqual(['open', 'eachItem', 'click1', 'assert2', 'click3', 'assert4', 'click5', 'assert6']);
  });

  it('describes targets from fingerprints, generically when the name changes per item', () => {
    expect(recipe.targets?.searchProducts).toEqual({ description: 'The searchbox "Search products" in the header', role: 'searchbox', binding: 'site' });
    expect(recipe.targets?.itemLink?.description).toBe('The link the user picked for each item in the main area (first: "Oat milk, 1 litre")');
    expect(recipe.setup?.bindings[0]).toMatchObject({ id: 'site', kind: 'targets', page: '{{inputs.startUrl}}' });
  });

  it('keeps typed values out of input defaults', () => {
    expect(JSON.stringify(recipe.inputs)).not.toContain('oat milk');
    expect(recipe.inputs[0]!.default).toBe(B);
  });

  it('pre-fills a creator binding from the recorded locators', () => {
    const [b, ...rest] = creatorBindings(recipe, sources, sum.startUrl, 5);
    expect(rest).toEqual([]);
    expect(b).toMatchObject({ recipeId: 'recorded-automation', bindingId: 'site', url: B, createdBy: 'L0', status: 'ok', staleCount: 0 });
    expect(Object.keys(b!.locators ?? {})).toEqual(Object.keys(recipe.targets ?? {}));
    expect(b!.locators?.addToCart?.locator.css).toBe('#add-to-cart');
  });
});

describe('fromRecording', () => {
  const recording = loadRecording();
  const worded = (r: Recipe): Recipe => ({
    ...r,
    id: 'shop-reorder-recorded', title: 'Reorder my usual items', category: 'shopping',
    description: 'Searches the shop for each item on your list, adds it to the cart, and stops at the order button for you to confirm.',
    targets: { ...r.targets, placeOrder: { ...r.targets!.placeOrder!, description: 'The button that places the order', commit: false } },
  });

  it('the recorded shop flow becomes a valid recipe; code restores the commit mark the model dropped', async () => {
    const skeleton = recordingSkeleton(preprocessRecording(recording)).recipe;
    const { deps, cloud, asked } = makeDeps([{ json: recipeReply(worded(skeleton)) }]);
    const r = await fromRecording(deps, recording, { description: 'Reorder groceries' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { recipe, creatorBindings: bindings } = r.value;
    expect(recipe.id).toBe('shop-reorder-recorded');
    expect(recipe.targets?.placeOrder).toMatchObject({ commit: true, description: 'The button that places the order' });
    expect(recipe.inputs.some((i) => i.kind === 'list')).toBe(true);
    expect(recipe.steps.some((s) => s.forEach)).toBe(true);
    expect(bindings[0]?.recipeId).toBe('shop-reorder-recorded');
    expect(cloud.calls[0]!.schema).toBe(RECORDING_OUT);
    expect(asked[0]).toMatchObject({ call: 'recording' });
    expect(asked[0]!.preview).toContain('type "oat milk" into searchbox "Search products"');
  });

  it('repairs an invalid model recipe', async () => {
    const skeleton = recordingSkeleton(preprocessRecording(recording)).recipe;
    const broken = { ...skeleton, sites: [] };
    const { deps, cloud } = makeDeps([{ json: recipeReply(broken), times: 1 }, { json: recipeReply(skeleton) }]);
    const r = await fromRecording(deps, recording);
    expect(r.ok).toBe(true);
    expect(cloud.calls).toHaveLength(2);
    expect(cloud.calls[1]!.text).toContain('It failed these checks:');
  });

  it('rejects a malformed recording without calling the model', async () => {
    const { deps, cloud } = makeDeps([]);
    const r = await fromRecording(deps, { url: B, events: [{ t: 1, kind: 'type', url: B, masked: true, value: 'secret' }] });
    expect(!r.ok && r.error.code).toBe('INVALID_RECIPE');
    expect(cloud.calls).toHaveLength(0);
  });

  it('prompt matches the snapshot', () => {
    const summary = preprocessRecording(recording);
    expect(buildRecordingPrompt({ summary, skeleton: recordingSkeleton(summary).recipe }).text).toMatchSnapshot();
  });
});

// ---- Pre-processing edge cases ----------------------------------------------------------

const fp = (role: Fingerprint['role'], name: string, region: Fingerprint['region'] = 'main'): Fingerprint =>
  ({ role, name, text: name, tag: role === 'button' ? 'button' : 'input', near: '', region });
const at = (css: string, role: Fingerprint['role'], name: string) => ({ fingerprint: fp(role, name), locator: { css } });
const P = 'https://portal.example.org/app/';

describe('pre-processing rules', () => {
  it('drops masked events and counts them; never types their value', () => {
    const events: RecordedEvent[] = [
      { t: 1, kind: 'type', url: P, ...at('#user', 'textbox', 'User name'), value: 'demo-user' },
      { t: 2, kind: 'type', url: P, ...at('#pw', 'textbox', 'Password'), masked: true },
      { t: 3, kind: 'click', url: P, ...at('#go', 'button', 'Sign in') },
    ];
    const sum = preprocessRecording({ url: P, events });
    expect(sum.masked).toBe(1);
    expect(sum.actions.map((a) => a.kind)).toEqual(['type', 'click']);
    const { recipe } = recordingSkeleton(sum);
    expect(recipe.targets?.password).toBeUndefined();
    expect(recipe.inputs.map((i) => i.key)).toEqual(['startUrl', 'userNameText']);
    expect(recordingText(sum)).toContain('1 protected field event(s)');
    expect(recipe.targets?.signIn?.commit).toBe(true);    // "sign" is a commit word
  });

  it('a navigation long after the last action is the user going somewhere: act.navigate', () => {
    const events: RecordedEvent[] = [
      { t: 0, kind: 'click', url: P, ...at('#a', 'button', 'Refresh') },
      { t: 10_000, kind: 'navigate', url: `${P}statements` },
      { t: 10_100, kind: 'navigate', url: `${P}statements/2026` },     // redirect
    ];
    const sum = preprocessRecording({ url: P, events });
    expect(sum.actions.map((a) => [a.kind, a.url])).toEqual([['click', P], ['navigate', `${P}statements/2026`]]);
    const { recipe } = recordingSkeleton(sum);
    expect(recipe.steps.at(-1)).toEqual({ id: 'navigate2', kind: 'act.navigate', with: { url: `${P}statements/2026` } });
    expect(validateRecipe(recipe).ok).toBe(true);
  });

  it('select and check merge per element; other keys than the catalog ones are dropped', () => {
    const events: RecordedEvent[] = [
      { t: 0, kind: 'select', url: P, ...at('#m', 'combobox', 'Month'), value: 'May' },
      { t: 1, kind: 'select', url: P, ...at('#m', 'combobox', 'Month'), value: 'June' },
      { t: 2, kind: 'check', url: P, ...at('#c', 'checkbox', 'Paper copy'), value: 'false' },
      { t: 3, kind: 'press', url: P, value: 'F5' },
      { t: 4, kind: 'press', url: P, value: 'Escape' },
    ];
    const { recipe } = recordingSkeleton(preprocessRecording({ url: P, events }));
    expect(recipe.steps.slice(1)).toEqual([
      { id: 'select1', kind: 'act.select', target: 'month', with: { option: 'June' } },
      { id: 'check2', kind: 'act.check', target: 'paperCopy', with: { checked: false } },
      { id: 'press3', kind: 'act.press', with: { key: 'Escape' } },
    ]);
  });

  it('a repeated block needs differing typed values to become a loop', () => {
    const typeSearch = (t: number, value: string): RecordedEvent => ({ t, kind: 'type', url: P, ...at('#q', 'searchbox', 'Search'), value });
    const go = (t: number): RecordedEvent => ({ t, kind: 'click', url: P, ...at('#go', 'button', 'Go') });
    const same = preprocessRecording({ url: P, events: [typeSearch(0, 'a'), go(1), typeSearch(2, 'a'), go(3)] });
    expect(findLoop(same.actions)).toBeUndefined();
    const diff = preprocessRecording({ url: P, events: [typeSearch(0, 'a'), go(1), typeSearch(2, 'b'), go(3), typeSearch(4, 'c'), go(5)] });
    expect(diff.loop).toMatchObject({ start: 0, length: 2, times: 3, values: ['a', 'b', 'c'] });
  });

  it('site patterns: one per origin, deepest common path', () => {
    expect(sitePatterns(['https://a.example.org/x/y', 'https://a.example.org/x/z', 'https://b.example.org/', 'mailto:x', 'nope'])).toEqual([
      'https://a.example.org/x*', 'https://b.example.org/*',
    ]);
  });

  it('enforceRecordedCommits only sets marks on targets that exist', () => {
    const draft = { targets: { pay: { description: 'Pay' } } };
    enforceRecordedCommits(draft, { pay: { commit: true }, gone: { commit: true } });
    expect(draft).toEqual({ targets: { pay: { description: 'Pay', commit: true } } });
  });
});
