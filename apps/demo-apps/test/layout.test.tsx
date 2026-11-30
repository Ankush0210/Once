// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes, ROUTER_FUTURE } from '../src/App';
import { DemoProvider } from '../src/demo-context';
import { LAYOUT_KEY, STATE_KEY, readState } from '../src/state';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

let root: Root | undefined;
let el: HTMLElement;

async function mount(path: string) {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(
      <DemoProvider>
        <MemoryRouter initialEntries={[path]} future={ROUTER_FUTURE}>
          <AppRoutes />
        </MemoryRouter>
      </DemoProvider>,
    );
  });
}

const button = (name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) as HTMLButtonElement | undefined;

beforeEach(() => {
  // Node 22+ defines its own (unusable without a flag) global localStorage, which shadows happy-dom's.
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ layout: 'v1', resultsPosted: false, price: 24.99, inStock: true }))));
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  vi.unstubAllGlobals();
});

describe('layout switch', () => {
  it('defaults to v1 with test ids and v1 labels', async () => {
    await mount('/shop/product/kettle');
    expect(button('Add to cart')?.dataset.testid).toBe('add-to-cart');
    expect(el.querySelector('#search-input')).not.toBeNull();
  });

  it('control page switches to v2 and the shop follows', async () => {
    await mount('/control');
    const v2 = el.querySelector<HTMLInputElement>('input[name="layout"][value="v2"]')!;
    await act(async () => v2.click());
    expect(localStorage.getItem(LAYOUT_KEY)).toBe('v2');
    expect(fetch).toHaveBeenCalledWith('/demo-pages/__state', expect.objectContaining({ method: 'POST', body: '{"layout":"v2"}' }));
    act(() => root?.unmount());
    el.remove();

    await mount('/shop/product/kettle');
    expect(button('Add to basket')).toBeDefined();
    expect(button('Add to cart')).toBeUndefined();
    expect(el.querySelector('[data-testid]')).toBeNull();
    expect(button('Find products')).toBeDefined();
  });

  it('?layout=v2 on the control page applies the layout', async () => {
    await mount('/control?layout=v2');
    expect(localStorage.getItem(LAYOUT_KEY)).toBe('v2');
  });
});

describe('demo pages controls', () => {
  const posted = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'POST').map(([url, init]) => [url, init?.body]);

  it('adds a notice board post and drops the price in one click', async () => {
    await mount('/control');
    await act(async () => button('Add a post')!.click());
    await act(async () => button('Drop price to $18.99')!.click());
    expect(posted()).toEqual([['/demo-pages/__state', '{"newPosts":1}'], ['/demo-pages/__state', '{"price":18.99}']]);
  });

  it('?pages= drives another local server and ignores anything else', async () => {
    await mount('/control?pages=http://localhost:5173');
    expect(fetch).toHaveBeenCalledWith('http://localhost:5173/demo-pages/__state');
    await act(async () => button('Add a post')!.click());
    expect(posted()).toEqual([['http://localhost:5173/demo-pages/__state', '{"newPosts":1}']]);
    expect(el.querySelector('a[href="http://localhost:5173/demo-pages/notices"]')).not.toBeNull();
    act(() => root?.unmount());
    el.remove();
    vi.mocked(fetch).mockClear();

    await mount('/control?pages=https://elsewhere.example');
    expect(fetch).toHaveBeenCalledWith('/demo-pages/__state');
  });
});

describe('shop flow', () => {
  it('search, add to cart, checkout, place order', async () => {
    await mount('/shop');
    const input = el.querySelector<HTMLInputElement>('#search-input')!;
    input.value = 'kettle';
    await act(async () => el.querySelector<HTMLFormElement>('form[role="search"]')!.requestSubmit());
    const first = el.querySelector<HTMLAnchorElement>('[data-testid="result-link"]')!;
    expect(first.textContent).toBe('Blue enamel kettle');
    await act(async () => first.click());
    await act(async () => button('Add to cart')!.click());
    expect(el.textContent).toContain('Added to cart: Blue enamel kettle');
    expect(el.querySelector('#cart-link')?.textContent).toBe('Cart (1)');
    await act(async () => el.querySelector<HTMLAnchorElement>('#cart-link')!.click());
    await act(async () => el.querySelector<HTMLAnchorElement>('#checkout-link')!.click());
    await act(async () => button('Place order')!.click());
    expect(el.querySelector('h1')?.textContent).toBe('Order O-1001 placed');
    expect(readState().cart).toEqual([]);
    expect(JSON.parse(localStorage.getItem(STATE_KEY)!).orders).toHaveLength(1);
  });
});

describe('portal', () => {
  it('require sign-in redirects to the sign-in page, then back', async () => {
    localStorage.setItem(STATE_KEY, JSON.stringify({ requireSignIn: true, signedIn: false }));
    await mount('/portal/statements');
    expect(el.querySelector('input[type="password"]')).not.toBeNull();
    expect(el.textContent).toContain('Not signed in');
    el.querySelector<HTMLInputElement>('#signin-email')!.value = 'demo.user@example.com';
    el.querySelector<HTMLInputElement>('#signin-password')!.value = 'anything';
    await act(async () => button('Sign in')!.click());
    expect(el.querySelector('h1')?.textContent).toBe('Statements');
    expect(el.textContent).toContain('Signed in as Demo User');
  });

  it('submits a ticket', async () => {
    await mount('/portal/tickets');
    el.querySelector<HTMLInputElement>('#ticket-title')!.value = 'Printer jams';
    await act(async () => button('Submit')!.click());
    expect(el.textContent).toContain('Ticket T-2041 submitted.');
    expect(readState().tickets[0]).toMatchObject({ id: 'T-2041', title: 'Printer jams', category: 'Hardware', priority: 'Normal' });
  });
});
