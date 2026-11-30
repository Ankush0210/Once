// D7 Build tab. E2E-13 in unit form: record a new ticket on the Demo Portal (a fake browser tab with the real
// content script and recorder, through the real service-worker handlers) → event list → Build with the fake
// cloud AI after consent → the recipe opens in the editor with its creator binding. Plus "describe it".
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { preprocessRecording, recordingSkeleton } from '@once/builder';
import { DEMO_ORIGIN } from '@once/runtime/testing';
import { RecipeSchema, type Recipe, type Recording } from '@once/spec';
import { createContent } from '../src/content/dispatch';
import { runWindowHandlers } from '../src/drivers/run-window';
import type { StudioDraft } from '../src/sidepanel/state/studio-drafts';
import { initRecorder, recorderHandlers } from '../src/sw/recorder';
import { startRouter } from '../src/sw/router';
import { initTabs } from '../src/sw/tabs';
import { byText, click, dataRecipe, fakeServices, flush, putDraft, typeInto, type Mounted } from './studio-b-fixtures';
import { heading, renderStudio, settle, studioApp } from './studio-a-fixtures';
import { fakeBrowser, type FakeBrowser } from './runtime-world';

const TICKETS = `${DEMO_ORIGIN}/demo/portal/tickets`;

let view: Mounted | undefined;
let b: FakeBrowser;
let stop: (() => void) | undefined;

beforeEach(() => {
  b = fakeBrowser();
  stop = startRouter({ ...runWindowHandlers, ...recorderHandlers });
  initTabs();
  initRecorder();
  // Like content.js: recorded events go to the side panel as REC_EVENT from the tab.
  const inject = b.m.injectContent;
  b.m.injectContent = (tabId, files) => {
    inject(tabId, files);
    const p = b.pages.get(tabId);
    if (p) {
      p.content = createContent(p.doc, {
        emitRecorded: (event) => void b.m.sendFromTab(tabId, { to: 'panel', msg: { t: 'REC_EVENT', event } }),
        onRecorderStop: () => void b.m.sendFromTab(tabId, { to: 'panel', msg: { t: 'REC_STOPPED' } }),
      });
    }
  };
});
afterEach(() => { view?.unmount(); view = undefined; stop?.(); document.body.innerHTML = ''; });

const stored = async (id = 'd1'): Promise<StudioDraft> => ((await chrome.storage.local.get('drafts')) as { drafts: Record<string, StudioDraft> }).drafts[id]!;
const dialog = () => document.querySelector('[role="alertdialog"]');

/** What a person does on the portal's new-ticket form. */
async function fileTicket(tabId: number) {
  const doc = b.page(tabId).doc;
  const win = doc.defaultView as unknown as typeof globalThis;
  const title = doc.querySelector<HTMLInputElement>('#ticket-title')!;
  title.focus();
  for (const ch of 'Printer jammed') { title.value += ch; title.dispatchEvent(new win.InputEvent('input', { bubbles: true })); }
  const cat = doc.querySelector<HTMLSelectElement>('#ticket-category')!;
  cat.value = 'Hardware';
  cat.selectedIndex = 0;
  cat.dispatchEvent(new win.Event('change', { bubbles: true }));
  const desc = doc.querySelector<HTMLTextAreaElement>('#ticket-description')!;
  desc.value = 'The office printer on floor 2 is jammed.';
  desc.dispatchEvent(new win.InputEvent('input', { bubbles: true }));
  doc.querySelector<HTMLButtonElement>('#submit-ticket')!.click();
  await b.settle();
  await flush(10);
}

/** The model's answer for a recording: the code-built skeleton with names it wrote. */
function modelRecipe(recording: Recording): Recipe {
  const skeleton = recordingSkeleton(preprocessRecording(recording)).recipe;
  return RecipeSchema.parse({ ...skeleton, id: 'portal-ticket', title: 'File a portal ticket', description: 'Files a new ticket on the portal with your title and description.' });
}

