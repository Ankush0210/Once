// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildIcs } from '../src/hybrid/ics';
import { lineDiff, pageText } from '../src/hybrid/page-doc';
import { runResultsWatch, runTransform } from '../src/hybrid/runs';
import { countdown, createScheduler } from '../src/hybrid/scheduler';
import { appendLedger, LEDGER_MAX, loadInstalls, loadLedger, saveInstalls, saveLedger, summarizeLedger, type LedgerEntry } from '../src/hybrid/storage';
import { demoWorld, install, memoryStorage, PRODUCT_URL, RESULTS_URL } from '../src/hybrid/testing';
import { SAMPLE_BILLS } from '../src/hybrid/samples';

describe('results watcher', () => {
  const watcher = () => install('results-watch', { url: RESULTS_URL, every: 2 });

  it('first run saves a snapshot; unchanged runs use no model', async () => {
    const w = demoWorld();
    const first = await runResultsWatch(w.deps, watcher());
    expect(first.entry).toMatchObject({ level: 'L0', ok: true, calls: { L1: 0, L2: 0 } });
    expect(first.state.snapshot).toContain('have not been posted yet');
    const again = await runResultsWatch(w.deps, { ...watcher(), state: first.state });
    expect(again.entry).toMatchObject({ level: 'L0', result: 'No change', calls: { L1: 0, L2: 0 } });
    expect(w.device.calls).toHaveLength(0);
  });

  it('a change goes to Nano through the router; meaningful → alert', async () => {
    const w = demoWorld();
    const first = await runResultsWatch(w.deps, watcher());
    w.state.resultsPosted = true;
    w.device.setScript([{ json: { meaningful: true, reason: 'Autumn term results are now posted.' } }]);
    const r = await runResultsWatch(w.deps, { ...watcher(), state: first.state });
    expect(r.entry).toMatchObject({ level: 'L1', ok: true, step: 'decide', calls: { L1: 1, L2: 0 } });
    expect(r.entry.reason).toMatch(/page changed .* → Nano decided: meaningful → alert sent/);
    expect(w.notes).toEqual([expect.objectContaining({ title: 'Results posted' })]);
    expect(w.device.calls[0]!.text).toContain('Results for the autumn term are now posted');
    expect(w.cloud.calls).toHaveLength(0);
    expect(r.state.snapshot).toContain('now posted');
  });

  it('a change Nano calls not meaningful updates the snapshot without an alert', async () => {
    const w = demoWorld();
    const first = await runResultsWatch(w.deps, watcher());
    w.state.layout = 'v2';
    w.device.setScript([{ json: { meaningful: false, reason: 'Only the layout changed.' } }]);
    const r = await runResultsWatch(w.deps, { ...watcher(), state: first.state });
    expect(r.entry.result).toBe('Not meaningful: Only the layout changed.');
    expect(w.notes).toHaveLength(0);
  });

  it('Nano unavailable with cloud help off: fails, keeps the old snapshot, sends nothing', async () => {
    const w = demoWorld();
    const first = await runResultsWatch(w.deps, watcher());
    w.state.resultsPosted = true;
    w.device.setAvailable(false);
    const r = await runResultsWatch(w.deps, { ...watcher(), state: first.state });
    expect(r.entry.ok).toBe(false);
    // No model ran, so the ledger must not say "On device (Nano)".
    expect(r.entry).toMatchObject({ level: 'L0', calls: { L1: 0, L2: 0 } });
    expect(r.state.last?.level).toBe('L0');
    expect(r.entry.reason).toMatch(/device unavailable/);
    expect(r.entry.sent).toBeUndefined();
    expect(r.state.snapshot).toBe(first.state.snapshot);
    expect(w.cloud.calls).toHaveLength(0);
  });

  it('with cloud help on and Nano unavailable, the ledger records the full text sent to the cloud', async () => {
    const w = demoWorld();
    const first = await runResultsWatch(w.deps, watcher());
    w.state.resultsPosted = true;
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: { meaningful: true, reason: 'Results are now posted.' } }]);
    const r = await runResultsWatch(w.deps, { ...watcher(), allowCloud: true, state: first.state });
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L1: 0, L2: 1 } });
    expect(r.entry.sent).toBe(w.cloud.calls[0]!.prompt.userText);
  });

  it('page text keeps one block per line; lineDiff finds added and removed lines', () => {
    const doc = new DOMParser().parseFromString('<main><h1>T</h1><p>a <b>b</b></p><ul><li>x</li></ul><script>s()</script></main>', 'text/html');
    expect(pageText(doc)).toBe('T\na b\nx');
    expect(lineDiff('a\nb', 'b\nc')).toEqual({ added: ['c'], removed: ['a'] });
  });
});

