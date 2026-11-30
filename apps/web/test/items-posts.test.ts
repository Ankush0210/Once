// @vitest-environment happy-dom
// New posts watcher (items/posts): finding the posts list, the cloud or Nano pick, the code-built rule and its live
// test, and runs (baseline, new posts, keywords, Nano summaries checked by code, heal). Pages are invented and served
// from memory: no test contacts a real site.
import { DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import { validateRecipe } from '@once/spec';
import { describe, expect, it } from 'vitest';
import type { RunDeps } from '../src/hybrid/configure-price';
import { DEMO_VALIDATE } from '../src/hybrid/demo-origin';
import { posts } from '../src/hybrid/items/posts';
import { findLists, listPickPrompt, pickList, postKey, readList, readPost } from '../src/hybrid/items/posts/lists';
import { unsupportedFacts } from '../src/hybrid/items/posts/summary';
import { keywordsOf, readData, runPosts, SEEN_MAX, setupPosts } from '../src/hybrid/items/posts/watch';
import { parseDoc } from '../src/hybrid/page-doc';
import type { Install } from '../src/hybrid/storage';

const JOBS_URL = 'https://notices.example.org/jobs';
interface Job { id: number; title: string; text: string }
const JOBS: Job[] = [
  { id: 101, title: 'Night shift nurse', text: 'Ward 4, full time. Apply by 12 December.' },
  { id: 102, title: 'Ward clerk', text: 'Part time, mornings.' },
  { id: 103, title: 'Hospital porter', text: 'Weekends only.' },
];
const NEW_JOB: Job = { id: 104, title: 'Kitchen assistant', text: 'Day shifts in the staff canteen.' };

const shell = (body: string) => `<!doctype html><html><head><title>Open positions | Riverside Clinic</title></head><body>
<header><nav><ul class="menu"><li><a href="/">Home</a></li><li><a href="/jobs">Jobs</a></li><li><a href="/about">About us</a></li></ul></nav></header>
<main><h1>Open positions</h1>${body}</main>
<footer><ul class="links"><li><a href="/privacy">Privacy</a></li><li><a href="/terms">Terms</a></li><li><a href="/contact">Contact</a></li></ul></footer>
</body></html>`;
const jobsV1 = (jobs: Job[] = JOBS) => shell(`<ul class="jobs">
${jobs.map((j) => `<li class="job"><a href="/jobs/${j.id}#top">${j.title}</a><p>${j.text}</p></li>`).join('\n')}
</ul>`);
// The same posts moved into cards: the saved rule no longer matches.
const jobsV2 = (jobs: Job[] = JOBS) => shell(`<div class="openings">
${jobs.map((j) => `<article class="opening"><h2><a href="/jobs/${j.id}">${j.title}</a></h2><p>${j.text}</p></article>`).join('\n')}
</div>`);
// The fetched copy of a page whose own scripts fill in the posts.
const jobsEmpty = () => shell('<div id="app">Loading…</div>');

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const PICK = /which list/i;
const SUMMARY = /one short plain sentence/i;

function world(pages: Record<string, string> = { [JOBS_URL]: jobsV1() }) {
  const device = new FakeAIClient('L1', []);
  const cloud = new FakeAIClient('L2', []);
  const notes: { title: string; body: string; url?: string }[] = [];
  const consents: { preview: string; reason: string }[] = [];
  let allow = true;
  const rendered: Record<string, string> = {};
  const deps: RunDeps & { confirmCloud(req: { preview: string; reason: string }): Promise<boolean> } = {
    device, cloud, builderCloud: cloud, policy: DEFAULT_POLICY, now: () => 1_000,
    fetchPage: async (url) => {
      if (pages[url] === undefined) throw new Error('404');
      return pages[url]!;
    },
    readPage: async (url, opts) => {
      if (opts?.render && rendered[url] !== undefined) return { html: rendered[url]!, finalUrl: url, rendered: true };
      if (pages[url] === undefined) throw new Error('404');
      return { html: pages[url]!, finalUrl: url };
    },
    renders: (url) => rendered[url] !== undefined,
    loadDoc: parseDoc,
    notify: (n) => notes.push(n),
    confirmCloud: async (req) => { consents.push(req); return allow; },
  };
  return { deps, device, cloud, notes, consents, pages, rendered, setConsent: (v: boolean) => { allow = v; } };
}

const install = (fields: Record<string, string | number> = {}, state: Install['state'] = {}): Install => ({
  id: 'i-posts', catalogId: 'posts' as Install['catalogId'], title: 'New posts watcher',
  fields: { url: JOBS_URL, keywords: '', every: 5, ...fields }, allowCloud: false, paused: false, createdAt: 0, state,
});

/** A set-up install on v1 (cloud picked the jobs list, l2 in page order: menu, jobs, footer). */
async function setUp(w = world()) {
  w.cloud.setScript([{ match: PICK, json: { list: 'l2' } }]);
  const r = await setupPosts({ deps: w.deps, inst: install(), phase: () => {}, signal: new AbortController().signal });
  if (!r.ok) throw new Error(r.error);
  return { ...w, inst: install({}, r.state) };
}

describe('the store item', () => {
  it('is a scheduled watch under its folder key with a valid recipe, its options and today\'s defaults', () => {
    expect(posts.item.id).toBe('posts');
    expect(posts.item.scheduled).toBe(true);
    expect(posts.run).toBeTypeOf('function');
    const v = validateRecipe(posts.item.recipe, DEMO_VALIDATE);
    expect(v.ok ? [] : v.error).toEqual([]);
    expect(posts.item.fields.map((f) => [f.key, f.kind, f.required, f.default])).toEqual([
      ['url', 'url', true, undefined], ['keywords', 'text', false, undefined], ['skip', 'text', false, undefined],
      ['summaries', 'select', true, 'one line each'], ['fullMax', 'number', true, 2], ['length', 'select', true, 'short'],
      ['maxAlert', 'number', true, 5], ['every', 'number', true, 5],
    ]);
    expect(posts.item.fields.find((f) => f.key === 'summaries')!.options).toEqual(['off', 'one line each', 'full post']);
    // Every option is explained in one line.
    for (const f of posts.item.fields.slice(1, -1)) expect(f.hint).toMatch(/^[^\n]{10,200}$/);
    expect(posts.plan).toEqual({ setup: 'L2', every: 'L0', changed: 'L1' });
    expect(posts.needsSetup!(install())).toBe(true);
  });
});

describe('finding lists of posts', () => {
  it('finds repeated siblings with a link and text, three or more, with absolute links and no #fragment', () => {
    const lists = findLists(doc(jobsV1()), JOBS_URL);
    expect(lists.map((l) => [l.id, l.posts.length, l.posts[0]!.title])).toEqual([['l1', 3, 'Home'], ['l2', 3, 'Night shift nurse'], ['l3', 3, 'Privacy']]);
    expect(lists[1]!.posts[0]).toEqual({ title: 'Night shift nurse', link: 'https://notices.example.org/jobs/101', snippet: 'Ward 4, full time. Apply by 12 December.' });
  });

  it('ignores lists under three, items without a web link, and repeated tag lists inside each post', () => {
    const html = `<main>
      <ul><li><a href="/a">Only one</a></li><li><a href="/b">Only two</a></li></ul>
      <ul><li><a href="javascript:void(0)">Script</a></li><li><a href="mailto:x@example.org">Mail</a></li><li>No link</li></ul>
      <section>${[1, 2, 3].map((n) => `<article class="post"><h3><a href="/p/${n}">Release ${n}.0</a></h3>
        <ul class="tags"><li><a href="/t/a">alpha</a></li><li><a href="/t/b">beta</a></li><li><a href="/t/c">gamma</a></li></ul></article>`).join('')}</section>
    </main>`;
    const lists = findLists(doc(html), 'https://releases.example.org/');
    // The posts, plus one tag list (the first post's); the same tag list in posts 2 and 3 is not listed again.
    expect(lists.map((l) => l.posts.map((p) => p.title).join(','))).toEqual(['Release 1.0,Release 2.0,Release 3.0', 'alpha,beta,gamma']);
  });

  it('reads a post title from its heading when the link text is generic', () => {
    const el = doc(`<div class="n"><h3>Exam results: spring term</h3><p>Posted today.</p><a href="r.pdf">Download</a></div>`).querySelector('.n')!;
    expect(readPost(el, 'https://school.example.org/notices/')).toEqual({
      title: 'Exam results: spring term', link: 'https://school.example.org/notices/r.pdf', snippet: 'Posted today. Download',
    });
  });

  it('describes each list to the model by its first three item texts and count, and only that', () => {
    const d = doc(jobsV1([...JOBS, NEW_JOB]));
    const p = listPickPrompt(findLists(d, JOBS_URL), { url: JOBS_URL, title: d.title });
    expect(p.userText.split('\n')).toEqual([
      'Page: Open positions Riverside Clinic (notices.example.org)', // page text never adds a column
      'Lists (id|items|region|first items):',
      'l1|3|nav|"Home" / "Jobs" / "About us"',
      'l2|4|main|"Night shift nurse" / "Ward clerk" / "Hospital porter"',
      'l3|3|footer|"Privacy" / "Terms" / "Contact"',
    ]);
    expect(p.text).toContain(p.userText);
    expect(p.text).not.toContain('Apply by'); // snippets stay on the device
  });

  it('redacts contact details from a page read with the person session', () => {
    const d = doc(`<main><ul>${['a@example.org', 'Call +1 555 010 2030', 'Plain'].map((t, i) => `<li><a href="/${i}">${t} notice</a></li>`).join('')}</ul></main>`);
    const p = listPickPrompt(findLists(d, JOBS_URL), { url: JOBS_URL, title: 'x' }, { session: true });
    expect(p.userText).toContain('"[email] notice" / "Call [phone] notice" / "Plain notice"');
  });
});

describe('the pick, the rule code builds and its live test', () => {
  it('a picked list becomes a list locator plus item selector that reads the same posts', async () => {
    const d = doc(jobsV1());
    const lists = findLists(d, JOBS_URL);
    const r = await pickList(new FakeAIClient('L2', [{ json: { list: 'l2' } }]), d, lists, listPickPrompt(lists, { url: JOBS_URL, title: '' }), JOBS_URL);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rule).toEqual({ list: { css: expect.any(String) }, item: 'li.job' });
    const again = readList(doc(jobsV1([NEW_JOB, ...JOBS])), r.rule, JOBS_URL);
    expect(again.ok && again.posts.map((p) => p.title)).toEqual(['Kitchen assistant', 'Night shift nurse', 'Ward clerk', 'Hospital porter']);
  });

  it('an invented id, "none" or a reply that is not the pick shape fails without a rule', async () => {
    const d = doc(jobsV1());
    const lists = findLists(d, JOBS_URL);
    const prompt = listPickPrompt(lists, { url: JOBS_URL, title: '' });
    const pick = (json: unknown) => pickList(new FakeAIClient('L1', [{ json }]), d, lists, prompt, JOBS_URL);
    expect(await pick({ list: 'l9' })).toMatchObject({ ok: false, stage: 'test', reason: 'the model found no posts list on the page' });
    expect(await pick({ list: 'none' })).toMatchObject({ ok: false, stage: 'test' });
    expect(await pick({ choose: 'l2' })).toMatchObject({ ok: false, stage: 'model' });
  });

  it('the rule fails on the moved layout, so a run heals', async () => {
    const d = doc(jobsV1());
    const lists = findLists(d, JOBS_URL);
    const r = await pickList(new FakeAIClient('L2', [{ json: { list: 'l2' } }]), d, lists, listPickPrompt(lists, { url: JOBS_URL, title: '' }), JOBS_URL);
    if (!r.ok) throw new Error(r.reason);
    expect(readList(doc(jobsV2()), r.rule, JOBS_URL)).toEqual({ ok: false, reason: 'list rule found 0 lists' });
  });
});

