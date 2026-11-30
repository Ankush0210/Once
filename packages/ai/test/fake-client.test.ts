import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPickPrompt, buildPrompt, FakeAIClient, fakeClientsFromJson, PickSchema, pickReply, type BuiltPrompt } from '../src/index';
import { aiStep } from './helpers';

const prompt = (text: string): BuiltPrompt => ({ text, userText: text, estTokens: 1 });
const schema = aiStep().output;

afterEach(() => { vi.useRealTimers(); });

describe('FakeAIClient', () => {
  it('answers with the first rule whose regex matches the prompt text', async () => {
    const c = new FakeAIClient('L1', [{ match: /kettle/, json: { price: 24.99, inStock: true } }, { json: { price: 1, inStock: false } }]);
    expect(await c.generate(prompt('Blue kettle 24.99'), schema)).toEqual({ ok: true, value: { json: { price: 24.99, inStock: true }, raw: '{"price":24.99,"inStock":true}', ms: 0 } });
    expect(await c.generate(prompt('a mug'), schema)).toMatchObject({ ok: true, value: { json: { price: 1, inStock: false } } });
  });

  it('accepts a string match as a regex source', async () => {
    const c = new FakeAIClient('L2', [{ match: 'Task: .*price', json: { ok: 1 } }]);
    expect((await c.generate(prompt('Task: get the price'), schema)).ok).toBe(true);
    expect(await c.generate(prompt('Task: other'), schema)).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('uses rules up to `times`, which scripts "fail then pass"', async () => {
    const c = new FakeAIClient('L1', [{ json: { price: 'bad' }, times: 1 }, { json: { price: 2, inStock: true } }]);
    expect(await c.generate(prompt('x'), schema)).toMatchObject({ value: { json: { price: 'bad' } } });
    expect(await c.generate(prompt('x'), schema)).toMatchObject({ value: { json: { price: 2 } } });
    expect(await c.generate(prompt('x'), schema)).toMatchObject({ value: { json: { price: 2 } } });
  });

  it('returns raw text, parsing it when it is JSON and leaving json undefined when not', async () => {
    const c = new FakeAIClient('L1', [{ match: /json/, raw: '{"a":1}' }, { raw: 'Sure! Here is the price: 3' }]);
    expect(await c.generate(prompt('json'), schema)).toMatchObject({ value: { json: { a: 1 }, raw: '{"a":1}' } });
    const r = await c.generate(prompt('text'), schema);
    expect(r).toMatchObject({ ok: true, value: { raw: 'Sure! Here is the price: 3' } });
    expect(r.ok && r.value.json).toBeUndefined();
  });

  it('fails with timeout or error codes per level', async () => {
    const dev = new FakeAIClient('L1', [{ match: /t/, fail: 'timeout', times: 1 }, { fail: 'error' }]);
    expect(await dev.generate(prompt('t'), schema)).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
    expect(await dev.generate(prompt('t'), schema)).toMatchObject({ ok: false, error: { code: 'DEVICE_UNAVAILABLE' } });
    const cloud = new FakeAIClient('L2', [{ fail: 'error', times: 1 }, { fail: 'error', code: 'QUOTA_REACHED' }]);
    expect(await cloud.generate(prompt('x'), schema)).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE' } });
    expect(await cloud.generate(prompt('x'), schema)).toMatchObject({ ok: false, error: { code: 'QUOTA_REACHED' } });
  });

  it('waits latencyMs (under fake timers) and reports it as ms', async () => {
    vi.useFakeTimers();
    const c = new FakeAIClient('L1', [{ json: { a: 1 }, latencyMs: 500 }]);
    let done = false;
    const p = c.generate(prompt('x'), schema).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(499);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toMatchObject({ ok: true, value: { ms: 500 } });
  });

  it('returns TIMEOUT when the signal aborts during latency or before the call', async () => {
    vi.useFakeTimers();
    const c = new FakeAIClient('L1', [{ json: { a: 1 }, latencyMs: 30_000 }]);
    const ac = new AbortController();
    const p = c.generate(prompt('x'), schema, { signal: ac.signal });
    await vi.advanceTimersByTimeAsync(20_000);
    ac.abort();
    expect(await p).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
    expect(await c.generate(prompt('x'), schema, { signal: AbortSignal.abort() })).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
  });

  it('records every call with the full prompt, schema and options', async () => {
    const c = new FakeAIClient('L2', [{ json: {} }]);
    const p = buildPrompt(aiStep(), 'page text');
    const image = { mime: 'image/png' as const, data: 'AAAA' };
    await c.generate(p, schema, { image, temperature: 0 });
    expect(c.calls).toEqual([{ text: p.text, prompt: p, schema, opts: { image, temperature: 0 } }]);
  });

  it('setAvailable(false) makes available() false and calls fail, still recorded', async () => {
    const c = new FakeAIClient('L1', [{ json: {} }]);
    expect(await c.available()).toBe(true);
    c.setAvailable(false);
    expect(await c.available()).toBe(false);
    expect(await c.generate(prompt('x'), schema)).toMatchObject({ ok: false, error: { code: 'DEVICE_UNAVAILABLE' } });
    expect(c.calls).toHaveLength(1);
    c.setAvailable(true);
    expect((await c.generate(prompt('x'), schema)).ok).toBe(true);
  });

  it('setScript replaces the rules and can set availability', async () => {
    const c = new FakeAIClient('L2', [{ json: 1 }]);
    c.setScript({ available: false, rules: [{ json: 2 }] });
    expect(await c.available()).toBe(false);
    c.setAvailable(true);
    expect(await c.generate(prompt('x'), schema)).toMatchObject({ value: { json: 2 } });
  });

  it('answers INTERNAL when nothing is scripted', async () => {
    expect(await new FakeAIClient('L1').generate(prompt('x'), schema)).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });
});

describe('fakeClientsFromJson (chrome.storage __fakeAiScript)', () => {
  it('builds device and cloud fakes from a JSON object', async () => {
    const r = fakeClientsFromJson(JSON.parse(JSON.stringify({
      L1: { available: false, rules: [] },
      L2: { rules: [{ match: 'kettle', json: { price: 24.99, inStock: true }, latencyMs: 0 }, { fail: 'error' }] },
    })));
    if (!r.ok) throw new Error(r.error.message);
    const { device, cloud } = r.value;
    expect(device.level).toBe('L1');
    expect(await device.available()).toBe(false);
    expect(cloud.level).toBe('L2');
    expect(await cloud.generate(prompt('Blue kettle'), schema)).toMatchObject({ ok: true, value: { json: { price: 24.99 } } });
    expect(await cloud.generate(prompt('mug'), schema)).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE' } });
  });

  it('gives a level missing from the file an empty script', async () => {
    const r = fakeClientsFromJson({});
    expect(r.ok && (await r.value.device.available())).toBe(true);
  });

  it.each([
    ['not an object', 'script'],
    ['unknown level', { L3: { rules: [] } }],
    ['rules missing', { L1: {} }],
    ['bad fail mode', { L1: { rules: [{ fail: 'crash' }] } }],
    ['bad regex', { L1: { rules: [{ match: '(' }] } }],
    ['bad error code', { L2: { rules: [{ fail: 'error', code: 'NOPE' }] } }],
    ['unknown rule field', { L1: { rules: [{ jsn: {} }] } }],
  ])('rejects %s', (_, data) => {
    expect(fakeClientsFromJson(data)).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });
});

describe('pick rules (E2E scripts name elements, not candidate ids)', () => {
  const outline = {
    url: 'http://localhost:5174/demo/shop', title: 'Demo Shop',
    candidates: [
      { cid: 'c1', role: 'searchbox', name: 'Search products', region: 'header', near: '' },
      { cid: 'c2', role: 'button', name: 'Search', region: 'header', near: 'Search products' },
      { cid: 'c3', role: 'link', name: 'Cart (0)', region: 'header', near: '' },
    ],
  };
  const p = buildPickPrompt({ outline, items: [{ key: 'search', description: 'search box' }, { key: 'cart', description: 'cart link' }, { key: 'pay', description: 'pay' }] });

  it('answers each requested key with the first matching candidate, else none', () => {
    expect(pickReply(p.text, { search: '\\|searchbox\\|', cart: 'Cart \\(' })).toEqual({
      picks: [{ key: 'search', cid: 'c1' }, { key: 'cart', cid: 'c3' }, { key: 'pay', cid: 'none' }],
    });
  });

  it('works through fakeClientsFromJson', async () => {
    const r = fakeClientsFromJson({ L1: { rules: [{ match: 'You choose page elements', pick: { cart: 'cart' } }] } });
    if (!r.ok) throw new Error(r.error.message);
    const g = await r.value.device.generate(p, PickSchema);
    expect(g.ok && g.value.json).toEqual({ picks: [{ key: 'search', cid: 'none' }, { key: 'cart', cid: 'c3' }, { key: 'pay', cid: 'none' }] });
    expect(fakeClientsFromJson({ L1: { rules: [{ pick: { a: '(' } }] } })).toMatchObject({ ok: false });
  });
});
