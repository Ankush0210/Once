// @vitest-environment happy-dom
// The New posts watcher inside the real App, as items/index.ts registers it: the store row,
// setup with the exact text in the consent step, the active card with its own line, and a run that finds nothing new.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/hybrid/App';
import type { AppDeps } from '../src/hybrid/app-deps';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

const URL_ = 'https://notices.example.org/jobs';
const PAGE = `<html><head><title>Open positions</title></head><body><main><h1>Open positions</h1><ul class="jobs">
${['Night shift nurse', 'Ward clerk', 'Hospital porter'].map((t, i) => `<li class="job"><a href="/jobs/${i}">${t}</a><p>Details ${i}</p></li>`).join('')}
</ul></main></body></html>`;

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

describe('New posts watcher in the app', () => {
  it('installs with a cloud pick shown first, then runs as an active watch with no model', async () => {
    const w = demoWorld();
    w.cloud.setScript([{ match: /which list/i, json: { list: 'l1' } }]);
    const deps: AppDeps = {
      ...w.deps,
      fetchPage: async (u) => { if (u !== URL_) throw new Error('404'); return PAGE; },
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
    expect(text()).toContain('Tells you when a jobs, results, notices or releases page gets new posts.');
    await click('Install New posts watcher');
    const label = [...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith('Page URL'))!;
    const input = document.getElementById(label.htmlFor) as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, URL_);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Install and set up');
    expect(text()).toContain('Waiting for your OK to send the list descriptions to Gemini in the cloud');
    expect(text()).toContain('"Night shift nurse" / "Ward clerk" / "Hospital porter"');
    await click('Allow');
    expect(text()).toContain('Found the posts list: 3 posts, starting with "Night shift nurse".');
    await click('Done');
    expect(document.querySelector('.o-inst')?.textContent).toContain('Active');
    expect(text()).toContain('Watches the list that starts with “Night shift nurse”');
    await click('Run now');
    expect(text()).toContain('No new posts');
    expect(w.device.calls).toHaveLength(0);

    // The schedule board describes this watch in its own terms, not a price alert's.
    const head = [...document.querySelectorAll('.o-board__t thead th')].map((t) => t.textContent);
    expect(head).toEqual(expect.arrayContaining(['Alert when', 'Last read']));
    expect(head).not.toContain('Alert below');
    const row = document.querySelector('.o-board__t tbody tr')!.textContent;
    expect(row).toContain('any new post');
    expect(row).toContain('3 on page · 0 new');

    // A new page address drops the list rule: the card says to run setup, and no check is scheduled.
    await click('Settings');
    const url = document.getElementById([...document.querySelectorAll<HTMLLabelElement>('.o-settings label')].find((l) => l.textContent?.startsWith('Page URL'))!.htmlFor) as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(url, 'https://notices.example.org/other');
      url.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Save settings');
    expect(text()).toContain('Saved. The page changed, so run setup again before the next check.');
    expect(text()).not.toContain('takes a new first look');
    expect(document.querySelector('.o-inst')?.textContent).toContain('Needs setup');
  });
});