describe('setup (cloud once, Nano when the cloud is off or declined)', () => {
  it('shows exactly what is sent, then saves the rule and the posts there now as seen', async () => {
    const w = world();
    w.cloud.setScript([{ match: PICK, json: { list: 'l2' } }]);
    const phases: string[] = [];
    const r = await setupPosts({ deps: w.deps, inst: install(), phase: (p) => phases.push(p), signal: new AbortController().signal });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(phases).toEqual(['fetch', 'read', 'consent', 'cloud', 'done']);
    expect(w.consents).toHaveLength(1);
    expect(w.cloud.calls[0]!.prompt.userText).toBe(w.consents[0]!.preview);
    expect(r.entry).toMatchObject({ step: 'setup', level: 'L2', ok: true, calls: { L1: 0, L2: 1 }, sent: w.consents[0]!.preview, result: 'Found the posts list: 3 posts' });
    expect(r.entry!.reason).toBe('3 candidate lists → cloud picked l2 → code built the rule → live test passed');
    const data = readData(r.state.data);
    expect(data.rule).toMatchObject({ item: 'li.job', createdBy: 'L2', sample: ['Night shift nurse', 'Ward clerk', 'Hospital porter'] });
    expect(data.seen).toHaveLength(3);
    expect(r.message).toContain('3 posts');
    expect(w.device.calls).toHaveLength(0);
  });

  it('declining the cloud sets it up with a Nano pick, and nothing is sent', async () => {
    const w = world();
    w.setConsent(false);
    w.device.setScript([{ match: PICK, json: { list: 'l2' } }]);
    const r = await setupPosts({ deps: w.deps, inst: install(), phase: () => {}, signal: new AbortController().signal });
    expect(r).toMatchObject({ ok: true, note: 'Nothing was sent. Gemini Nano set it up on this device instead.' });
    expect(r.entry).toMatchObject({ level: 'L1', calls: { L1: 1, L2: 0 } });
    expect(r.entry!.sent).toBeUndefined();
    expect(w.cloud.calls).toHaveLength(0);
  });

  it('a page whose scripts fill in the posts is read again in a tab, and the rule remembers to read it so', async () => {
    const w = world({ [JOBS_URL]: jobsEmpty() });
    w.rendered[JOBS_URL] = jobsV1();
    w.cloud.setScript([{ match: PICK, json: { list: 'l2' } }]);
    const phases: string[] = [];
    const r = await setupPosts({ deps: w.deps, inst: install(), phase: (p) => phases.push(p), signal: new AbortController().signal });
    expect(r.ok).toBe(true);
    expect(phases.slice(0, 3)).toEqual(['fetch', 'read', 'render']);
    if (r.ok) expect(readData(r.state.data).rule?.read).toBe('render');
    expect(r.entry!.reason).toContain('read in a background tab of your Chrome');
  });

  it('fails clearly when the page has no list at all, without any model call', async () => {
    const w = world({ [JOBS_URL]: '<html><body><p>Loading…</p></body></html>' });
    const r = await setupPosts({ deps: w.deps, inst: install(), phase: () => {}, signal: new AbortController().signal });
    expect(r).toMatchObject({ ok: false, error: 'Setup failed: no list of posts was found on this page.' });
    expect(w.cloud.calls.length + w.device.calls.length).toBe(0);
  });

  it('cloud declined and Nano unavailable: a clear error, nothing sent', async () => {
    const w = world();
    w.setConsent(false);
    w.device.setAvailable(false);
    const r = await setupPosts({ deps: w.deps, inst: install(), phase: () => {}, signal: new AbortController().signal });
    expect(r).toMatchObject({ ok: false, error: 'Setup failed: Gemini Nano is not available on this device.' });
    expect(w.cloud.calls).toHaveLength(0);
  });

  it('cancelling stops before anything is sent, and the entry says so', async () => {
    const w = world();
    const ac = new AbortController();
    w.deps.confirmCloud = async () => { ac.abort(); return true; };
    const r = await setupPosts({ deps: w.deps, inst: install(), phase: () => {}, signal: ac.signal });
    expect(r).toMatchObject({ ok: false, error: 'Setup cancelled.' });
    expect(r.entry!.reason).toContain('cancelled by you');
    expect(w.cloud.calls).toHaveLength(0);
  });
});

