// @vitest-environment happy-dom
// The act items registered in the app (as items/index.ts will register them): store rows, Install sends OPEN_INSTALL
// from the click, the dialog says what happens next, and the installed card can open the side panel again.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/hybrid/App';
import type { AppDeps } from '../src/hybrid/app-deps';
import type { ExternalRuntime } from '../src/extension';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

vi.mock('../src/hybrid/items', async () => {
  const { actShop, actForm } = await import('../src/hybrid/items/act');
  const ITEMS = [actShop, actForm];
  return { ITEMS, itemFor: (id: string) => ITEMS.find((m) => m.item.id === id) };
});

let root: Root | undefined;
let sent: unknown[] = [];
beforeEach(() => {
  sent = [];
  vi.stubGlobal('localStorage', memoryStorage());
  const rt: ExternalRuntime = { sendMessage: (_id, msg, cb) => { sent.push(msg); queueMicrotask(() => cb({ ok: true })); } };
  vi.stubGlobal('chrome', { runtime: rt });
});
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ''; vi.unstubAllGlobals(); });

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

describe('act items in the app', () => {
  it('Install hands off to the side panel, then the card can open it again', async () => {
    mountApp();
    await settle();
    await click('Store');
    expect(text()).toContain('Reorder from Demo Shop');
    expect(text()).toContain('Fill a form on Demo Portal');
    expect(text()).toContain('always asks you');
    await click('Install Reorder from Demo Shop');
    expect(text()).toMatch(/dry run/);
    await click('Install');
    expect(sent).toEqual([{ t: 'OPEN_INSTALL', recipeId: 'shop-reorder' }]);
    expect(text()).toContain('Once opened "Install Reorder my usual items", in its side panel or a new tab. Finish there.');
    expect(text()).toContain('It works only on http://localhost:5174/demo/shop*');
    await click('Done');
    expect(text()).toContain('Runs in the Once extension, only on http://localhost:5174/demo/shop*');
    await click('Open in the Once side panel');
    expect(sent).toHaveLength(2);
  });
});
