// @vitest-environment happy-dom
// New posts watcher options (Settings, also chosen at install): summaries off / one line each / full post, summary
// length, words to look for and to skip, posts per alert. Full post reads each new post's own page through the same
// whole-page summariser as Summarise this page, on Nano, and never the cloud in a scheduled run. Pages are invented.
import { DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import { describe, expect, it, vi } from 'vitest';
import type { RunDeps } from '../src/hybrid/configure-price';
import { FINAL, ONE, SIZES } from '../src/hybrid/items/article/checks';
import { GIST_STEP, wholeSteps } from '../src/hybrid/items/article/recipe';
import { posts } from '../src/hybrid/items/posts';
import { readSums, savedState, summarisePost, SUMS_MAX, type PostSum } from '../src/hybrid/items/posts/full';
import { OPTION_FIELDS, optionsOf, summariesText, wanted } from '../src/hybrid/items/posts/options';
import { MAX_SUMMARIES } from '../src/hybrid/items/posts/summary';
import { readData, runPosts, setupPosts } from '../src/hybrid/items/posts/watch';
import { parseDoc } from '../src/hybrid/page-doc';
import { withRunState } from '../src/hybrid/platform/run-core';
import type { SiteAccess } from '../src/hybrid/site-bridge';
import type { Install } from '../src/hybrid/storage';

const URL_ = 'https://notices.example.org/jobs';
const link = (id: number) => `https://notices.example.org/jobs/${id}`;
interface Job { id: number; title: string; text: string }
const JOBS: Job[] = [
  { id: 101, title: 'Night shift nurse', text: 'Ward 4, full time.' },
  { id: 102, title: 'Ward clerk', text: 'Part time, mornings.' },
  { id: 103, title: 'Hospital porter', text: 'Weekends only.' },
];
const KITCHEN: Job = { id: 104, title: 'Kitchen assistant', text: 'Day shifts in the staff canteen.' };
const PHARMACY: Job = { id: 105, title: 'Pharmacy technician', text: 'Full time, temporary contract.' };
const board = (jobs: Job[]) => `<html><head><title>Open positions</title></head><body><main><h1>Open positions</h1><ul class="jobs">
${jobs.map((j) => `<li class="job"><a href="/jobs/${j.id}">${j.title}</a><p>${j.text}</p></li>`).join('\n')}</ul></main></body></html>`;
const postPage = (j: Job) => `<html lang="en"><head><title>${j.title}</title></head><body><main><article><h1>${j.title}</h1>
<p>${j.text} The kitchen assistant helps the cooks prepare breakfast and lunch for staff and visitors, keeps the kitchen clean and serves at the counter.</p>
<p>Training is given on the first day, and the role suits someone who likes working in a busy team. Apply with a short letter to the clinic office.</p>
</article></main></body></html>`;

const LINE = /one short plain sentence/i;
const SHORT = /Summarize the page in at most two plain sentences, then give two to three short key points/;
const FULL = {
  summary: 'A day shift kitchen assistant job in the staff canteen. Training is given on the first day.',
  keyPoints: ['Day shifts in the staff canteen', 'Helps the cooks prepare breakfast and lunch', 'Training on the first day'],
};

function world() {
  const device = new FakeAIClient('L1', []);
  const cloud = new FakeAIClient('L2', []);
  const pages: Record<string, string> = { [URL_]: board(JOBS), [link(104)]: postPage(KITCHEN), [link(105)]: postPage(PHARMACY) };
  const notes: { title: string; body: string; url?: string }[] = [];
  const consents: string[] = [];
  const deps: RunDeps & { sites?: SiteAccess } = {
    device, cloud, builderCloud: cloud, policy: DEFAULT_POLICY, now: () => 1_000,
    fetchPage: async (u) => { if (pages[u] === undefined) throw new Error('404'); return pages[u]!; },
    loadDoc: parseDoc,
    notify: (n) => notes.push(n),
    confirmCloud: async ({ preview }) => { consents.push(preview); return true; },
  };
  return { deps, device, cloud, pages, notes, consents };
}

const install = (fields: Record<string, string | number> = {}, state: Install['state'] = {}, extra: Partial<Install> = {}): Install => ({
  id: 'i-posts', catalogId: 'posts' as Install['catalogId'], title: 'New posts watcher',
  fields: { url: URL_, keywords: '', every: 5, ...fields }, allowCloud: false, paused: false, createdAt: 0, state, ...extra,
});

async function setUp(fields: Record<string, string | number> = {}, extra: Partial<Install> = {}) {
  const w = world();
  w.cloud.setScript([{ match: /which list/i, json: { list: 'l1' } }]);
  const r = await setupPosts({ deps: w.deps, inst: install(), phase: () => {}, signal: new AbortController().signal });
  if (!r.ok) throw new Error(r.error);
  w.cloud.calls.length = 0;
  w.consents.length = 0;
  return { ...w, inst: install(fields, r.state, extra) };
}

describe('options from the install fields', () => {
  it('fields saved before the options existed read as today\'s behaviour', () => {
    expect(optionsOf({ url: URL_, keywords: 'Nurse', every: 5 })).toEqual({
      mode: 'one line each', size: 'short', fullMax: 2, maxAlert: 5, only: ['nurse'], skip: [],
    });
    expect(optionsOf({ summaries: 'everything', length: 'huge', fullMax: -1, maxAlert: 'x' })).toMatchObject({
      mode: 'one line each', size: 'short', fullMax: 2, maxAlert: 5,
    });
    expect(optionsOf({ summaries: 'full post', length: 'detailed', fullMax: 3, maxAlert: 1, skip: 'Temporary, ' })).toMatchObject({
      mode: 'full post', size: 'detailed', fullMax: 3, maxAlert: 1, skip: ['temporary'],
    });
  });

  it('a post is wanted with any of the words (or none given) and none of the skip words, capitals ignored', () => {
    const p = { title: 'Pharmacy technician', snippet: 'Full time, TEMPORARY contract.' };
    expect(wanted(p, { only: [], skip: [] })).toBe(true);
    expect(wanted(p, { only: ['pharmacy', 'x-ray'], skip: [] })).toBe(true);
    expect(wanted(p, { only: ['nurse'], skip: [] })).toBe(false);
    expect(wanted(p, { only: ['pharmacy'], skip: ['temporary'] })).toBe(false);
    expect(wanted(p, { only: [], skip: ['night'] })).toBe(true);
  });

  it('says that a check reads in full only pages Once may read already, and that Summarise on the card asks', () => {
    expect(summariesText(optionsOf({ summaries: 'full post', fullMax: 2 }))).toBe('Full post (2 per check, short), one line for a post Once may not read yet');
    const hint = (k: string) => OPTION_FIELDS.find((f) => f.key === k)!.hint!;
    expect(hint('summaries')).toContain('if Once may read it already; else one line, and Summarise on the card asks');
    expect(hint('maxAlert')).toContain(`Gemini Nano writes a line for the first ${MAX_SUMMARIES} posts in an alert`);
  });
});

describe('the whole-page summary steps at a chosen length', () => {
  it('the default counts word the steps exactly as before; short and detailed say their own counts', () => {
    expect(wholeSteps(ONE, FINAL).gist).toEqual(GIST_STEP);
    expect(GIST_STEP.instruction).toMatch(/^Summarize the page in at most three plain sentences, then give three to five short key points\./);
    const short = wholeSteps(SIZES.short, SIZES.short);
    expect(short.gist.instruction).toMatch(SHORT);
    expect(short.combine.instruction).toMatch(/in at most two plain sentences, then give two to three key points/);
    // The example never shows more points than the step allows.
    expect((short.gist.examples![0]!.output as { keyPoints: string[] }).keyPoints).toHaveLength(3);
    expect(wholeSteps(SIZES.detailed, SIZES.detailed).long.instruction).toMatch(/at most four plain sentences, then give three to six key points/);
  });
});

describe('scheduled runs respect every option', () => {
  it('summaries off: titles only, no model, and the reason says so', async () => {
    const w = await setUp({ summaries: 'off' });
    w.pages[URL_] = board([KITCHEN, ...JOBS]);
    const r = await runPosts(w.deps, w.inst);
    expect(w.device.calls).toHaveLength(0);
    expect(r.entry).toMatchObject({ ok: true, level: 'L0', calls: { L1: 0, L2: 0 } });
    expect(r.entry.reason).toContain('summaries are off, so titles only and no model');
    expect(w.notes[0]!.body).toBe('Kitchen assistant');
  });

  it('skip words leave a post out in code, before any model call', async () => {
    const w = await setUp({ skip: 'Temporary' });
    w.pages[URL_] = board([KITCHEN, PHARMACY, ...JOBS]);
    w.device.setScript([{ match: LINE, json: { summary: 'A day shift job in the staff canteen.' } }]);
    const r = await runPosts(w.deps, w.inst);
    expect(r.entry.result).toBe('1 new post: "Kitchen assistant"');
    expect(w.device.calls.map((c) => c.prompt.userText).join()).not.toContain('Pharmacy');
    const all = await runPosts(w.deps, { ...w.inst, fields: { ...w.inst.fields, skip: 'canteen, temporary' } });
    expect(all.entry.result).toBe('2 new posts, none match your keywords');
  });

  it('at most N posts per alert: the alert names N and says how many more; only those are summarised', async () => {
    const w = await setUp({ maxAlert: 1 });
    w.pages[URL_] = board([KITCHEN, PHARMACY, ...JOBS]);
    w.device.setScript([{ match: LINE, json: { summary: 'A day shift job in the staff canteen.' } }]);
    const r = await runPosts(w.deps, w.inst);
    expect(w.notes[0]!.body).toBe('Kitchen assistant: A day shift job in the staff canteen.\nand 1 more');
    expect(w.device.calls).toHaveLength(1);
    expect(readData(r.state.data).lastNew!.map((p) => p.title)).toEqual(['Kitchen assistant', 'Pharmacy technician']);
  });

  it('full post: reads the post\'s own page, summarises it on Nano at the chosen length, the rest get one line; no cloud even with cloud help on', async () => {
    const w = await setUp({ summaries: 'full post', fullMax: 1 }, { allowCloud: true });
    w.pages[URL_] = board([KITCHEN, PHARMACY, ...JOBS]);
    w.device.setScript([{ match: SHORT, json: FULL }, { match: LINE, json: { summary: 'A full time pharmacy job.' } }]);
    const r = await runPosts(w.deps, w.inst);
    const full = w.device.calls.filter((c) => SHORT.test(c.text));
    expect(full).toHaveLength(1);
    expect(full[0]!.prompt.userText).toContain('Training is given on the first day');
    expect(w.device.calls.filter((c) => LINE.test(c.text)).map((c) => c.prompt.userText).join()).not.toContain('Kitchen');
    expect(w.notes[0]!.body).toBe(`Kitchen assistant: ${FULL.summary}\nPharmacy technician: A full time pharmacy job.`);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', calls: { L1: 2, L2: 0 } });
    expect(r.entry.reason).toContain('"Kitchen assistant": full post summarised on Gemini Nano');
    expect(w.cloud.calls).toHaveLength(0);
    expect(w.consents).toEqual([]);
    const data = readData(r.state.data);
    expect(data.sums).toEqual([{ at: 1_000, link: link(104), title: 'Kitchen assistant', ...FULL, level: 'L1', onDevice: true, wroteBy: 'nano' }]);
    expect(data.posts!.map((p) => p.link)).toEqual([link(104), link(105), link(101), link(102), link(103)]);
  });

  it('more posts per alert than Nano writes lines for: the rest show titles, and the reason counts them', async () => {
    const many: Job[] = Array.from({ length: MAX_SUMMARIES + 2 }, (_, i) => ({ id: 300 + i, title: `Cook number ${i}`, text: 'Day shifts in the staff canteen.' }));
    const w = await setUp({ maxAlert: 10 });
    w.pages[URL_] = board([...many, ...JOBS]);
    w.device.setScript([{ match: LINE, json: { summary: 'A day shift job in the staff canteen.' } }]);
    const r = await runPosts(w.deps, w.inst);
    const body = w.notes[0]!.body.split('\n');
    expect(body).toHaveLength(MAX_SUMMARIES + 2);
    expect(body.filter((l) => l.endsWith(': A day shift job in the staff canteen.'))).toHaveLength(MAX_SUMMARIES);
    expect(r.entry.reason).toContain(`Nano summarized ${MAX_SUMMARIES} of ${MAX_SUMMARIES + 2}`);
    expect(r.entry.reason).toContain(`2 posts past the first ${MAX_SUMMARIES} show their titles only`);
  });

  it('a card summary made while a check was in flight survives the check being saved', async () => {
    const w = await setUp({ summaries: 'full post', fullMax: 1 });
    w.pages[URL_] = board([KITCHEN, ...JOBS]);
    w.device.setScript([{ match: SHORT, json: FULL }]);
    const started = w.inst;
    const r = await runPosts(w.deps, started);
    // Meanwhile the person summarised a post on the card, saved onto the install as it was then.
    const mine: PostSum = { at: 2_000, link: link(102), title: 'Ward clerk', summary: 'A part time clerk job.', keyPoints: ['Mornings'], level: 'L1', onDevice: true };
    const now = { ...started, state: savedState(started.state, mine) };
    const [saved] = withRunState([now], started, r);
    expect(readData(saved!.state.data).sums!.map((s) => s.link)).toEqual([link(102), link(104)]);
    expect(readData(saved!.state.data).lastNew!.map((p) => p.title)).toEqual(['Kitchen assistant']);
    // The newest summary of a post wins, whichever side made it.
    const older = { ...mine, link: link(104), at: 0, summary: 'old' };
    expect(readSums(posts.keep!({ data: { sums: [older] } }, r.state).data!.sums)[0]!.summary).toBe(FULL.summary);
  });

  it('full post on a site not allowed yet: one line instead and says why, never asking from a scheduled run', async () => {
    const w = await setUp({ summaries: 'full post' });
    const ask = vi.fn(async () => true);
    w.deps.sites = { check: async (u) => ({ kind: 'needs', url: u, host: new URL(u).host }), ask };
    w.pages[URL_] = board([KITCHEN, ...JOBS]);
    w.device.setScript([{ match: LINE, json: { summary: 'A day shift job in the staff canteen.' } }]);
    const r = await runPosts(w.deps, w.inst);
    expect(ask).not.toHaveBeenCalled();
    expect(r.entry.reason).toContain('"Kitchen assistant": Once may not read notices.example.org yet, so one line instead');
    expect(w.notes[0]!.body).toBe('Kitchen assistant: A day shift job in the staff canteen.');
  });

  it('full post whose summary fails the code checks twice keeps one line, and the reason says why', async () => {
    const w = await setUp({ summaries: 'full post' });
    w.pages[URL_] = board([KITCHEN, ...JOBS]);
    w.device.setScript([{ match: SHORT, json: { ...FULL, summary: 'Pays 40 dollars an hour.' } }, { match: LINE, json: { summary: 'A day shift job in the staff canteen.' } }]);
    const r = await runPosts(w.deps, w.inst);
    expect(w.device.calls.filter((c) => SHORT.test(c.text))).toHaveLength(2); // Nano, then its retry
    expect(r.entry.reason).toMatch(/"Kitchen assistant": no full summary \(summary: Nano's answer failed the code checks \(numbers.*40.*\)\), so one line instead/);
    expect(w.notes[0]!.body).toBe('Kitchen assistant: A day shift job in the staff canteen.');
    expect(readData(r.state.data).sums).toBeUndefined();
  });

  it('detailed length asks for up to four sentences and six points', async () => {
    const w = await setUp({ summaries: 'full post', length: 'detailed' });
    w.pages[URL_] = board([KITCHEN, ...JOBS]);
    w.device.setScript([{ match: /at most four plain sentences, then give three to six short key points/, json: FULL }]);
    const r = await runPosts(w.deps, w.inst);
    expect(readData(r.state.data).sums![0]!.summary).toBe(FULL.summary);
  });
});

describe('summarise one post (the card\'s button)', () => {
  it('a ledger entry of its own, on device; the summary is saved with the newest few, one per post', async () => {
    const w = world();
    w.device.setScript([{ match: SHORT, json: FULL }]);
    const inst = install();
    const r = await summarisePost(w.deps, inst, { title: 'Kitchen assistant', link: link(104) }, 'short');
    expect(r.entry).toMatchObject({ ok: true, step: 'summarise post', level: 'L1', calls: { L1: 1, L2: 0 }, automation: 'New posts watcher' });
    expect(r.entry.result).toMatch(/1 part/);
    expect(r.sum).toMatchObject({ link: link(104), ...FULL, onDevice: true });
    const old: PostSum[] = Array.from({ length: SUMS_MAX }, (_, i) => ({ ...r.sum!, link: link(200 + i), title: `Old ${i}` }));
    const state = savedState({ data: { sums: [old[0]!, { ...r.sum!, summary: 'stale' }, ...old.slice(1)] } }, r.sum!);
    const sums = readSums(state.data!.sums);
    expect(sums).toHaveLength(SUMS_MAX);
    expect(sums[0]!.summary).toBe(FULL.summary);
    expect(sums.filter((s) => s.link === link(104))).toHaveLength(1);
  });

  it('a page Nano cannot summarise goes to the cloud only with cloud help on and the OK on exactly what is sent', async () => {
    const w = world();
    w.device.setAvailable(false);
    w.cloud.setScript([{ match: SHORT, json: FULL }]);
    const off = await summarisePost(w.deps, install(), { title: 'Kitchen assistant', link: link(104) }, 'short');
    expect(off.sum).toBeUndefined();
    expect(off.entry.result).toMatch(/^Kitchen assistant: Not summarised, and nothing was sent: cloud help is off/);
    expect(w.consents).toEqual([]);
    const on = await summarisePost(w.deps, install({}, {}, { allowCloud: true }), { title: 'Kitchen assistant', link: link(104) }, 'short');
    expect(w.consents).toHaveLength(1);
    expect(w.consents[0]).toBe(w.cloud.calls[0]!.prompt.userText);
    expect(on.sum).toMatchObject({ onDevice: false, wroteBy: 'cloud', level: 'L2' });
  });

  it('saved summaries with a non-web link or a wrong shape are dropped', () => {
    const good = { at: 1, link: link(1), title: 'T', summary: 'S', keyPoints: ['k'], level: 'L1', onDevice: true };
    expect(readSums([good, { ...good, link: 'javascript:alert(1)' }, { ...good, keyPoints: [1] }, null, 'x'])).toEqual([good]);
    expect(readSums('nope')).toEqual([]);
  });
});