describe('transforms on Nano', () => {
  it('bill: Nano extract with grounded checks, 0 cloud calls', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: { biller: 'Northfield Water Services', amount: 48.2, currency: 'USD', dueDate: '2026-12-05' } }]);
    const r = await runTransform(w.deps, install('bill-reminder', {}), SAMPLE_BILLS[0]!);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', step: 'extract', calls: { L1: 1, L2: 0 } });
    expect(r.output).toMatchObject({ amount: 48.2, dueDate: '2026-12-05' });
  });

  it('reply: uses the installed tone; an unchanged rewrite fails not_equal_input', async () => {
    const w = demoWorld();
    const msg = 'Send me the report now. You are late again.';
    w.device.setScript([{ json: { text: 'Hello! Could you send me the report when you can? It is a little late.' } }]);
    const ok = await runTransform(w.deps, install('polite-reply', { tone: 'formal' }), msg);
    expect(ok.entry.ok).toBe(true);
    expect(w.device.calls[0]!.text).toContain('Tone: formal');

    // The real failure: Nano hands the message back unchanged (not the whole "Tone: …" step input).
    const w2 = demoWorld();
    w2.device.setScript([{ json: { text: msg } }]);
    const bad = await runTransform(w2.deps, install('polite-reply', { tone: 'brief' }), msg);
    expect(bad.entry.ok).toBe(false);
    expect(bad.entry.reason).toMatch(/not_equal_input.*consent declined/);
    expect(bad.entry.calls).toEqual({ L1: 2, L2: 0 });
    expect(w2.cloud.calls).toHaveLength(0);
  });
});

describe('transforms with cloud help', () => {
  it('a long bill sent to the cloud is recorded in full, not as a 500-character preview', async () => {
    const w = demoWorld();
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: { biller: 'Northfield Water Services', amount: 48.2, currency: 'USD', dueDate: '2026-12-05' } }]);
    const bill = `${SAMPLE_BILLS[0]!}\n${'Usage notes for this period. '.repeat(60)}`;
    const r = await runTransform(w.deps, install('bill-reminder', {}, { allowCloud: true }), bill);
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L1: 0, L2: 1 } });
    expect(r.entry.sent!.length).toBeGreaterThan(1000);
    expect(r.entry.sent).toBe(w.cloud.calls[0]!.prompt.userText);
  });
});

describe('scheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs every interval, pauses, resumes and runs now', async () => {
    let n = 0;
    const s = createScheduler({ intervalMs: 120_000, task: async () => { n++; }, now: () => Date.now() });
    expect(s.nextAt()).toBe(Date.now() + 120_000);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(n).toBe(2);
    s.pause();
    expect(s.nextAt()).toBeNull();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(n).toBe(2);
    s.resume();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(n).toBe(3);
    await s.runNow();
    expect(n).toBe(4);
    expect(s.nextAt()).toBe(Date.now() + 120_000); // countdown restarts after a manual run
    s.stop();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(n).toBe(4);
  });

  it('never overlaps: ticks and Run now during a run are ignored', async () => {
    let active = 0;
    let max = 0;
    let n = 0;
    const s = createScheduler({
      intervalMs: 1000,
      task: async () => { active++; n++; max = Math.max(max, active); await new Promise((r) => setTimeout(r, 5000)); active--; },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.isRunning()).toBe(true);
    void s.runNow();
    void s.runNow();
    await vi.advanceTimersByTimeAsync(3000);
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(2000); // run ends; next one is 1 s later
    expect(s.isRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(n).toBe(2);
    expect(max).toBe(1);
    s.stop();
  });

  it('onChange sees the run as running while it runs', async () => {
    const seen: boolean[] = [];
    let release!: () => void;
    let s: ReturnType<typeof createScheduler> | undefined;
    s = createScheduler({ intervalMs: 1000, task: () => new Promise<void>((r) => { release = r; }), onChange: () => { if (s) seen.push(s.isRunning()); } });
    void s.runNow();
    expect(seen).toEqual([true]);
    await vi.advanceTimersByTimeAsync(0);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)).toBe(false);
    s.stop();
    s = undefined;
  });

  it('a failing task keeps the schedule going', async () => {
    let n = 0;
    const s = createScheduler({ intervalMs: 1000, task: async () => { n++; throw new Error('boom'); } });
    await vi.advanceTimersByTimeAsync(3000);
    expect(n).toBe(3);
    s.stop();
  });

  it('formats the countdown', () => {
    expect(countdown(125_000)).toBe('2:05');
    expect(countdown(400)).toBe('0:01');
    expect(countdown(-5)).toBe('0:00');
  });
});

