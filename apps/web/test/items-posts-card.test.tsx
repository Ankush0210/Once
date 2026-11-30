// @vitest-environment happy-dom
// The New posts watcher's line on the installed card: what it watches, its options, counts, the last new posts and
// the posts on the page, each with a Summarise button that summarises the post's own page on Nano, shown under it.
import { DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunDeps } from '../src/hybrid/configure-price';
import { PostsCard } from '../src/hybrid/items/posts/Card';
import { readData } from '../src/hybrid/items/posts/watch';
import { parseDoc } from '../src/hybrid/page-doc';
import type { RunOutcome } from '../src/hybrid/runs';
import type { Install } from '../src/hybrid/storage';

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; });

function show(inst: Install) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<PostsCard inst={inst} entries={[]} />));
  return el;
}

const inst = (keywords: string, data: Install['state']['data']): Install => ({
  id: 'i-posts', catalogId: 'posts' as Install['catalogId'], title: 'New posts watcher',
  fields: { url: 'https://notices.example.org/jobs', keywords, every: 5 }, allowCloud: false, paused: false, createdAt: 0, state: { data },
});

const rule = { list: { css: 'ul.jobs' }, item: 'li.job', sample: ['Night shift nurse', 'Ward clerk', 'Hospital porter'], createdBy: 'L2', at: 1 };

describe('posts card', () => {
  it('shows the list it watches, the keywords, counts, and the last new posts as links that open in a new tab', () => {
    const el = show(inst('Nurse, canteen', {
      rule, seen: [], onPage: 4, found: 1, lastNewAt: 1_000,
      lastNew: [{ title: 'Kitchen assistant', link: 'https://notices.example.org/jobs/104', summary: 'A day shift job in the staff canteen.' }],
    }));
    const text = el.textContent!;
    expect(text).toContain('Watches the list that starts with “Night shift nurse”');
    expect(text).toContain('Keywords nurse, canteen');
    expect(text).toContain('On the page 4');
    expect(text).toContain('New since setup 1');
    const a = el.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://notices.example.org/jobs/104');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.textContent).toBe('Kitchen assistant (opens in a new tab)');
    expect(el.querySelector('ul')!.getAttribute('aria-labelledby')).toBe(el.querySelector('p.once-muted')!.id);
    expect(text).toContain('A day shift job in the staff canteen.');
  });

  it('with no keywords says any post, and lists nothing before the first new post; saved non-web links never render', () => {
    const el = show(inst('', { rule, lastNew: [{ title: 'Bad', link: 'javascript:alert(1)' }] }));
    expect(el.textContent).toContain('Keywords any post');
    expect(el.querySelector('a')).toBeNull();
  });
});

