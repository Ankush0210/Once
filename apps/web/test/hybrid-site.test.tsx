// @vitest-environment happy-dom
// /hybrid.html: the marketing site by default, the app at #/app. The site's numbers come only from this browser's
// ledger and say so; anything else is labelled a sample or fixture.
import { act } from 'react';
import { createRoot, type Root as ReactRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDeps } from '../src/hybrid/app-deps';
import { ledgerSource, modelCalls, sampleRuns, timed } from '../src/hybrid/marketing/runs-source';
import { pageLabel } from '../src/hybrid/components/preview';
import { splitSent } from '../src/hybrid/components/SentCalls';
import { Root, routeOf } from '../src/hybrid/Root';
import { saveLedger, type LedgerEntry } from '../src/hybrid/storage';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

let root: ReactRoot | undefined;
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); location.hash = ''; });
afterEach(() => { act(() => root?.unmount()); root = undefined; vi.unstubAllGlobals(); document.body.innerHTML = ''; });

const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });

function mount() {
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
  act(() => root!.render(<Root deps={deps} />));
  return el;
}

const run = (over: Partial<LedgerEntry>): LedgerEntry => ({
  id: Math.random().toString(36), at: Date.now(), installId: 'inst-1', automation: 'Price drop alert', step: 'check', level: 'L0',
  ms: 40, ok: true, result: 'ok', reason: 'price rule passed', calls: { L1: 0, L2: 0 }, ...over,
});