describe('calendar file', () => {
  const unfold = (s: string) => s.replace(/\r\n /g, '');
  const prop = (ics: string, name: string) => unfold(ics).split('\r\n').find((l) => l.startsWith(name))?.slice(name.length);
  const unescape = (s = '') => s.replace(/\\n/g, '\n').replace(/\\([,;\\])/g, '$1');

  it('builds one all-day VEVENT that round-trips', () => {
    const title = 'Pay Northfield Water Services: 48.2 USD; note, with commas';
    const notes = `Line one\nLine two ${'x'.repeat(120)}`;
    const r = buildIcs({ title, date: '2026-12-05', notes, uid: 'abc@once', now: Date.UTC(2026, 10, 28, 9, 5, 7) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(r.text).toContain('BEGIN:VEVENT\r\n');
    expect(r.text.trimEnd().endsWith('END:VEVENT\r\nEND:VCALENDAR')).toBe(true);
    expect(prop(r.text, 'DTSTART;VALUE=DATE:')).toBe('20261205');
    expect(prop(r.text, 'DTEND;VALUE=DATE:')).toBe('20261206');
    expect(prop(r.text, 'DTSTAMP:')).toBe('20261128T090507Z');
    expect(unescape(prop(r.text, 'SUMMARY:'))).toBe(title);
    expect(unescape(prop(r.text, 'DESCRIPTION:'))).toBe(notes);
    expect(r.text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });

  it('rejects invalid dates', () => {
    expect(buildIcs({ title: 't', date: '2026-02-30', uid: 'u', now: 0 }).ok).toBe(false);
    expect(buildIcs({ title: 't', date: 'next Tuesday', uid: 'u', now: 0 }).ok).toBe(false);
  });
});

describe('ledger', () => {
  const e = (i: number, calls = { L1: 0, L2: 0 }): LedgerEntry => ({
    id: `e${i}`, at: i, installId: 'x', automation: 'A', step: 'check', level: 'L0', ms: 1, ok: true, result: '', reason: '', calls,
  });
  it('keeps the newest 300 and counts levels', () => {
    let all: LedgerEntry[] = [];
    for (let i = 0; i < LEDGER_MAX + 5; i++) all = appendLedger(all, e(i));
    expect(all).toHaveLength(LEDGER_MAX);
    expect(all[0]!.id).toBe('e5');
    expect(summarizeLedger([e(1), e(2, { L1: 1, L2: 0 }), e(3, { L1: 2, L2: 1 })])).toEqual({ runs: 3, noModel: 1, nanoCalls: 3, cloudCalls: 1, simulated: 0 });
    expect(summarizeLedger([e(1), { ...e(2, { L1: 1, L2: 0 }), simulated: true }]).simulated).toBe(1);
  });
});

describe('saved in the browser', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const e = (i: number): LedgerEntry => ({
    id: `e${i}`, at: i, installId: 'x', automation: 'A', step: 'check', level: 'L0', ms: 1, ok: true, result: '', reason: '', calls: { L1: 0, L2: 0 },
  });

  it('keeps the newest 300 ledger entries and drops malformed rows', () => {
    saveLedger(Array.from({ length: 310 }, (_, i) => e(i)));
    const back = loadLedger();
    expect(back).toHaveLength(LEDGER_MAX);
    expect(back[0]!.id).toBe('e10');
    expect(back.at(-1)!.id).toBe('e309');
    localStorage.setItem('once.ledger.v1', JSON.stringify([e(1), { id: 2 }, null, 'x', { ...e(3), calls: null }]));
    expect(loadLedger().map((x) => x.id)).toEqual(['e1']);
    localStorage.setItem('once.ledger.v1', '{not json');
    expect(loadLedger()).toEqual([]);
  });

  it('installs round-trip with their saved price rule', () => {
    const binding = { url: PRODUCT_URL, priceLocator: { css: 'p.price:nth-of-type(1)' }, sampleText: '$24.99', sampleNear: 'Blue', createdBy: 'L2' as const, at: 1 };
    const inst = install('price-drop', { url: PRODUCT_URL, target: 20, every: 2 }, { state: { binding } });
    saveInstalls([inst]);
    expect(loadInstalls()).toEqual([inst]);
    localStorage.setItem('once.installs.v1', JSON.stringify([inst, { id: 'bad' }, { ...inst, fields: null }]));
    expect(loadInstalls()).toEqual([inst]);
  });
});
