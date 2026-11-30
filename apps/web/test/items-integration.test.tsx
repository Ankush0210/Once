// @vitest-environment happy-dom
// The shared wiring the registered items need, in the real App with the real registry: a manual run's cloud
// fallback asks first with the exact text, an item's own run panel replaces the text box, act items get no text
// box, a 'text' field takes letters, and the site-permission copy names the price only for the price alert.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/hybrid/App';
import type { AppDeps } from '../src/hybrid/app-deps';
import { Field } from '../src/hybrid/components/bits';
import { catalogItem } from '../src/hybrid/catalog';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

const GOOD = {
  summary: 'Streets with new planting were on average 1.8 degrees cooler at street level. Each street needed around 14,000 dollars.',
  keyPoints: ['Planted streets were 1.8 degrees cooler', 'Trees shading the pavement helped most', 'Each street cost around 14,000 dollars'],
};
// Fails the code checks (a number that is not in the article), so Nano is asked twice, then the cloud is offered.
const BAD = { summary: 'Streets were 99 degrees cooler after planting, the city said in its report.', keyPoints: ['a', 'b', 'c'] };

let root: Root | undefined;
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ''; vi.unstubAllGlobals(); });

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
const dialog = () => document.querySelector('[role="dialog"]');

function mountApp(w: ReturnType<typeof demoWorld>, extra: Partial<AppDeps> = {}) {
  // No confirmCloud from the world: in the app the consent comes from the App's own dialog.
  const { confirmCloud: _c, ...base } = w.deps;
  const deps: AppDeps = {
    ...base,
    nano: { status: async () => ({ state: 'available' }), prepare: async () => {} },
    cloudStatus: async () => ({ ok: true }),
    demo: { get: async () => ({ ...w.state }), set: async () => ({ ...w.state }) },
    ...extra,
  };
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<App deps={deps} />));
}

async function install(title: string) {
  await click('Store');
  await click(`Install ${title}`);
  await click('Install');
  await click('Done');
}

/** Settings → tick "Allow cloud help" → Save (off by default for every install). */
async function allowCloudHelp() {
  await click('Settings');
  const box = [...document.querySelectorAll('label')].find((l) => l.textContent?.includes('Allow cloud help'))!;
  await act(async () => { (document.getElementById(box.htmlFor) as HTMLInputElement).click(); });
  await click('Save settings');
}

describe('manual-run cloud consent', () => {
  it('with cloud help off (the default), never asks and sends nothing', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: BAD }]);
    w.cloud.setScript([{ json: GOOD }]);
    mountApp(w);
    await settle();
    await install('Summarise this page');
    await click('Run on Nano');
    expect(w.device.calls).toHaveLength(2);
    expect(dialog()).toBeNull();
    expect(w.cloud.calls).toHaveLength(0);
    expect(document.body.textContent).toContain('turn on Allow cloud help in Settings');
  });

  it('shows exactly what is sent and sends it only on Allow', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: BAD }]);
    w.cloud.setScript([{ json: GOOD }]);
    mountApp(w);
    await settle();
    await install('Summarise this page');
    await allowCloudHelp();
    await click('Run on Nano');
    expect(w.device.calls).toHaveLength(2);
    expect(w.cloud.calls).toHaveLength(0);
    expect(dialog()?.textContent).toContain('Send this to Gemini in the cloud?');
    const shownText = dialog()!.querySelector('pre.once-preview')!.textContent;
    await click('Allow');
    expect(dialog()).toBeNull();
    expect(w.cloud.calls).toHaveLength(1);
    expect(w.cloud.calls[0]!.prompt.userText).toBe(shownText);
    expect(document.body.textContent).toContain('How small gardens cool city streets');
    expect(document.body.textContent).not.toContain('On this device · nothing left your computer');
  });

  it("sends nothing on Don't send", async () => {
    const w = demoWorld();
    w.device.setScript([{ json: BAD }]);
    w.cloud.setScript([{ json: GOOD }]);
    mountApp(w);
    await settle();
    await install('Summarise this page');
    await allowCloudHelp();
    await click('Run on Nano');
    await click("Don't send");
    expect(dialog()).toBeNull();
    expect(w.cloud.calls).toHaveLength(0);
    expect(document.body.textContent).toContain('you chose not to send it');
  });
});

