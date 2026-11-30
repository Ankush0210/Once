// Summarise this page, what the person sees: the result under a run, the progress line with Cancel while a run is
// going, and the history on the card. The "On this device" line shows only when no cloud call was made.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Json } from '@once/spec';
import { article } from '../src/hybrid/items/article';
import { track } from '../src/hybrid/items/article/live';
import type { Install, LedgerEntry } from '../src/hybrid/storage';

const ON_DEVICE = 'On this device · nothing left your computer';
let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; });
function show(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(node));
  return el;
}

const inst = (data?: Install['state']['data']): Install => ({
  id: 'i-a', catalogId: 'article' as Install['catalogId'], title: 'Summarise this page', fields: {}, allowCloud: false,
  paused: false, createdAt: 0, state: data ? { data } : {},
});
const entry = { id: 'run-1', at: 1, installId: 'i-a', automation: 'Summarise this page', step: 'summarize', level: 'L1', ms: 5, ok: true, result: 'ok', reason: '', calls: { L1: 1, L2: 0 } } as LedgerEntry;
const output = (o: Record<string, Json>): Json => ({
  url: 'http://localhost:5173/demo-pages/article', title: 'How small gardens cool city streets', byline: 'By Mara Ilves', date: null, lang: 'en',
  summary: 'Planted streets were cooler.', keyPoints: ['Cooler streets', 'Trees helped', 'Council votes in January'],
  onDevice: true, parts: 1, chars: 2400, nanoMs: 11_000, share: 100, missing: 0, ...o,
});

describe('article: Result', () => {
  const Result = article.Result!;

  it('shows the title, summary, key points and the on-device line when nothing was sent', () => {
    const el = show(<Result inst={inst()} entry={entry} output={output({})} say={() => {}} />);
    expect(el.querySelector('h3, h4')?.textContent).toBe('How small gardens cool city streets');
    expect(el.textContent).toContain('By Mara Ilves');
    expect(el.textContent).toContain('Planted streets were cooler.');
    expect([...el.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['Cooler streets', 'Trees helped', 'Council votes in January']);
    expect(el.textContent).toContain(ON_DEVICE);
    expect(el.textContent).toContain('1 part · 2,400 characters · 11 s on Gemini Nano');
    expect(el.textContent).not.toMatch(/covers the first|could not be summarised/);
  });

  it('never claims on-device when the cloud wrote it, and says what a long page left out', () => {
    const el = show(<Result inst={inst()} entry={{ ...entry, level: 'L2' }} output={output({ onDevice: false, parts: 24, share: 41, missing: 2, nanoMs: 0 })} say={() => {}} />);
    expect(el.textContent).not.toContain(ON_DEVICE);
    expect(el.textContent).toContain('Gemini in the cloud');
    expect(el.textContent).toMatch(/covers the first 41% of the page/);
    expect(el.textContent).toContain('2 parts could not be summarised on this device');
    expect(el.textContent).not.toContain('on Gemini Nano');
  });

  it('credits Nano, not the cloud, when the cloud was sent the page but its answer failed', () => {
    const el = show(<Result inst={inst()} entry={{ ...entry, level: 'L2' }} output={output({ onDevice: false, wroteBy: 'nano', missing: 1, parts: 5 })} say={() => {}} />);
    expect(el.textContent).not.toContain(ON_DEVICE);
    expect(el.textContent).not.toContain('Gemini in the cloud wrote this');
    expect(el.textContent).toContain('Gemini Nano wrote this on this device');
    expect(el.textContent).toContain('the cloud was sent the page after your OK, but its answer failed');
    expect(el.textContent).toContain('11 s on Gemini Nano');
  });

  it('says so when code put the part summaries together because combining failed', () => {
    const el = show(<Result inst={inst()} entry={entry} output={output({ parts: 6, combined: false, wroteBy: 'nano' })} say={() => {}} />);
    expect(el.textContent).toContain('Gemini Nano could not combine the part summaries, so code put them together in page order.');
    expect(el.textContent).toContain(ON_DEVICE);
  });

  it('copies the summary on click and announces it', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const say = vi.fn();
    const el = show(<Result inst={inst()} entry={entry} output={output({})} say={say} />);
    const btn = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Copy'))!;
    await act(async () => { btn.click(); });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Planted streets were cooler.'));
    expect(say).toHaveBeenCalledWith('Copied.');
    vi.unstubAllGlobals();
  });
});

describe('article: Card', () => {
  const Card = article.Card!;
  const saved = (title: string, onDevice: boolean) => ({ at: 1, url: 'http://localhost:5173/demo-pages/article', title, summary: `${title} summary.`, keyPoints: ['a', 'b', 'c'], level: onDevice ? 'L1' : 'L2', onDevice, shortened: false });

  it('lists the saved summaries, newest first, each with where it ran', () => {
    const el = show(<Card inst={inst({ history: [saved('Newest', true), saved('Older', false)] })} entries={[]} />);
    expect(el.textContent).toContain('2 saved summaries');
    const items = [...el.querySelectorAll('li')];
    expect(items.map((li) => li.querySelector('a, strong')?.textContent)).toEqual(['Newest (opens in a new tab)', 'Older (opens in a new tab)']);
    expect(items[0]!.textContent).toContain(ON_DEVICE);
    expect(items[1]!.textContent).not.toContain(ON_DEVICE);
  });

  it('shows the run\'s progress with the time so far, and Cancel stops it', async () => {
    vi.useFakeTimers({ now: 0 });
    const t = track('i-a');
    const el = show(<Card inst={inst()} entries={[]} />);
    expect(el.textContent).toContain('Reading the page…');
    act(() => t.progress('Part 2 of 5 on Gemini Nano…'));
    act(() => { vi.advanceTimersByTime(12_000); });
    expect(el.querySelector('[role="status"]')?.textContent).toBe('Part 2 of 5 on Gemini Nano…');
    expect(el.textContent).toContain('12 s');
    const cancel = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!;
    act(() => cancel.click());
    expect(t.signal.aborted).toBe(true);
    expect(el.textContent).toContain('Stopping after this step…');
    act(() => t.end());
    expect(el.textContent).toBe('');
    vi.useRealTimers();
  });

  it('keeps one status region on the card, so the first step of a run is announced', () => {
    const el = show(<Card inst={inst()} entries={[]} />);
    const status = el.querySelector('[role="status"]');
    expect(status?.textContent).toBe('');
    let t!: ReturnType<typeof track>;
    act(() => { t = track('i-a'); });
    expect(el.querySelector('[role="status"]')).toBe(status);
    expect(status?.textContent).toBe('Reading the page…');
    act(() => t.end());
    expect(el.querySelector('[role="status"]')).toBe(status);
    expect(status?.textContent).toBe('');
  });

  it('shows nothing before the first summary', () => {
    const el = show(<Card inst={inst()} entries={[]} />);
    expect(el.textContent).toBe('');
  });
});
