// @vitest-environment happy-dom
// The platform seam's web side: in-tab schedules, the shared run record, and the default key-value store.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupPrice } from '../src/hybrid/configure-price';
import { browserKV, hybridKV, setHybridKV } from '../src/hybrid/platform/kv';
import { runRecorded, withRunState } from '../src/hybrid/platform/run-core';
import { everyMs, webSchedules } from '../src/hybrid/platform/web-schedules';
import { demoWorld, install, memoryStorage, picksFor, PRODUCT_URL } from '../src/hybrid/testing';

describe('webSchedules', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('runs each wanted install on its interval, holds paused ones, and drops ones no longer wanted', async () => {
    const ran: string[] = [];
    const s = webSchedules(async (id) => { ran.push(id); });
    const seen = vi.fn();
    s.subscribe(seen);
    s.sync([{ id: 'a', everyMs: 60_000, paused: false }, { id: 'b', everyMs: 120_000, paused: true }]);
    expect(seen).toHaveBeenCalled();
    expect(s.info().a!.nextAt).toBe(Date.now() + 60_000);
    expect(s.info().b).toEqual({ nextAt: null, running: false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ran).toEqual(['a']);
    s.sync([{ id: 'b', everyMs: 120_000, paused: false }]);
    expect(Object.keys(s.info())).toEqual(['b']);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(ran).toEqual(['a', 'b']);
    s.stop();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(ran).toEqual(['a', 'b']);
  });

  it('runNow runs an install at once and ignores unknown ids; an interval change re-arms', async () => {
    const ran: string[] = [];
    const s = webSchedules(async (id) => { ran.push(id); });
    s.sync([{ id: 'a', everyMs: 60_000, paused: true }]);
    await s.runNow('a');
    await s.runNow('nope');
    expect(ran).toEqual(['a']);
    s.sync([{ id: 'a', everyMs: 180_000, paused: false }]);
    expect(s.info().a!.nextAt).toBe(Date.now() + 180_000);
  });

  it('everyMs reads the every field in minutes, at least one, two when unset', () => {
    expect(everyMs(install('price-drop', { every: 5 }))).toBe(300_000);
    expect(everyMs(install('price-drop', { every: 0 }))).toBe(120_000);
    expect(everyMs(install('price-drop', {}))).toBe(120_000);
    expect(everyMs(install('price-drop', { every: 0.5 }))).toBe(60_000);
  });
});

describe('runRecorded and withRunState', () => {
  async function priced() {
    const w = demoWorld();
    w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99', 'In stock') }]);
    const s = await setupPrice(w.deps, { id: 'i-price-drop', title: 'Price drop alert', url: PRODUCT_URL });
    if (!s.ok) throw new Error(s.error);
    return { w, inst: install('price-drop', { url: PRODUCT_URL, target: 30, every: 2 }, { state: { binding: s.binding } }) };
  }

  it('records the price read, the target and that it alerted, for the dev log only', async () => {
    const { w, inst } = await priced();
    const notify = vi.fn();
    const r = await runRecorded({ ...w.deps, notify }, inst);
    expect(r.outcome.entry).toMatchObject({ ok: true, level: 'L0', calls: { L1: 0, L2: 0 } });
    expect(r.alerted).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
    expect(r.extra).toEqual({ url: PRODUCT_URL, target: 30, price: 24.99, priceText: '$24.99', alerted: true });
    const again = await runRecorded({ ...w.deps, notify }, { ...inst, state: r.outcome.state });
    expect(again.alerted).toBe(false);
  });

  it('saves the state only on the same config revision', async () => {
    const { w, inst } = await priced();
    const r = await runRecorded(w.deps, inst);
    const other = install('results-watch', { url: 'x' });
    expect(withRunState([inst, other], inst, r.outcome)[0]!.state.last?.ok).toBe(true);
    const edited = { ...inst, configRev: 1, state: {} };
    expect(withRunState([edited, other], inst, r.outcome)).toEqual([edited, other]);
  });
});

describe('hybridKV', () => {
  afterEach(() => { setHybridKV(browserKV); vi.unstubAllGlobals(); });

  it('is localStorage by default and can be replaced', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    hybridKV().set('k', 'v');
    expect(localStorage.getItem('k')).toBe('v');
    const mine = { get: () => 'mine', set: vi.fn(), subscribe: () => () => {} };
    setHybridKV(mine);
    expect(hybridKV().get('k')).toBe('mine');
  });

  it('survives blocked storage', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(browserKV.get('k')).toBeNull();
    expect(() => browserKV.set('k', 'v')).not.toThrow();
  });
});
