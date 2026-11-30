// @vitest-environment happy-dom
// The docs item's panels: a photo read by Nano or (after the person sees the photo and exact prompt) the cloud,
// values confirmed beside the photo before saving, the expense list on the card, and the text-run result.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageRef } from '@once/spec';
import { downloadText } from '../src/hybrid/ics';
import { docs } from '../src/hybrid/items/docs';
import { loadExpenses } from '../src/hybrid/items/docs/expenses';
import type { RunOutcome } from '../src/hybrid/runs';
import type { Install } from '../src/hybrid/storage';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

const PHOTO: ImageRef = { mime: 'image/jpeg', data: 'UEhPVE8=' };
vi.mock('../src/hybrid/items/docs/photo', async (orig) => ({
  ...await orig<typeof import('../src/hybrid/items/docs/photo')>(),
  preparePhoto: async () => ({ ok: true, image: PHOTO, url: `data:image/jpeg;base64,${PHOTO.data}`, note: 'JPEG 800×600, 1 KB', width: 800, height: 600 }),
}));
vi.mock('../src/hybrid/ics', async (orig) => ({ ...await orig<typeof import('../src/hybrid/ics')>(), downloadText: vi.fn() }));

const NOW = Date.UTC(2026, 10, 29, 12);
const Card = docs.Card!;
const GOOD = { merchant: 'Juniper Corner Cafe', date: '2026-11-14', total: 19.8, currency: 'USD', category: 'meals' };
const inst: Install = { id: 'i-docs', catalogId: 'docs' as Install['catalogId'], title: 'Receipt to expense', fields: {}, allowCloud: false, paused: false, createdAt: 0, state: {} };

let root: Root | undefined;
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { act(() => root?.unmount()); root = undefined; vi.unstubAllGlobals(); vi.mocked(downloadText).mockClear(); });

async function settle(times = 4) {
  for (let i = 0; i < times; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
function render(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(node));
}
const button = (name: string) => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const click = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
const byLabel = <T extends HTMLElement>(text: string): T => {
  const l = [...document.querySelectorAll('label')].find((x) => x.textContent?.startsWith(text));
  if (!l) throw new Error(`no label ${text}`);
  return (l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector('input')) as T;
};
async function choosePhoto() {
  const input = byLabel<HTMLInputElement>('Photo of the');
  Object.defineProperty(input, 'files', { value: [new File([new Uint8Array([0xff, 0xd8, 0xff])], 'r.jpg', { type: 'image/jpeg' })], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle();
}
async function type(el: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}

const cloudOn: Install = { ...inst, allowCloud: true };

function mountRun(i = inst) {
  const w = demoWorld();
  const deps = { ...w.deps, now: () => NOW, confirmCloud: undefined };
  const recorded: RunOutcome[] = [];
  render(<><Card inst={i} entries={[]} /><docs.Run inst={i} deps={deps} record={(o) => recorded.push(o)} /></>);
  return { ...w, recorded };
}

describe('photo of a receipt', () => {
  it('Nano unavailable: shows the photo and the exact prompt, sends only on Allow, then asks to confirm before saving', async () => {
    const w = mountRun(cloudOn);
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: GOOD }]);
    expect(document.body.textContent).toContain('No expenses saved yet');
    await choosePhoto();
    expect(document.querySelector('img[alt="Your receipt photo, as it will be read"]')).not.toBeNull();
    await click('Read on Nano');

    expect(document.body.textContent).toContain('Send this photo and prompt to Gemini in the cloud?');
    expect(document.querySelector<HTMLImageElement>('img[alt="The photo that will be sent"]')?.src).toBe(`data:image/jpeg;base64,${PHOTO.data}`);
    const shown = document.querySelector('[aria-label="Exact prompt that will be sent"]')!.textContent;
    expect(w.cloud.calls).toHaveLength(0);
    await click('Allow');
    expect(w.cloud.calls[0]!.text).toBe(shown);
    expect(w.cloud.calls[0]!.opts?.image).toEqual(PHOTO);

    expect(w.recorded[0]!.entry).toMatchObject({ ok: true, level: 'L2' });
    expect(JSON.stringify(w.recorded[0]!.entry)).not.toContain(PHOTO.data);
    expect(document.querySelector('img[alt="Your receipt photo, as it was read"]')).not.toBeNull();
    expect(byLabel<HTMLInputElement>('Shop or service').value).toBe('Juniper Corner Cafe');

    await click('Save expense');
    expect(document.body.textContent).toContain('Compare each value with your photo first');
    expect(loadExpenses()).toEqual([]);
    await act(async () => { byLabel<HTMLInputElement>('I compared').click(); });
    await click('Save expense');
    expect(loadExpenses()).toEqual([expect.objectContaining({ ...GOOD, from: 'photo' })]);
    expect(localStorage.getItem('once.docs.expenses.v1')).not.toContain(PHOTO.data);
    expect(document.body.textContent).toContain('1 expense saved on this device');
  });

  it('declining sends nothing and says so', async () => {
    const w = mountRun(cloudOn);
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: GOOD }]);
    await choosePhoto();
    await click('Read on Nano');
    await click("Don't send");
    expect(w.cloud.calls).toHaveLength(0);
    expect(document.body.textContent).toContain('Nothing was sent to the cloud.');
  });

  it('edits are checked by code: a future date is refused', async () => {
    const w = mountRun();
    w.device.setScript([{ json: GOOD }]);
    await choosePhoto();
    await click('Read on Nano');
    expect(w.recorded[0]!.entry.level).toBe('L1');
    await type(byLabel<HTMLInputElement>('Date'), '2027-03-01');
    await act(async () => { byLabel<HTMLInputElement>('I compared').click(); });
    await click('Save expense');
    expect(document.body.textContent).toContain('Date is in the future.');
    expect(loadExpenses()).toEqual([]);
  });
});

