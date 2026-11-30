// @vitest-environment happy-dom
// The registry contract end to end: two fake items registered through items/index.ts reach the catalog, the store,
// setup (phase text, consent with the exact text), the schedule, the installed card and the manual run.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/hybrid/App';
import type { AppDeps } from '../src/hybrid/app-deps';
import { CATALOG, catalogItem } from '../src/hybrid/catalog';
import { needsSetup, runManual, runWatch } from '../src/hybrid/runs';
import type { Install } from '../src/hybrid/storage';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';
import { fakeText, fakeWatch } from './items-fakes';

vi.mock('../src/hybrid/items', async () => {
  const { fakeText: t, fakeWatch: w } = await import('./items-fakes');
  const ITEMS = [w, t];
  return { ITEMS, itemFor: (id: string) => ITEMS.find((m) => m.item.id === id) };
});

const inst = (catalogId: string, extra: Partial<Install> = {}): Install => ({
  id: `i-${catalogId}`, catalogId: catalogId as Install['catalogId'], title: catalogId, fields: {}, allowCloud: false, paused: false, createdAt: 0, state: {}, ...extra,
});

describe('registered items in the catalog and runs', () => {
  it('come after the four built-ins and are found by id', () => {
    expect(CATALOG.map((c) => c.id)).toEqual(['price-drop', 'results-watch', 'bill-reminder', 'polite-reply', 'fake-watch', 'fake-text']);
    expect(catalogItem('fake-text')?.title).toBe('Fake text');
  });

  it('dispatch scheduled and manual runs to the item, and ask it whether setup is pending', async () => {
    const { deps } = demoWorld();
    await runWatch(deps, inst('fake-watch'));
    expect(fakeWatch.run).toHaveBeenCalledTimes(1);
    const r = await runManual(deps, inst('fake-text'), 'hi');
    expect(r.output).toEqual({ echo: 'HI' });
    expect(needsSetup(inst('fake-watch'))).toBe(true);
    expect(needsSetup(inst('fake-watch', { state: { data: { ready: true } } }))).toBe(false);
    // Built-ins unchanged: a price alert without a rule waits for setup; the others never do.
    expect(needsSetup(inst('price-drop'))).toBe(true);
    expect(needsSetup(inst('results-watch'))).toBe(false);
    expect(needsSetup(inst('fake-text'))).toBe(false);
  });
});

let root: Root | undefined;
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { act(() => root?.unmount()); root = undefined; vi.unstubAllGlobals(); });

async function settle(times = 4) {
  for (let i = 0; i < times; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const shown = (e: Element) => !e.closest('[hidden]');
function button(name: string) {
  const b = [...document.querySelectorAll('button')].filter(shown).find((x) => x.textContent?.trim() === name || x.getAttribute('aria-label') === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
}
const click = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
const text = () => [...document.querySelectorAll('.o-panel:not([hidden]), [role="dialog"], dialog')].map((e) => e.textContent).join(' ');

function mountApp() {
  const w = demoWorld();
  const deps: AppDeps = {
    ...w.deps,
    nano: { status: async () => ({ state: 'available' }), prepare: async () => {} },
    cloudStatus: async () => ({ ok: true }),
    demo: { get: async () => ({ ...w.state }), set: async () => ({ ...w.state }) },
  };
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<App deps={deps} />));
}

describe('registered items in the app', () => {
  it('a scheduled item: store row, setup with its phase text and consent, then an active card with its own line', async () => {
    mountApp();
    await settle();
    await click('Store');
    expect(text()).toContain('Fake watch blurb.');
    expect(text()).toContain('nothing (fake)');
    await click('Install Fake watch');
    await click('Install');
    expect(text()).toContain('Reading the fake page');
    expect(text()).toContain('EXACT FAKE TEXT');
    await click('Allow');
    expect(text()).toContain('Fake watch is set up.');
    await click('Done');
    expect(text()).toContain('Fake card line for Fake watch');
    expect(document.querySelector('.o-inst')?.textContent).toContain('Active');
    await click('Run now');
    expect(fakeWatch.run).toHaveBeenCalled();
    expect(text()).toContain('Fake watch ran');
  });

  it('a manual item: its input label and sample, then its result component with an announced action', async () => {
    mountApp();
    await settle();
    await click('Store');
    await click('Install Fake text');
    await click('Install');
    await click('Done');
    const box = document.querySelector<HTMLTextAreaElement>('.o-manual textarea')!;
    expect(document.querySelector(`label[for="${box.id}"]`)?.textContent).toBe('Fake input');
    expect(box.value).toBe('fake sample text');
    await click('Run on Nano');
    expect(fakeText.runText).toHaveBeenCalled();
    expect(text()).toContain('Echo: FAKE SAMPLE TEXT');
    await click('Fake action');
    expect(text()).toContain('Fake action done.');
  });
});