describe('Nano not ready', () => {
  const notReady = { nano: { status: async () => ({ state: 'unavailable' as const }), prepare: async () => {} } };
  const runButton = () => [...document.querySelectorAll('button')].filter(shown).find((b) => b.textContent?.trim() === 'Run on Nano')!;

  it('an item with its own cloud fallback can still run once cloud help is on', async () => {
    const w = demoWorld();
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: GOOD }]);
    mountApp(w, notReady as Partial<AppDeps>);
    await settle();
    await install('Summarise this page');
    expect(runButton().disabled).toBe(true);
    expect(document.body.textContent).toContain('To let the cloud help instead, turn on Allow cloud help in Settings.');
    await allowCloudHelp();
    expect(runButton().disabled).toBe(false);
    await click('Run on Nano');
    expect(dialog()?.textContent).toContain('Send this to Gemini in the cloud?');
    await click('Allow');
    expect(w.cloud.calls).toHaveLength(1);
  });
});

describe('installed cards', () => {
  it('an item with its own run panel shows it instead of the shared text box', async () => {
    mountApp(demoWorld());
    await settle();
    await install('Receipt to expense');
    const card = document.querySelector('.o-panel:not([hidden]) .o-inst')!;
    expect([...card.querySelectorAll('[role="radiogroup"]')].map((g) => g.textContent).join(' ')).toContain('Photo');
    expect([...card.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Run on Nano');
    expect([...card.querySelectorAll('button')].map((b) => b.textContent)).toContain('Remove');
  });

  it('an act item has no text box, only its side-panel button, Settings and Remove', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal('chrome', { runtime: { sendMessage: (_id: string, msg: unknown, cb: (r: unknown) => void) => { sent.push(msg); queueMicrotask(() => cb({ ok: true })); } } });
    mountApp(demoWorld());
    await settle();
    await install('Reorder from Demo Shop');
    const card = document.querySelector('.o-panel:not([hidden]) .o-inst')!;
    expect(card.querySelector('textarea')).toBeNull();
    const names = [...card.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(names).toEqual(expect.arrayContaining(['Open in the Once side panel', 'Settings', 'Remove']));
    expect(names).not.toContain('Run on Nano');
    expect(sent).toEqual([{ t: 'OPEN_INSTALL', recipeId: 'shop-reorder' }]);
  });
});

describe('text fields', () => {
  it('render as a text input, not a number', () => {
    const field = catalogItem('posts')!.fields.find((f) => f.key === 'keywords')!;
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    act(() => root!.render(<Field field={field} value="" onChange={() => {}} />));
    const input = el.querySelector('input')!;
    expect(input.type).toBe('text');
    expect(input.inputMode).toBe('text');
    expect(input.hasAttribute('step')).toBe(false);
    expect(input.hasAttribute('min')).toBe(false);
  });
});

describe('site permission copy', () => {
  const sites = (host: string) => ({
    check: async (url: string) => ({ kind: 'needs' as const, url, host }),
    ask: async () => ({ ok: false as const, error: 'not now' }),
  });

  it('is neutral for an item that is not the price alert', async () => {
    mountApp(demoWorld(), { sites: sites('notices.example.org') as unknown as AppDeps['sites'] });
    await settle();
    await click('Store');
    await click('Install New posts watcher');
    const url = dialog()!.querySelector<HTMLInputElement>('input[type="url"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(url, 'https://notices.example.org/jobs');
      url.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Install and set up');
    expect(dialog()?.textContent).toContain('It only reads the page; it never clicks, types or buys anything there.');
  });
});
