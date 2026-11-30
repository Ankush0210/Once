// The "Allow Once to read <host>?" page that ASK_SITE opens. Invented host only.
import { describe, expect, it, vi } from 'vitest';
import { renderSiteAccess } from '../src/site-access/page';

const SITE = 'https://shop.example/*';
const PAGE = 'https://shop.example/item/42';

function mount(url: string, answer: Promise<boolean> | (() => never) = Promise.resolve(true), had = false) {
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const request = vi.fn(() => (typeof answer === 'function' ? answer() : answer));
  const contains = vi.fn(async () => had);
  const remember = vi.fn(async () => {});
  const close = vi.fn();
  renderSiteAccess(root, `?url=${encodeURIComponent(url)}`, { request, contains } as unknown as typeof chrome.permissions, false, close, remember);
  const button = (name: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === name)!;
  return { root, request, remember, close, button };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('site-access page', () => {
  it('names the site and the page, says how the page is read and where it goes, and focuses Allow', () => {
    const { root, button } = mount(PAGE);
    expect(root.querySelector('h1')!.textContent).toBe('Allow Once to read this page on shop.example?');
    expect(root.querySelector('code')!.textContent).toBe(PAGE);
    expect(root.textContent).toMatch(/only to read this product page/);
    expect(root.textContent).toMatch(/signed-in session/);
    expect(root.textContent).toMatch(/passed to the Once page.*cloud AI only if you agree/);
    expect(root.textContent).toMatch(/read and change/); // what Chrome's own prompt will say
    expect(root.textContent).not.toMatch(/Read only/);
    expect(root.textContent).toMatch(/chrome:\/\/extensions/);
    expect(document.activeElement).toBe(button('Allow'));
    expect(button('Allow').getAttribute('aria-describedby')).toBe('what');
    expect(root.querySelector('[role=status]')).not.toBeNull();
  });

  it('Allow asks Chrome for exactly that one site, remembers that one page, then says so and closes', async () => {
    vi.useFakeTimers();
    try {
      const { root, request, remember, close, button } = mount(PAGE);
      await vi.advanceTimersByTimeAsync(0);
      button('Allow').click();
      expect(request).toHaveBeenCalledWith({ origins: [SITE] });
      await vi.advanceTimersByTimeAsync(0);
      expect(remember).toHaveBeenCalledWith(SITE, PAGE, false);
      expect(root.querySelector('[role=status]')!.textContent).toMatch(/^Allowed\./);
      await vi.advanceTimersByTimeAsync(2000);
      expect(close).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a refusal changes nothing and lets the person try again', async () => {
    const { root, close, remember, button } = mount(PAGE, Promise.resolve(false));
    button('Allow').click();
    await flush();
    expect(root.querySelector('[role=status]')!.textContent).toMatch(/^Not allowed\./);
    expect(remember).not.toHaveBeenCalled();
    expect(button('Allow').disabled).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });

  it('Not now and Escape close the window without asking', () => {
    const { request, close, button } = mount(PAGE);
    button('Not now').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).toHaveBeenCalledTimes(2);
    expect(request).not.toHaveBeenCalled();
  });

  it('says when the site was already granted (by a recipe install), so the grant is not marked read-only', async () => {
    const { remember, button } = mount(PAGE, Promise.resolve(true), true);
    await flush();
    button('Allow').click();
    await flush();
    expect(remember).toHaveBeenCalledWith(SITE, PAGE, true);
  });

  it.each(['https://*/*', '<all_urls>', 'https://*.shop.example/*', 'http://shop.example/item', 'http://localhost:8080/', ''])('refuses to ask for %s', (url) => {
    const { root, request } = mount(url);
    expect(root.querySelector('h1')!.textContent).toBe('Once cannot ask for this page');
    expect([...root.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Close']);
    expect(request).not.toHaveBeenCalled();
  });
});