describe('runs', () => {
  it('not set up: fails and says what to do', async () => {
    const r = await runPosts(world().deps, install());
    expect(r.entry).toMatchObject({ ok: false, level: 'L0', result: 'Not set up yet. Open settings and run setup again.' });
  });

  it('an unchanged list costs no model and sends no alert', async () => {
    const w = await setUp();
    const r = await runPosts(w.deps, w.inst);
    expect(r.entry).toMatchObject({ ok: true, level: 'L0', step: 'check', result: 'No new posts', calls: { L1: 0, L2: 0 } });
    expect(r.entry.reason).toBe('list rule passed → 3 posts on the page → no new posts → no model needed');
    expect(w.notes).toHaveLength(0);
    expect(w.device.calls).toHaveLength(0);
  });

  it('the first run without saved posts is a baseline: no alert, and it says so', async () => {
    const w = await setUp();
    const { seen: _s, ...data } = w.inst.state.data!;
    const r = await runPosts(w.deps, { ...w.inst, state: { ...w.inst.state, data } });
    expect(r.entry.result).toBe('First look saved: 3 posts. Later checks tell you about new ones.');
    expect(w.notes).toHaveLength(0);
    expect(readData(r.state.data).seen).toHaveLength(3);
  });

  it('a new post: Nano writes a one-line summary, code checks it, one alert names it', async () => {
    const w = await setUp();
    w.pages[JOBS_URL] = jobsV1([NEW_JOB, ...JOBS]);
    w.device.setScript([{ match: SUMMARY, json: { summary: 'A day shift job in the staff canteen.' } }]);
    const r = await runPosts(w.deps, w.inst);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', step: 'summarize', calls: { L1: 1, L2: 0 }, result: '1 new post: "Kitchen assistant"' });
    expect(w.device.calls[0]!.prompt.userText).toContain('Kitchen assistant');
    expect(w.notes).toEqual([{
      title: '1 new post on notices.example.org',
      body: 'Kitchen assistant: A day shift job in the staff canteen.',
      url: 'https://notices.example.org/jobs/104',
    }]);
    const data = readData(r.state.data);
    expect(data.lastNew).toEqual([{ title: 'Kitchen assistant', link: 'https://notices.example.org/jobs/104', summary: 'A day shift job in the staff canteen.' }]);
    expect(data).toMatchObject({ onPage: 4, found: 1, lastNewAt: 1_000 });
    // Seen now: the same post is not new on the next run.
    const again = await runPosts(w.deps, { ...w.inst, state: r.state });
    expect(again.entry.result).toBe('No new posts');
  });

  it('a summary with a fact not in the post fails the check twice, so the alert shows the title only', async () => {
    const w = await setUp();
    w.pages[JOBS_URL] = jobsV1([NEW_JOB, ...JOBS]);
    w.device.setScript([{ match: SUMMARY, json: { summary: 'Pays 30 an hour at Lakeside.' } }]);
    const r = await runPosts(w.deps, w.inst);
    expect(w.device.calls).toHaveLength(2); // Nano, then its retry
    expect(w.notes[0]!.body).toBe('Kitchen assistant');
    expect(r.entry.reason).toContain('1 Nano summary did not pass the checks, so that post shows its title only');
    expect(readData(r.state.data).lastNew).toEqual([{ title: 'Kitchen assistant', link: 'https://notices.example.org/jobs/104' }]);
  });

  it('Nano unavailable: the alert still comes, with titles only, and no model ran', async () => {
    const w = await setUp();
    w.pages[JOBS_URL] = jobsV1([NEW_JOB, { id: 105, title: 'Pharmacy technician', text: 'Full time.' }, ...JOBS]);
    w.device.setAvailable(false);
    const r = await runPosts(w.deps, w.inst);
    expect(r.entry).toMatchObject({ level: 'L0', step: 'check', result: '2 new posts: "Kitchen assistant", "Pharmacy technician"' });
    expect(w.notes[0]).toEqual({ title: '2 new posts on notices.example.org', body: 'Kitchen assistant\nPharmacy technician', url: JOBS_URL });
    expect(r.entry.reason).toContain('Gemini Nano is not available, so the alert has titles only');
  });

  it('keywords (comma separated, any, case-insensitive) filter new posts in code before any model call', async () => {
    const w = await setUp();
    w.pages[JOBS_URL] = jobsV1([NEW_JOB, { id: 105, title: 'Pharmacy technician', text: 'Full time.' }, ...JOBS]);
    w.device.setAvailable(false);
    const miss = await runPosts(w.deps, { ...w.inst, fields: { ...w.inst.fields, keywords: 'nurse, Radiology' } });
    expect(miss.entry.result).toBe('2 new posts, none match your keywords');
    expect(w.notes).toHaveLength(0);
    const hit = await runPosts(w.deps, { ...w.inst, fields: { ...w.inst.fields, keywords: ' CANTEEN ,x-ray' } });
    expect(hit.entry.result).toBe('1 new post: "Kitchen assistant"');
    expect(keywordsOf(' a, ,B ,')).toEqual(['a', 'b']);
  });

  it('the layout moved: the rule fails, Nano finds the list again, the same posts raise no alert, the next run is L0', async () => {
    const w = await setUp();
    w.pages[JOBS_URL] = jobsV2();
    w.device.setScript([{ match: PICK, json: { list: 'l2' } }]);
    const r = await runPosts(w.deps, w.inst);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', step: 'heal', result: 'No new posts' });
    expect(r.entry.reason).toMatch(/^list rule failed \(list rule found 0 lists\) → Nano found the posts list again → healed/);
    expect(w.device.calls[0]!.prompt.userText).toContain('Before, the posts list began with: "Night shift nurse" / "Ward clerk" / "Hospital porter"');
    expect(readData(r.state.data).rule).toMatchObject({ item: 'article.opening', healedAt: 1_000 });
    const next = await runPosts(w.deps, { ...w.inst, state: r.state });
    expect(next.entry).toMatchObject({ level: 'L0', result: 'No new posts' });
    expect(w.notes).toHaveLength(0);
  });

  it('a heal onto a list with none of the seen posts saves a new first look instead of alerting', async () => {
    const w = await setUp();
    w.pages[JOBS_URL] = jobsV2([NEW_JOB, { id: 105, title: 'Pharmacy technician', text: 'x' }, { id: 106, title: 'Driver', text: 'y' }]);
    w.device.setScript([{ match: PICK, json: { list: 'l2' } }]);
    const r = await runPosts(w.deps, w.inst);
    expect(r.entry.result).toBe('Found the list again, but none of its posts were seen before: saved them as a new first look.');
    expect(w.notes).toHaveLength(0);
  });

  it('the rule finds nothing and Nano is unavailable: a clear failure that keeps the rule', async () => {
    const w = await setUp();
    w.pages[JOBS_URL] = jobsV2();
    w.device.setAvailable(false);
    const r = await runPosts(w.deps, w.inst);
    expect(r.entry).toMatchObject({ ok: false, result: 'Could not find the posts list on the page. It may have changed a lot.' });
    expect(readData(r.state.data).rule).toEqual(readData(w.inst.state.data).rule);
  });

  it('keeps every post still on the page as seen, newest first, and older ones only up to SEEN_MAX', async () => {
    const w = await setUp();
    const many = Array.from({ length: SEEN_MAX + 20 }, (_, i) => ({ id: 1000 + i, title: `Notice ${i}`, text: '' }));
    w.pages[JOBS_URL] = jobsV1(many);
    w.device.setAvailable(false);
    const r = await runPosts(w.deps, w.inst);
    const seen = readData(r.state.data).seen!;
    expect(seen).toHaveLength(SEEN_MAX + 20); // the three old jobs, no longer on the page, are dropped
    expect(seen[0]).toBe(postKey({ title: 'Notice 0', link: 'https://notices.example.org/jobs/1000' }));
    for (const old of readData(w.inst.state.data).seen!) expect(seen).not.toContain(old);
  });

  it('a page with more than SEEN_MAX posts does not report the same posts as new on every check', async () => {
    const many = Array.from({ length: SEEN_MAX + 20 }, (_, i) => ({ id: 1000 + i, title: `Notice ${i}`, text: '' }));
    const w = world({ [JOBS_URL]: jobsV1(many) });
    w.cloud.setScript([{ match: PICK, json: { list: 'l2' } }]);
    const s = await setupPosts({ deps: w.deps, inst: install(), phase: () => {}, signal: new AbortController().signal });
    if (!s.ok) throw new Error(s.error);
    w.device.setAvailable(false);
    let inst = install({}, s.state);
    for (let run = 0; run < 2; run++) {
      const r = await runPosts(w.deps, inst);
      expect(r.entry.result).toBe('No new posts');
      inst = install({}, r.state);
    }
    expect(w.notes).toHaveLength(0);
  });
});

describe('saved data at the storage boundary', () => {
  it('drops malformed parts: a bad rule means setup is needed, a non-web link is not kept', () => {
    expect(readData({ rule: { list: 'x' } }).rule).toBeUndefined();
    expect(posts.needsSetup!(install({}, { data: { rule: 5 } }))).toBe(true);
    const d = readData({ lastNew: [{ title: 'ok', link: 'https://a.example.org/1' }, { title: 'bad', link: 'javascript:alert(1)' }, 'x'], seen: ['a', 3] });
    expect(d.lastNew).toEqual([{ title: 'ok', link: 'https://a.example.org/1' }]);
    expect(d.seen).toEqual(['a']);
  });
});

describe('the fact check on summaries', () => {
  it('flags numbers and names not in the post, not ordinary words or the first word', () => {
    const src = 'Title: Night shift nurse\nText: Ward 4, full time. Apply by 12 December.';
    expect(unsupportedFacts('Nurses work nights on Ward 4; apply by 12 December.', src)).toEqual([]);
    expect(unsupportedFacts('Night work at Lakeside, 30 an hour, from Monday.', src)).toEqual(['Lakeside', '30', 'Monday']);
  });
});