describe('routes', () => {
  it('#/app is the app; anything else is the site', () => {
    expect(routeOf('#/app')).toBe('app');
    expect(routeOf('#/app/x')).toBe('app');
    expect(routeOf('')).toBe('site');
    expect(routeOf('#/')).toBe('site');
    expect(routeOf('#ledger')).toBe('site');
    expect(routeOf('#/apple')).toBe('site');
  });

  it('Launch the app opens the app, and Back to the site returns, moving focus to each main heading', async () => {
    const el = mount();
    expect(el.querySelector('h1')!.textContent).toContain('The cloud');
    const launch = [...el.querySelectorAll('a')].filter((a) => a.textContent?.startsWith('Launch the app'));
    expect(launch.length).toBeGreaterThan(0);
    for (const a of launch) expect(a.getAttribute('href')).toBe('#/app');

    await act(async () => { location.hash = '#/app'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    await settle();
    expect([...el.querySelectorAll('[role=tab]')].map((t) => t.textContent)).toEqual(['Store', 'My automations (0)', 'Activity', 'Create with cloud', 'Creator']);
    expect(document.activeElement?.id).toBe('o-app-title');
    const back = el.querySelector<HTMLAnchorElement>('a[aria-label="Back to the site"]')!;
    expect(back.getAttribute('href')).toBe('#/');

    await act(async () => { location.hash = '#/'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    await settle();
    expect(el.querySelector('[role=tab]')).toBeNull();
    expect(document.activeElement?.id).toBe('s-hero-h');
  });
});

describe('site numbers', () => {
  it('an empty ledger: one "no runs yet" line (no zero counters), and the log and rows are labelled samples', () => {
    const el = mount();
    expect(el.querySelector('.s-console__src')!.textContent).toBe('Sample runs · run your own →');
    expect(el.querySelector<HTMLAnchorElement>('.s-console__src a')!.getAttribute('href')).toBe('#/app');
    expect(el.querySelector('.s-noruns__line')!.textContent).toBe('On this device: no runs yet.');
    expect(el.querySelector<HTMLAnchorElement>('.s-noruns a')!.getAttribute('href')).toBe('#/app');
    expect(el.querySelectorAll('.s-tally__v')).toHaveLength(0);
    expect(el.textContent).toContain('Sample ledger rows · illustrative, not real runs');
    // The sample's cloud row says what left the device, and links to it.
    const sent = el.querySelector<HTMLAnchorElement>('.s-row__left--sent')!;
    expect(sent.textContent).toMatch(/^Sent to Gemini: 4 page lines, \d+ characters/);
    expect(sent.getAttribute('href')).toBe('#s-sent');
    expect(el.querySelector('#s-sent')!.textContent).not.toContain('localhost');
  });

  it('real runs in this browser: counted from the ledger and labelled on this device', () => {
    saveLedger([
      run({}), run({}),
      run({ level: 'L1', calls: { L1: 1, L2: 0 }, reason: 'Nano re-located the price' }),
      run({ level: 'L2', step: 'setup', calls: { L1: 0, L2: 1 }, sent: 'exact text sent', reason: 'cloud picked c1' }),
    ]);
    const el = mount();
    // Runs by level (they add up to the total); model calls on their own line.
    expect([...el.querySelectorAll('.s-tally__k')].map((v) => v.textContent)).toEqual(['Runs', 'No model', 'On device', 'Cloud']);
    expect([...el.querySelectorAll('.s-tally__v')].map((v) => v.textContent)).toEqual(['4', '2', '1', '1']);
    expect(el.querySelector('.s-tally__calls')!.textContent).toBe('Model calls: 1 on device · 1 to the cloud');
    expect(el.querySelector('.s-counter__tally')!.textContent).toBe('On this device: 2 of 4 runs used no model');
    expect(el.textContent).toContain('On this device, this browser: counted live from the Activity ledger');
    expect(el.querySelector('.s-console__src')!.textContent).toBe('On this device · your last 4 runs, replayed from the Activity log');
    expect(el.querySelector('.s-row__sent pre')!.textContent).toBe('exact text sent');
  });

  it('fixture rows are never presented as the viewer\'s own', () => {
    expect(ledgerSource([])).toBe('empty');
    expect(ledgerSource([run({})])).toBe('device');
    expect(ledgerSource([run({}), run({ installId: 'fx-price' })])).toBe('fixture');
    saveLedger([run({ installId: 'fx-price' }), run({ installId: 'fx-results' }), run({ installId: 'fx-price' })]);
    const el = mount();
    expect(el.textContent).toContain('Demo fixture data (dev only)');
    expect(el.querySelector('.s-console__src')!.textContent).toContain('Sample runs');
    expect(el.textContent).not.toContain('on this device, this browser');
    // Seeded rows never ran, so their times are not shown either.
    for (const ms of el.querySelectorAll('.s-row__ms')) expect(ms.textContent).toBe('—');
  });

  it('a real run in this browser shows its measured time', () => {
    saveLedger([run({ ms: 1234 })]);
    const el = mount();
    expect(el.querySelector('.s-row__ms')!.textContent).toBe('1,234 ms');
  });

  it('no invented times: every sample row, model or not, shows "—"', () => {
    const samples = sampleRuns(Date.now());
    expect(samples.some((r) => modelCalls(r) === 0) && samples.some((r) => modelCalls(r) > 0)).toBe(true);
    for (const r of samples) {
      expect(r.ms).toBe(0);
      expect(timed(r)).toBe(false);
    }
    const el = mount();
    const rows = [...el.querySelectorAll('.s-row, .s-log__line')];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.querySelector('.s-row__ms, .s-log__ms')!.textContent).toBe('—');
    expect(el.textContent).not.toMatch(/\d\s?ms\b/);
    expect(el.querySelector('.s-console__src')!.textContent).toContain('Sample runs');
    // Until there are real runs, the hero points at the ledger instead of quoting a ratio from samples.
    const tally = el.querySelector<HTMLAnchorElement>('.s-counter__tally a')!;
    expect(tally.textContent).toContain('Your real split');
    expect(tally.getAttribute('href')).toBe('#ledger');
  });

  it('a run with several cloud calls shows each call as its own block, or the shared text once', () => {
    expect(splitSent('a\n---\nb', 2)).toEqual(['a', 'b']);
    expect(splitSent('a\n---\nb', 1)).toEqual(['a\n---\nb']); // only split when the count matches the calls made
    saveLedger([run({ level: 'L2', step: 'build', calls: { L1: 0, L2: 2 }, sent: 'plan text\n---\ndraft text', reason: 'built' })]);
    let el = mount();
    expect(el.querySelector('.s-row__left--sent')!.textContent).toMatch(/^Sent to Gemini: 2 calls, 19 characters/);
    expect([...el.querySelectorAll('#s-sent .o-calls__head')].map((h) => h.textContent)).toEqual(['Call 1 · Plan · 9 characters', 'Call 2 · Draft · 10 characters']);
    expect([...el.querySelectorAll('#s-sent pre')].map((p) => p.textContent)).toEqual(['plan text', 'draft text']);
    expect(el.querySelector('.s-tally__calls')!.textContent).toBe('Model calls: 0 on device · 2 to the cloud (one build used 2)');
    act(() => root?.unmount());
    document.body.innerHTML = '';

    saveLedger([run({ level: 'L2', step: 'build', calls: { L1: 0, L2: 2 }, sent: 'same\n---\nsame', reason: 'built' })]);
    el = mount();
    expect([...el.querySelectorAll('#s-sent .o-calls__head')].map((h) => h.textContent)).toEqual(['Same text · sent in 2 calls (plan, draft) · 4 characters each']);
    expect([...el.querySelectorAll('#s-sent pre')].map((p) => p.textContent)).toEqual(['same']);
  });

  it('a page served from this computer is named in words in the list; the raw text is unchanged', () => {
    expect(pageLabel('Blue enamel kettle (localhost:5173)')).toBe('Blue enamel kettle · served from this computer');
    expect(pageLabel('Blue enamel kettle (shop.example)')).toBe('Blue enamel kettle (shop.example)');
  });

  it('the run log can be paused, and the counter says what each run used', async () => {
    const el = mount();
    const pause = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Pause motion')!;
    expect(pause.getAttribute('aria-pressed')).toBe('false');
    await act(async () => { pause.click(); });
    expect(pause.getAttribute('aria-pressed')).toBe('true');
    expect(pause.textContent).toBe('Play motion');
    expect(el.querySelector('.s-counter__label')!.textContent).toBe('Model callsin the latest run');
    expect(el.querySelectorAll('.s-log__line').length).toBeGreaterThan(0);
  });
});
