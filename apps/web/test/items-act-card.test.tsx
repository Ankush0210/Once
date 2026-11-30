// @vitest-environment happy-dom
// The installed card of an act item: what the extension will and will not do, and the hand-off button.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExternalRuntime } from '../src/extension';
import { actForm, actShop } from '../src/hybrid/items/act';
import type { Install } from '../src/hybrid/storage';

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ''; vi.unstubAllGlobals(); });

const inst = (catalogId: string, state: Install['state'] = {}): Install => ({
  id: `i-${catalogId}`, catalogId: catalogId as Install['catalogId'], title: catalogId, fields: {}, allowCloud: false, paused: false, createdAt: 0, state,
});

function render(m: typeof actShop, i: Install) {
  const Card = m.Card!;
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<Card inst={i} entries={[]} />));
  return el;
}

const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

describe('act item card', () => {
  it('names the only site, the dry run and the confirm rule', () => {
    const el = render(actShop, inst('act'));
    expect(el.textContent).toContain('http://localhost:5174/demo/shop*');
    expect(el.textContent).toMatch(/dry run first/);
    expect(el.textContent).toMatch(/always asks you before Place order/);
    const f = render(actForm, inst('act-form'));
    expect(f.textContent).toMatch(/never presses Submit/);
  });

  it('opens the side panel from the click and announces the result', async () => {
    const sent: unknown[] = [];
    const rt: ExternalRuntime = { sendMessage: (_id, msg, cb) => { sent.push(msg); queueMicrotask(() => cb({ ok: true })); } };
    vi.stubGlobal('chrome', { runtime: rt });
    const el = render(actShop, inst('act'));
    const button = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Open in the Once side panel'))!;
    await act(async () => { button.click(); });
    await settle();
    expect(sent).toEqual([{ t: 'OPEN_INSTALL', recipeId: 'shop-reorder' }]);
    expect(el.querySelector('[role="status"]')?.textContent).toBe('Once opened its install screen, in the side panel or a new tab. Finish there.');
  });

  it('shows the fix when the extension is missing', async () => {
    vi.stubGlobal('chrome', undefined);
    const el = render(actForm, inst('act-form'));
    const button = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Open in the Once side panel'))!;
    await act(async () => { button.click(); });
    await settle();
    expect(el.querySelector('[role="status"]')?.textContent).toMatch(/not installed or is turned off/);
  });
});
