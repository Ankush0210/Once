// @vitest-environment happy-dom
// Summarise this page registered in the real app (the registry is mocked to hold only it): store row, install with
// nothing to fill in, a manual run on the demo page, the result with the on-device line, and the card's history.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/hybrid/App';
import type { AppDeps } from '../src/hybrid/app-deps';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

vi.mock('../src/hybrid/items', async () => {
  const { article } = await import('../src/hybrid/items/article');
  const ITEMS = [article];
  return { ITEMS, itemFor: (id: string) => ITEMS.find((m) => m.item.id === id) };
});

const GOOD = {
  summary: 'Streets with new planting were on average 1.8 degrees cooler at street level. Each street needed around 14,000 dollars.',
  keyPoints: ['Planted streets were 1.8 degrees cooler', 'Trees shading the pavement helped most', 'Each street cost around 14,000 dollars'],
};

let root: Root | undefined;
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { act(() => root?.unmount()); root = undefined; vi.unstubAllGlobals(); });

async function settle(times = 4) {
  for (let i = 0; i < times; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const shown = (e: Element) => !e.closest('[hidden]');
async function click(name: string) {
  const b = [...document.querySelectorAll('button')].filter(shown).find((x) => x.textContent?.trim() === name || x.getAttribute('aria-label') === name);
  if (!b) throw new Error(`no button ${name}`);
  await act(async () => { b.click(); });
  await settle();
}
const text = () => [...document.querySelectorAll('.o-panel:not([hidden]), [role="dialog"], dialog')].map((e) => e.textContent).join(' ');

describe('article in the app', () => {
  it('installs, runs on the demo article on Nano and keeps the summary on the card', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: GOOD }]);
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
    await settle();
    await click('Store');
    expect(text()).toContain('a web page address');
    await click('Install Summarise this page');
    await click('Install');
    await click('Done');
    const box = document.querySelector<HTMLTextAreaElement>('.o-manual textarea')!;
    expect(document.querySelector(`label[for="${box.id}"]`)?.textContent).toBe('Page address (URL)');
    expect(box.value).toMatch(/\/demo-pages\/article$/);
    await click('Run on Nano');
    expect(text()).toContain('How small gardens cool city streets');
    expect(text()).toContain('On this device · nothing left your computer');
    expect(text()).toContain('1 saved summary');
    expect(w.cloud.calls).toHaveLength(0);
    await click('Copy summary');
    expect(text()).toMatch(/Copied\.|Could not copy/);
  });
});