describe('cloud help off (the default)', () => {
  it('never shows the cloud ask and says how to turn it on', async () => {
    const w = mountRun();
    w.device.setAvailable(false);
    await choosePhoto();
    await click('Read on Nano');
    expect(document.body.textContent).not.toContain('Send this photo and prompt');
    expect(w.cloud.calls).toHaveLength(0);
    expect(document.body.textContent).toContain('turn on Allow cloud help in Settings');
  });
});

describe('a text with no currency mark', () => {
  it('asks the person to choose the currency before saving', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: GOOD }]);
    const r = await docs.runText!({ ...w.deps, now: () => NOW, confirmCloud: undefined }, inst, 'Juniper Corner Cafe\n14 Nov 2026\nTOTAL 19.80');
    expect(r.entry.ok).toBe(true);
    const said: string[] = [];
    const Result = docs.Result!;
    render(<Result inst={inst} entry={r.entry} output={r.output!} say={(m) => said.push(m)} />);
    const cur = byLabel<HTMLSelectElement>('Currency');
    expect(cur.value).toBe('');
    expect(document.body.textContent).toContain('shows no currency. Choose the right one.');
    await click('Save expense');
    expect(loadExpenses()).toEqual([]);
    await act(async () => { cur.value = 'EUR'; cur.dispatchEvent(new Event('change', { bubbles: true })); });
    await click('Save expense');
    expect(loadExpenses()).toEqual([expect.objectContaining({ ...GOOD, currency: 'EUR', from: 'text' })]);
  });
});

describe('photo of a bill', () => {
  it('downloads a calendar file after the person confirms the values', async () => {
    const w = mountRun();
    w.device.setScript([{ json: { biller: 'Lakeview Electric Co-op', amount: 112.75, currency: 'USD', dueDate: '2026-12-09' } }]);
    await act(async () => { byLabel<HTMLInputElement>('Bill → calendar').click(); });
    await choosePhoto();
    await click('Read on Nano');
    await act(async () => { byLabel<HTMLInputElement>('I compared').click(); });
    await click('Download calendar file (.ics)');
    const [name, text] = vi.mocked(downloadText).mock.calls[0]!;
    expect(name).toBe('pay-lakeview-electric-co-op.ics');
    expect(text).toContain('DTSTART;VALUE=DATE:20261209');
    expect(text).toContain('SUMMARY:Pay Lakeview Electric Co-op: 112.75 USD');
  });
});

describe('the card and the text-run result', () => {
  it('a text result saves without the photo box; the card downloads CSV and clears only after confirming', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: GOOD }]);
    const r = await docs.runText!({ ...w.deps, now: () => NOW, confirmCloud: undefined }, inst, docs.input!.sample!);
    const said: string[] = [];
    render(<><Card inst={inst} entries={[]} />{docs.Result && <docs.Result inst={inst} entry={r.entry} output={r.output!} say={(m) => said.push(m)} />}</>);
    expect(document.body.textContent).not.toContain('I compared');
    await click('Save expense');
    expect(said[0]).toMatch(/Saved to your expenses on this device/);
    await click('Download CSV');
    expect(vi.mocked(downloadText).mock.calls[0]![1]).toContain('2026-11-14,Juniper Corner Cafe,meals,19.80,USD');
    await click('Clear list');
    expect(loadExpenses()).toHaveLength(1);
    const dialogClear = [...document.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((b) => b.textContent === 'Clear list') as HTMLButtonElement;
    await act(async () => { dialogClear.click(); });
    expect(loadExpenses()).toEqual([]);
  });
});