describe('Build tab: record (E2E-13)', () => {
  it('records on the Demo Portal, previews the events, builds after consent, and opens the recipe in the editor', async () => {
    const studio = fakeServices();
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/build', studioApp({}, studio));
    const el = view.el;
    expect(heading(el)).toBe('Build');
    expect(el.textContent).toContain('Build calls today');

    await typeInto(el.querySelector('#rec-url'), TICKETS);
    await click(byText(el, 'Record in a new tab'));
    await b.settle();
    await flush(10);
    expect(el.querySelector('[data-testid="rec-status"]')!.textContent).toContain(`Recording on ${TICKETS}`);
    const tabId = [...b.m.tabsById.values()].find((t) => t.url.startsWith(TICKETS))!.id;
    // The in-page banner is up while recording.
    expect(b.page(tabId).content!.recorder.active).toBe(true);

    await fileTicket(tabId);
    const events = [...el.querySelectorAll('[aria-label="Recorded actions"] li')].map((li) => li.textContent);
    expect(events).toEqual(expect.arrayContaining([
      expect.stringContaining('typed "Printer jammed"'),
      expect.stringContaining('chose "Hardware"'),
      expect.stringContaining('clicked button "Submit"'),
    ]));

    await click(byText(el, 'Stop recording'));
    expect(el.querySelector('[data-testid="rec-status"]')!.textContent).toMatch(/^Recorded \d+ actions/);
    const recording = (await stored()).brief!.recording!;
    expect(recording.url).toBe(TICKETS);
    expect(recording.events.some((e) => e.value === 'Printer jammed')).toBe(true);

    studio.builderClient.setScript([{ json: { recipe: JSON.stringify(modelRecipe(recording)) } }]);
    await click(byText(el, 'Build from recording'));
    expect(dialog()!.textContent).toContain('turn your recording into a recipe');
    expect(dialog()!.textContent).toContain('Printer jammed');
    await click(byText(dialog()!, 'Send'));
    await flush(10);

    expect(heading(el)).toBe('Edit');
    const d = await stored();
    expect(d.recipe).toMatchObject({ id: 'portal-ticket', kind: 'act', title: 'File a portal ticket' });
    expect(Object.keys(d.recipe.targets ?? {}).length).toBeGreaterThan(0);
    const bindings = (await chrome.storage.local.get('creatorBindings:d1'))['creatorBindings:d1'] as Record<string, { locators?: object }>;
    expect(Object.values(bindings)[0]!.locators).toBeTruthy();
    expect(el.querySelectorAll('[data-step]').length).toBe(d.recipe.steps.length);
    expect(studio.builderClient.calls).toHaveLength(1);
  });

  it("Stop on the page's banner stops the recording in the panel too", async () => {
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/build', studioApp({}, fakeServices()));
    const el = view.el;
    await typeInto(el.querySelector('#rec-url'), TICKETS);
    await click(byText(el, 'Record in a new tab'));
    await b.settle();
    await flush(10);
    const tabId = [...b.m.tabsById.values()].find((t) => t.url.startsWith(TICKETS))!.id;
    await fileTicket(tabId);
    const root = b.page(tabId).doc.querySelector('once-overlay[data-name="recorder"]')!.shadowRoot!;
    const banner = [...root.querySelectorAll('button')].find((x) => x.textContent === 'Stop')!;
    banner.click();
    await b.settle();
    await flush(10);
    expect(b.page(tabId).content!.recorder.active).toBe(false);
    expect(el.querySelector('[data-testid="rec-status"]')!.textContent).toMatch(/^Recorded \d+ actions/);
    expect((await chrome.storage.session.get('recTabs')).recTabs ?? []).not.toContain(tabId);
  });

  it('declining consent sends nothing and keeps the draft', async () => {
    const studio = fakeServices();
    const recording: Recording = { url: TICKETS, events: [{ t: 1, kind: 'click', url: TICKETS, fingerprint: { role: 'button', name: 'Submit', text: 'Submit', tag: 'button', near: '', region: 'main' }, locator: { css: '#submit-ticket', role: 'button', name: 'Submit' } }] };
    await putDraft('d1', { recipe: dataRecipe(), brief: { recording } } as Partial<StudioDraft> & { recipe: Recipe });
    view = await renderStudio('/studio/d1/build', studioApp({}, studio));
    expect(view.el.querySelector('[data-testid="rec-status"]')!.textContent).toBe('Recorded 1 actions.');
    await click(byText(view.el, 'Build from recording'));
    await click(byText(dialog()!, "Don't send"));
    await flush(5);
    expect(studio.builderClient.calls).toHaveLength(0);
    expect(view.el.querySelector('[role="alert"]')!.textContent).toMatch(/declined|consent/i);
    expect((await stored()).recipe).toEqual(dataRecipe());
  });

  it('says why when there is no page to record', async () => {
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/build');
    await click(byText(view.el, 'Record in a new tab'));
    expect(view.el.querySelector('[role="alert"]')!.textContent).toContain('Enter the page to start on.');
  });
});

