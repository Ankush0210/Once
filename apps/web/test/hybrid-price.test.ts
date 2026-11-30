// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { FakeAIClient } from '@once/ai';
import { buildCandidates, pickAndTest, pricePickPrompt, readWithBinding } from '../src/hybrid/candidates';
import { setupPrice } from '../src/hybrid/configure-price';
import { parsePrice, parseStock, priceProblem } from '../src/hybrid/price';
import { runPriceCheck } from '../src/hybrid/runs';
import type { Install } from '../src/hybrid/storage';
import { demoWorld, install, picksFor, PRODUCT_URL } from '../src/hybrid/testing';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('parsePrice', () => {
  it.each([
    ['$24.99', 24.99], ['24,99 €', 24.99], ['USD 24.99', 24.99], ['€ 1.250,00', 1250], ['1,250.00 USD', 1250],
    ['$1,250', 1250], ['Now 19.5', 19.5], ['£7', 7], ['1 250,50 €', 1250.5], ['Price: $0.99', 0.99],
    ['$.99', 0.99], ['Was $30.00 Now $24.99', 24.99], ['Save 20%: $24.99', 24.99], ['2 for $10', 10],
    ['$24.99 USD', 24.99], ['Sale $19.99 (reg. $25.00)', 19.99],
  ])('%s → %s', (text, n) => expect(parsePrice(text)).toBe(n));
  // Two different prices with nothing saying which is current: no reading, so the run heals instead of guessing.
  it.each(['Price', 'In stock', '', 'free', '$30.00 $24.99', '.5', '20% off'])('%j → null', (text) => expect(parsePrice(text)).toBeNull());
  it('says when a reading is not believable as the price', () => {
    expect(priceProblem('$24.99')).toBeNull();
    expect(priceProblem('USD 19.99', '$24.99')).toBeNull(); // same currency, other spelling
    expect(priceProblem('Free delivery over $40.00', '$24.99')).toMatch(/delivery or discount note/);
    expect(priceProblem('A 1.7 litre kettle', '$24.99')).toMatch(/does not have the currency/);
    expect(priceProblem('€24.99', '$24.99')).toMatch(/does not have the currency/);
    expect(priceProblem('In stock')).toMatch(/is not a price/);
  });
  it('reads stock words', () => {
    expect(parseStock('In stock')).toBe(true);
    expect(parseStock('Available now')).toBe(true);
    expect(parseStock('Sold out')).toBe(false);
    expect(parseStock('Out of stock')).toBe(false);
    expect(parseStock('Blue kettle')).toBeNull();
  });
});

describe('candidate list', () => {
  it('v1 lists the price, stock and other number lines, not plain text', () => {
    const w = demoWorld();
    const { outline } = buildCandidates(parse(w.page('product')), PRODUCT_URL);
    const names = outline.candidates.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['$24.99', 'In stock', 'Free delivery on orders over $40.00.']));
    expect(names).not.toContain('Blue enamel kettle');
    expect(outline.candidates.every((c) => /^c\d+$/.test(c.cid) && c.name.length <= 80 && c.near.length <= 60)).toBe(true);
  });

  it('v2 lists the moved price and stock words', () => {
    const w = demoWorld();
    w.state.layout = 'v2';
    const { outline } = buildCandidates(parse(w.page('product')), PRODUCT_URL);
    const names = outline.candidates.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['$24.99', 'Available now']));
    expect(names).not.toContain('Price');
    expect(outline.candidates.length).toBeLessThanOrEqual(80);
  });
});

describe('price rules on other markup', () => {
  const pick = async (html: string, price: string) => {
    const doc = parse(html);
    const c = buildCandidates(doc, PRODUCT_URL);
    const nano = new FakeAIClient('L1', [{ json: picksFor(html, price) }]);
    return pickAndTest(nano, doc, c, pricePickPrompt(c), 0);
  };

  it.each([
    ['a table cell', '<table><tr><td>Kettle</td><td>$24.99</td></tr><tr><td>Mug</td><td>$8.00</td></tr></table>', '$24.99', '$19.99'],
    ['a list item', '<ul><li>Blue</li><li>$3.00</li></ul>', '$3.00', '$2.50'],
    ['a heading', '<main><h1>Kettle</h1><h2>$19.99</h2></main>', '$19.99', '$17.00'],
  ])('a price in %s gets a structural rule that still reads it after the price changes', async (_where, html, price, next) => {
    const r = await pick(html, price);
    expect(r.ok ? r.binding.priceLocator?.css : r.reason).not.toBe('*');
    if (!r.ok) return;
    expect(r.binding.priceLocator?.name).toBeUndefined();
    const changed = readWithBinding(parse(html.replace(price, next)), r.binding);
    expect(changed.ok && changed.value.priceText).toBe(next);
  });

  it('a sale price next to a struck-through old price reads as the sale price', async () => {
    const html = '<main><h1>Kettle</h1><p class="price"><del>$30.00</del> $24.99</p></main>';
    const { outline } = buildCandidates(parse(html), PRODUCT_URL);
    expect(outline.candidates.map((x) => x.name)).toEqual(['$24.99', '$30.00']);
    const r = await pick(html, '$24.99');
    expect(r.ok && r.values).toEqual({ price: 24.99, priceText: '$24.99' });
  });
});