describe('posts card: options and Summarise', () => {
  const POST = 'https://notices.example.org/jobs/104';
  const PAGE = `<html lang="en"><head><title>Kitchen assistant</title></head><body><main><article><h1>Kitchen assistant</h1>
<p>Day shifts in the staff canteen. The kitchen assistant helps the cooks prepare breakfast and lunch for staff and visitors, keeps the kitchen clean and serves at the counter.</p>
<p>Training is given on the first day, and the role suits someone who likes working in a busy team.</p></article></main></body></html>`;
  const FULL = { summary: 'A day shift kitchen assistant job in the staff canteen. Training is given on the first day.', keyPoints: ['Day shifts', 'Training on the first day'] };

  it('shows the active options compactly, and no Summarise button where the card cannot run one', () => {
    const el = show({ ...inst('nurse', { rule, posts: [{ title: 'Ward clerk', link: 'https://notices.example.org/jobs/102' }] }), fields: { url: 'https://notices.example.org/jobs', keywords: 'nurse', skip: 'temporary', summaries: 'full post', fullMax: 3, length: 'detailed', maxAlert: 4, every: 5 } });
    const text = el.textContent!;
    expect(text).toContain('Skips temporary');
    expect(text).toContain('Summaries Full post (3 per check, detailed)');
    expect(text).toContain('Alert lists up to 4');
    expect(el.querySelector('details summary')!.textContent).toBe('Posts on the page · 1');
    expect(el.querySelector('button')).toBeNull();
  });

  it('Summarise reads that post on Nano and shows the summary, key points and "On this device" under it; the ledger gets its own entry', async () => {
    const device = new FakeAIClient('L1', [{ match: /at most two plain sentences/, json: FULL }]);
    const cloud = new FakeAIClient('L2', []);
    const deps: RunDeps = {
      device, cloud, builderCloud: cloud, policy: DEFAULT_POLICY,
      fetchPage: async (u) => { if (u !== POST) throw new Error('404'); return PAGE; },
      loadDoc: parseDoc, notify: () => {},
    };
    let current = inst('', {
      rule, lastNew: [{ title: 'Kitchen assistant', link: POST, summary: 'A day shift job.' }],
      posts: [{ title: 'Kitchen assistant', link: POST }, { title: 'Ward clerk', link: 'https://notices.example.org/jobs/102' }],
    });
    const recorded: RunOutcome[] = [];
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    const draw = () => act(() => root!.render(<PostsCard inst={current} entries={[]} deps={deps} record={(o) => { recorded.push(o); current = { ...current, state: o.state }; }} />));
    draw();
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Summarise: Kitchen assistant', 'Summarise: Kitchen assistant', 'Summarise: Ward clerk']);
    await act(async () => { buttons[0]!.click(); });
    for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.entry).toMatchObject({ ok: true, step: 'summarise post', level: 'L1', calls: { L1: 1, L2: 0 } });
    expect(readData(current.state.data).sums).toHaveLength(1);
    draw();
    const li = el.querySelector('ul li')!;
    expect(li.textContent).toContain(FULL.summary);
    expect(li.textContent).toContain('Training on the first day');
    expect(li.textContent).toContain('On this device · nothing left your computer');
    // The full summary replaces the one line, and the button offers it again.
    expect(li.textContent).not.toContain('A day shift job.');
    expect(li.querySelector('button')!.textContent).toBe('Summarise again');
    expect(cloud.calls).toHaveLength(0);
  });

  it('a screen reader hears when a summary is ready or fails; the busy button\'s name starts with what it shows', async () => {
    const device = new FakeAIClient('L1', [{ match: /at most two plain sentences/, json: FULL }]);
    const cloud = new FakeAIClient('L2', []);
    let release = () => {};
    const deps: RunDeps = {
      device, cloud, builderCloud: cloud, policy: DEFAULT_POLICY, loadDoc: parseDoc, notify: () => {},
      fetchPage: async (u) => {
        if (u !== POST) throw new Error('the server answered 404');
        await new Promise<void>((r) => { release = r; });
        return PAGE;
      },
    };
    let current = inst('', { rule, posts: [{ title: 'Kitchen assistant', link: POST }, { title: 'Ward clerk', link: 'https://notices.example.org/jobs/102' }] });
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    const draw = () => act(() => root!.render(<PostsCard inst={current} entries={[]} deps={deps} record={(o) => { current = { ...current, state: o.state }; }} />));
    draw();
    const status = () => [...el.querySelectorAll('[role="status"]')].map((n) => n.textContent).join('|');
    const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    await act(async () => { el.querySelectorAll<HTMLButtonElement>('li button')[0]!.click(); });
    const busy = el.querySelectorAll<HTMLButtonElement>('li button')[0]!;
    expect(busy.textContent).toBe('Summarising…');
    expect(busy.getAttribute('aria-label')).toBe('Summarising…: Kitchen assistant');
    release();
    await settle();
    draw();
    expect(status()).toContain('Summary ready under Kitchen assistant.');
    await act(async () => { el.querySelectorAll<HTMLButtonElement>('li button')[1]!.click(); });
    await settle();
    expect(status()).toContain('No summary: Ward clerk: Could not read the page');
  });
});
