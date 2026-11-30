// @vitest-environment happy-dom
// App on another platform (the extension's side panel): its schedules, header link, slot above My automations and a
// store that other contexts write to.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/hybrid/App';
import type { AppDeps } from '../src/hybrid/app-deps';
import { browserKV, setHybridKV } from '../src/hybrid/platform/kv';
import type { CardFlag, HybridKV, ScheduleHost, ScheduleWant } from '../src/hybrid/platform/types';
import { KEYS, type Install } from '../src/hybrid/storage';
import { demoWorld, install, RESULTS_URL } from '../src/hybrid/testing';

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; setHybridKV(browserKV); document.body.innerHTML = ''; });

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/** A store another context also writes: `external` changes a key and tells the app, as chrome.storage.onChanged does. */
function sharedKV(seed: Record<string, string>) {
  const data = new Map(Object.entries(seed));
  const subs = new Set<(k: string) => void>();
  const kv: HybridKV = {
    get: (k) => data.get(k) ?? null,
    set: (k, v) => { data.set(k, v); },
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
  };
  return { kv, data, external(k: string, v: string) { data.set(k, v); for (const f of subs) f(k); } };
}

function fakeSchedules() {
  const synced: ScheduleWant[][] = [];
  const ran: string[] = [];
  const host = (t: (id: string) => Promise<void>): ScheduleHost => {
    return {
      sync: (w) => { synced.push(w); },
      runNow: async (id) => { ran.push(id); await t(id); },
      info: () => ({}),
      subscribe: () => () => {},
      stop: vi.fn(),
    };
  };
  return { host, synced, ran };
}

function mount(sched: ReturnType<typeof fakeSchedules>, flags?: Record<string, CardFlag>) {
  const w = demoWorld();
  const deps: AppDeps = { ...w.deps, nano: { status: async () => ({ state: 'available' }), prepare: async () => {} }, cloudStatus: async () => ({ ok: true }) };
  const Top = vi.fn(({ installs }: { installs: Install[] }) => <p data-testid="top">{installs.length} here</p>);
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(
    <App deps={deps} host={{ schedules: sched.host, headerLink: <a href="sidepanel.html#/library">More</a>, MineTop: Top, scheduleNote: 'runs in the background.', ...(flags && { useCardFlags: () => flags }) }} />,
  ));
  return { el };
}

describe('App on another platform', () => {
  it('hands schedules to the host, runs Run now through it, and shows its header link, slot and schedule note', async () => {
    const watch = install('results-watch', { url: RESULTS_URL, every: 3 });
    const { kv } = sharedKV({ [KEYS.installs]: JSON.stringify([watch]) });
    setHybridKV(kv);
    const sched = fakeSchedules();
    const { el } = mount(sched);
    await settle();
    expect(sched.synced.at(-1)).toEqual([{ id: watch.id, everyMs: 180_000, paused: false }]);
    expect(el.querySelector('a[href="sidepanel.html#/library"]')).not.toBeNull();
    expect(el.textContent).not.toContain('Back to the site');
    expect(el.querySelector('[data-testid=top]')?.textContent).toBe('1 here');
    expect(el.textContent).toContain('runs in the background.');
    expect(el.textContent).not.toContain('runs while this tab is open');

    const run = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Run now')!;
    await act(async () => { run.click(); });
    await settle();
    expect(sched.ran).toEqual([watch.id]);
    expect(el.textContent).toContain('First look saved');
  });

  it('shows the host\'s notes on cards, and counts the ones that need the person on the tab', async () => {
    const a = { ...install('results-watch', { url: RESULTS_URL, every: 3 }), id: 'inst-a', paused: true };
    const b = { ...install('results-watch', { url: RESULTS_URL, every: 3 }), id: 'inst-b' };
    setHybridKV(sharedKV({ [KEYS.installs]: JSON.stringify([a, b]) }).kv);
    const { el } = mount(fakeSchedules(), {
      'inst-a': { text: 'Needs your OK', tone: 'warn', needsYou: true },
      'inst-b': { text: 'Waits for Gemini Nano', tone: 'neutral' },
      'inst-gone': { text: 'Needs your OK', tone: 'warn', needsYou: true },
    });
    await settle();
    expect([...el.querySelectorAll('[role=tab]')].map((t) => t.textContent)[1]).toBe('My automations (2) · 1 needs OK');
    const chips = [...el.querySelectorAll('.o-inst__chips')].map((c) => c.textContent);
    expect(chips[0]).toContain('PausedNeeds your OK');
    expect(chips[1]).toContain('Waits for Gemini Nano');
  });

  it('takes installs and runs another context wrote, and pausing reaches the host', async () => {
    const watch = install('results-watch', { url: RESULTS_URL, every: 2 });
    const store = sharedKV({ [KEYS.installs]: JSON.stringify([]) });
    setHybridKV(store.kv);
    const sched = fakeSchedules();
    const { el } = mount(sched);
    await settle();
    expect(sched.synced.at(-1)).toEqual([]);
    act(() => store.external(KEYS.installs, JSON.stringify([watch])));
    await settle();
    expect(el.querySelector('[data-testid=top]')?.textContent).toBe('1 here');
    expect(sched.synced.at(-1)).toEqual([{ id: watch.id, everyMs: 120_000, paused: false }]);
    const syncs = sched.synced.length;
    // The same JSON again (the extension's store also reports its own writes): nothing changes.
    act(() => store.external(KEYS.installs, store.data.get(KEYS.installs)!));
    await settle();
    expect(sched.synced).toHaveLength(syncs);
    act(() => store.external(KEYS.installs, JSON.stringify([{ ...watch, paused: true }])));
    await settle();
    expect(sched.synced.at(-1)).toEqual([{ id: watch.id, everyMs: 120_000, paused: true }]);
  });
});