async function setUp(w: ReturnType<typeof demoWorld>, target = 20): Promise<Install> {
  w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99', 'In stock') }]);
  const inst = install('price-drop', { url: PRODUCT_URL, target, every: 2 });
  const r = await setupPrice(w.deps, { id: inst.id, title: inst.title, url: PRODUCT_URL });
  if (!r.ok) throw new Error(r.error);
  return { ...inst, state: { binding: r.binding } };
}

describe('price setup (cloud picks, code builds and tests)', () => {
  it('cloud picks → locator → live test passes on v1, after showing only the candidate list', async () => {
    const w = demoWorld();
    w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99', 'In stock') }]);
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: PRODUCT_URL });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.values).toEqual({ price: 24.99, priceText: '$24.99', inStock: true });
    expect(r.binding.createdBy).toBe('L2');
    expect(r.binding.priceLocator?.name).toBeUndefined(); // the rule keys on structure, not the old price
    expect(readWithBinding(parse(w.page('product')), r.binding).ok).toBe(true);
    expect(w.cloud.calls).toHaveLength(1);
    expect(w.device.calls).toHaveLength(0);
    // What was shown is what was sent: page title and candidate lines, nothing else.
    expect(w.consents).toHaveLength(1);
    expect(w.cloud.calls[0]!.prompt.userText).toBe(w.consents[0]);
    expect(w.consents[0]).toContain('$24.99');
    const lines = w.consents[0]!.split('\n');
    expect(lines.slice(0, 2)).toEqual(['Page: Blue enamel kettle (localhost:5173)', 'Candidates (id|role|name|region|near):']);
    expect(lines.slice(2).every((l) => /^c\d+\|/.test(l))).toBe(true);
    expect(w.consents[0]).not.toContain('Demo Shop'); // text without numbers or stock words never leaves
    expect(r.entry).toMatchObject({ step: 'setup', level: 'L2', ok: true, calls: { L1: 0, L2: 1 }, sent: w.consents[0] });
  });

  it('declining the cloud sets it up with a Nano pick, and nothing is sent', async () => {
    const w = demoWorld();
    w.setConsent(false);
    w.device.setScript([{ json: picksFor(w.page('product'), '$24.99') }]);
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: PRODUCT_URL });
    expect(r.ok && r.binding.createdBy).toBe('L1');
    expect(r.ok && r.note).toMatch(/Nothing was sent/);
    expect(w.cloud.calls).toHaveLength(0);
    expect(r.entry.sent).toBeUndefined();
  });

  it('a pick that fails the live test is rejected; both failing gives a clear error', async () => {
    const w = demoWorld();
    w.cloud.setScript([{ json: picksFor(w.page('product'), 'In stock') }]); // stock line as the price: not a number
    w.device.setScript({ available: false, rules: [] });
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: PRODUCT_URL });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/not a price.*Gemini Nano is not available/);
  });

  it('an unreachable page fails clearly without any model call', async () => {
    const w = demoWorld();
    const r = await setupPrice(w.deps, { id: 'i1', title: 'x', url: 'http://localhost:5173/demo-pages/nope' });
    expect(!r.ok && r.error).toMatch(/could not load the page/);
    expect(w.cloud.calls.length + w.device.calls.length).toBe(0);
    expect(r.entry).toMatchObject({ level: 'L0', calls: { L1: 0, L2: 0 } }); // no model ran
  });

  it('a cloud model error is not called a failed live test', async () => {
    const w = demoWorld();
    w.cloud.setScript([{ fail: 'error' }]);
    w.device.setScript([{ json: picksFor(w.page('product'), '$24.99') }]);
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: PRODUCT_URL });
    expect(r.ok && r.note).toMatch(/^The cloud model could not answer \(.+\), so Gemini Nano tried instead\.$/);
    expect(r.entry.reason).toMatch(/cloud model error/);
    expect(r.entry).toMatchObject({ level: 'L1', calls: { L1: 1, L2: 1 } });
  });

  it('cancelling stops before anything is sent, and the entry says so', async () => {
    const w = demoWorld();
    const ac = new AbortController();
    const deps = { ...w.deps, confirmCloud: async () => { ac.abort(); return true; } };
    const r = await setupPrice(deps, { id: 'i1', title: 'Price drop alert', url: PRODUCT_URL }, () => {}, ac.signal);
    expect(r).toMatchObject({ ok: false, cancelled: true, error: 'Setup cancelled.' });
    expect(r.entry).toMatchObject({ ok: false, result: 'Setup cancelled', level: 'L0', calls: { L1: 0, L2: 0 } });
    expect(r.entry.sent).toBeUndefined();
    expect(w.cloud.calls.length + w.device.calls.length).toBe(0);
  });
});

