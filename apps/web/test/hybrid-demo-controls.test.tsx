// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_DEMO_PAGE_STATE, mergeDemoPageState } from '../../demo-apps/server/pages';
import type { DemoPageState } from '../src/hybrid/app-deps';
import { DemoControls } from '../src/hybrid/components/DemoControls';

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ''; });

async function settle() {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

// The same validation the dev server runs on POST /demo-pages/__state.
function mount() {
  const state: DemoPageState = { ...DEFAULT_DEMO_PAGE_STATE };
  const demo = {
    get: async () => ({ ...state }),
    set: async (patch: Partial<DemoPageState> | { reset: true }) => {
      if ('reset' in patch) { Object.assign(state, DEFAULT_DEMO_PAGE_STATE); return { ...state }; }
      const m = mergeDemoPageState(state, patch);
      if (!m.ok) throw new Error(m.error);
      Object.assign(state, m.state);
      return { ...state };
    },
  };
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<DemoControls demo={demo} />));
  return state;
}

const button = (name: string) => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === name || x.getAttribute('aria-label') === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const click = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
const status = () => document.querySelector('[role=status]')?.textContent;

describe('Demo sheet: notice board', () => {
  it('adds two posts per click, shows the count and links the notice board', async () => {
    const state = mount();
    await click('Demo controls');
    expect(document.body.textContent).toContain('New posts added: 0');
    const link = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Open notice board');
    expect(link?.getAttribute('href')).toMatch(/\/demo-pages\/notices$/);

    await click('Add 2 posts');
    expect(state.newPosts).toBe(2);
    expect(status()).toBe('Added 2 posts to the notice board.');
    expect(document.body.textContent).toContain('New posts added: 2');

    await click('Add 2 posts');
    expect(state.newPosts).toBe(4);
  });

  it('shows the server error past the last post and leaves the board as it was', async () => {
    const state = mount();
    state.newPosts = 4;
    await click('Demo controls');
    await click('Add 2 posts');
    expect(state.newPosts).toBe(4);
    expect(status()).toMatch(/^Not changed: newPosts must be a whole number from 0 to \d+$/);
  });

  it('Reset demo pages clears the new posts', async () => {
    const state = mount();
    await click('Demo controls');
    await click('Add 2 posts');
    await click('Reset demo pages');
    expect(state.newPosts).toBe(0);
    expect(document.body.textContent).toContain('New posts added: 0');
  });
});