const plan = {
  title: 'Kettle price check', summary: 'Reads the kettle page and tells you the price.', kind: 'watch', trigger: 'manual',
  inputs: [{ key: 'url', label: 'Product page', kind: 'url' }], targets: [],
  steps: [{ kind: 'code.fetch_page', does: 'Fetch the page' }, { kind: 'ai.extract', does: 'Read the price' }],
  permissions: ['net.fetch', 'cloud.ai'], questions: [],
};

describe('Build tab: describe', () => {
  it('plans, drafts and opens the editor; the description is kept with the draft', async () => {
    const studio = fakeServices();
    studio.builderClient.setScript([{ json: plan, times: 1 }, { json: { recipe: JSON.stringify({ ...dataRecipe(), title: 'Kettle price check' }) } }]);
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/build', studioApp({}, studio));
    await typeInto(view.el.querySelector('#build-desc'), 'Tell me the price of the kettle on this page.');
    await click(byText(view.el, 'Build from description'));
    expect(dialog()!.textContent).toContain('plan your automation');
    expect(dialog()!.textContent).toContain('Tell me the price of the kettle');
    await click(byText(dialog()!, 'Send'));
    await flush(10);
    expect(dialog()!.textContent).toContain('write the recipe');
    await click(byText(dialog()!, 'Send'));
    await flush(10);
    expect(heading(view.el)).toBe('Edit');
    const d = await stored();
    expect(d.recipe.title).toBe('Kettle price check');
    expect(d.brief?.description).toBe('Tell me the price of the kettle on this page.');
    expect(studio.builderClient.calls).toHaveLength(2);
  });

  it('keeps a draft that still has problems after the repairs, and lists them', async () => {
    const studio = fakeServices();
    const broken = { ...dataRecipe(), title: 'Broken check', steps: [{ ...dataRecipe().steps[0]!, with: { url: 'http://tracker.example/' } }, dataRecipe().steps[1]!] };
    studio.builderClient.setScript([{ json: plan, times: 1 }, { json: { recipe: JSON.stringify(broken) } }]);
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/build', studioApp({}, studio));
    await typeInto(view.el.querySelector('#build-desc'), 'Check the kettle price.');
    await click(byText(view.el, 'Build from description'));
    await click(byText(dialog()!, 'Send'));
    await flush(10);
    while (dialog()) { await click(byText(dialog()!, 'Send')); await flush(10); }
    await settle(50);
    const alert = view.el.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('fix them in the editor');
    expect(alert.querySelector('[aria-label="Problems in the built recipe"]')!.textContent).toContain('steps.0.with.url');
    expect((await stored()).recipe.title).toBe('Broken check');
  });

  it('asks for a description first', async () => {
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/build');
    await click(byText(view.el, 'Build from description'));
    expect(view.el.querySelector('[role="alert"]')!.textContent).toContain('Describe what the recipe should do first.');
  });
});