describe('price runs', () => {
  it('v1 runs are L0 with no model calls, and alert once per drop', async () => {
    const w = demoWorld();
    let inst = await setUp(w, 20);
    const before = w.cloud.calls.length;

    let r = await runPriceCheck(w.deps, inst);
    expect(r.entry).toMatchObject({ level: 'L0', ok: true, calls: { L1: 0, L2: 0 }, result: '$24.99, in stock: not below 20.00' });
    expect(w.notes).toHaveLength(0);
    inst = { ...inst, state: r.state };

    w.state.price = 18.5;
    r = await runPriceCheck(w.deps, inst);
    expect(r.entry.level).toBe('L0');
    expect(w.notes).toHaveLength(1);
    expect(w.notes[0]!.title).toBe('Price dropped: $18.50');
    inst = { ...inst, state: r.state };

    r = await runPriceCheck(w.deps, inst); // still below: no second alert
    expect(w.notes).toHaveLength(1);
    expect(r.entry.reason).toMatch(/already alerted/);
    inst = { ...inst, state: r.state };

    w.state.price = 22;
    inst = { ...inst, state: (await runPriceCheck(w.deps, inst)).state };
    w.state.price = 19;
    await runPriceCheck(w.deps, inst); // a new drop alerts again
    expect(w.notes).toHaveLength(2);
    expect(w.device.calls).toHaveLength(0);
    expect(w.cloud.calls).toHaveLength(before);
  });

  it('v2: the L0 rule fails → Nano heals (L1) → value used → binding saved → next run is L0', async () => {
    const w = demoWorld();
    let inst = await setUp(w, 30);
    w.state.layout = 'v2';
    w.device.setScript([{ json: picksFor(w.page('product'), '$24.99', 'Available now') }]);

    const r = await runPriceCheck(w.deps, inst);
    expect(r.entry).toMatchObject({ level: 'L1', ok: true, step: 'heal', calls: { L1: 1, L2: 0 } });
    expect(r.entry.reason).toMatch(/^price rule failed \(price rule found 0 elements\) → Nano re-located the price → healed/);
    // The healed value is the one used for this run.
    expect(r.output).toEqual({ price: 24.99 });
    expect(r.entry.result).toBe('$24.99, in stock: below 30.00');
    expect(w.notes).toHaveLength(1); // 24.99 < 30
    expect(w.notes[0]!.title).toBe('Price dropped: $24.99');
    expect(r.state.binding!.stockLocator).toBeDefined();
    expect(r.state.binding!.healedAt).toBeDefined();
    expect(r.state.binding!.priceLocator).not.toEqual(inst.state.binding!.priceLocator);
    expect(w.device.calls[0]!.text).toContain('Previously it looked like');
    inst = { ...inst, state: r.state };

    const next = await runPriceCheck(w.deps, inst);
    expect(next.entry).toMatchObject({ level: 'L0', ok: true, calls: { L1: 0, L2: 0 } });
    expect(w.device.calls).toHaveLength(1);
  });

  it('v2 with Nano unavailable and cloud help off: clear failure, no cloud call', async () => {
    const w = demoWorld();
    const inst = await setUp(w);
    const cloudBefore = w.cloud.calls.length;
    w.state.layout = 'v2';
    w.device.setAvailable(false);
    const r = await runPriceCheck(w.deps, inst);
    expect(r.entry).toMatchObject({ ok: false, calls: { L1: 0, L2: 0 } });
    expect(r.entry.reason).toBe('price rule failed (price rule found 0 elements) → Gemini Nano is not available → cloud help is off, so nothing was sent');
    expect(r.entry.sent).toBeUndefined();
    expect(w.cloud.calls).toHaveLength(cloudBefore);
    expect(r.state.binding).toEqual(inst.state.binding);
  });

  it('v2: a Nano pick that fails the live test fails the run clearly, keeps the rule and sends nothing', async () => {
    const w = demoWorld();
    const inst = await setUp(w, 30);
    const cloudBefore = w.cloud.calls.length;
    w.state.layout = 'v2';
    w.device.setScript([{ json: picksFor(w.page('product'), 'Available now') }]);
    const r = await runPriceCheck(w.deps, inst);
    expect(r.entry).toMatchObject({ ok: false, level: 'L1', calls: { L1: 1, L2: 0 } });
    expect(r.entry.reason).toMatch(/Nano pick failed \(the picked text "Available now" is not a price\) → cloud help is off, so nothing was sent/);
    expect(r.state.binding).toEqual(inst.state.binding);
    expect(w.cloud.calls).toHaveLength(cloudBefore);
    expect(w.notes).toHaveLength(0);
  });

  it('v2: a heal that picks the delivery threshold is rejected, so no false alert', async () => {
    const w = demoWorld();
    const inst = await setUp(w, 50);
    w.state.layout = 'v2';
    w.device.setScript([{ json: picksFor(w.page('product'), 'Free delivery over $40.00') }]);
    const r = await runPriceCheck(w.deps, inst);
    expect(r.entry.ok).toBe(false);
    expect(r.entry.reason).toMatch(/delivery or discount note/);
    expect(w.notes).toHaveLength(0);
    expect(r.state.binding).toEqual(inst.state.binding);
  });

  it('a saved rule that lands on a number in another currency fails into a heal', () => {
    const doc = parse('<main><p class="price">€19.99</p></main>');
    const r = readWithBinding(doc, { priceLocator: { css: 'p.price' }, sampleText: '$24.99' });
    expect(!r.ok && r.reason).toMatch(/does not have the currency/);
  });

  it('a cloud heal records every page-derived part of the prompt: old price, candidates and Nano\'s failure', async () => {
    const w = demoWorld();
    const inst = await setUp(w, 30);
    const before = w.cloud.calls.length;
    w.state.layout = 'v2';
    w.device.setScript([{ json: picksFor(w.page('product'), 'Available now') }]);
    w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99') }]);
    const r = await runPriceCheck(w.deps, { ...inst, allowCloud: true });
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L1: 1, L2: 1 } });
    const sentText = w.cloud.calls[before]!.text;
    expect(r.entry.sent).toContain('Previously it looked like:');
    expect(r.entry.sent).toContain('"$24.99"');
    expect(r.entry.sent).toMatch(/Earlier picks failed: .*Available now/);
    // Every line of the prompt is either in the record or a fixed instruction line.
    const recorded = new Set(r.entry.sent!.split('\n'));
    const fixed = /^(You choose page elements|Find:|price — |stock — |Rules: |Output: )/;
    expect(sentText.split('\n').filter((l) => !recorded.has(l) && !fixed.test(l))).toEqual([]);
  });

  it('v2 with Nano unavailable and cloud help on: one cloud repair, with what was sent recorded', async () => {
    const w = demoWorld();
    const inst = await setUp(w);
    w.state.layout = 'v2';
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99') }]);
    const r = await runPriceCheck(w.deps, { ...inst, allowCloud: true });
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L1: 0, L2: 1 } });
    expect(r.entry.sent).toContain('$24.99');
    expect(r.entry.reason).toMatch(/cloud re-located the price → healed/);
  });

  it('askBeforeCloud (the extension): a fetched page is sent only after an OK on exactly the prompt; a no sends and spends nothing', async () => {
    for (const yes of [false, true]) {
      const w = demoWorld();
      const inst = await setUp(w);
      w.state.layout = 'v2';
      w.device.setAvailable(false);
      w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99') }]);
      const before = w.cloud.calls.length;
      let spent = 0;
      const quota = { allow: async () => true, spend: async () => { spent++; }, remaining: async () => 10 };
      const asked: string[] = [];
      const deps = { ...w.deps, quota, askBeforeCloud: true, confirmCloud: async (q: { preview: string }) => { asked.push(q.preview); return yes; } };
      const r = await runPriceCheck(deps, { ...inst, allowCloud: true });
      expect(asked).toHaveLength(1);
      if (yes) {
        expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L2: 1 } });
        expect(w.cloud.calls[before]!.prompt.userText).toBe(asked[0]);
        expect(r.entry.sent).toBe(asked[0]);
        expect(spent).toBe(1);
      } else {
        expect(r.entry).toMatchObject({ ok: false, calls: { L2: 0 } });
        expect(r.entry.sent).toBeUndefined();
        expect(r.entry.reason).toMatch(/you chose not to send/);
        expect(w.cloud.calls).toHaveLength(before);
        expect(spent).toBe(0);
      }
    }
  });

  it('askBeforeCloud without anyone to ask (a background run) sends nothing', async () => {
    const w = demoWorld();
    const inst = await setUp(w);
    w.state.layout = 'v2';
    w.device.setAvailable(false);
    const before = w.cloud.calls.length;
    const { confirmCloud: _none, ...base } = w.deps;
    const r = await runPriceCheck({ ...base, askBeforeCloud: true }, { ...inst, allowCloud: true });
    expect(r.entry).toMatchObject({ ok: false, calls: { L2: 0 } });
    expect(w.cloud.calls).toHaveLength(before);
  });
});
