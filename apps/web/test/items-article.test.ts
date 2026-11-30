// Summarise this page, one manual run end to end with fake Nano and cloud: read the page (site OK, tab fallback), the
// whole page part by part on Nano then combined, each answer checked by code and retried once, the cloud only with
// cloud help on and the person's OK on exactly what is sent; progress, Cancel, and the last 10 summaries kept.
import { describe, expect, it, vi } from 'vitest';
import { validateRecipe } from '@once/spec';
import { DEMO_VALIDATE } from '../src/hybrid/demo-origin';
import { DEFAULT_DEMO_PAGE_STATE, render } from '../../demo-apps/server/pages';
import { RENDER_REASON } from '../src/hybrid/configure-price';
import { article } from '../src/hybrid/items/article';
import { SIZES } from '../src/hybrid/items/article/checks';
import { runArticle } from '../src/hybrid/items/article/run';
import type { SiteAccess } from '../src/hybrid/site-bridge';
import type { Install } from '../src/hybrid/storage';
import { demoWorld } from '../src/hybrid/testing';

const URL_ = 'http://localhost:5173/demo-pages/article';
const inst = (extra: Partial<Install> = {}): Install => ({
  id: 'i-article', catalogId: 'article' as Install['catalogId'], title: 'Summarise this page', fields: {},
  allowCloud: false, paused: false, createdAt: 0, state: {}, ...extra,
});
/** Cloud help on in Settings: only then may a run offer the cloud. */
const cloudOn = inst({ allowCloud: true });
const GOOD = {
  summary: 'Streets with new planting were on average 1.8 degrees cooler at street level. Each street needed around 14,000 dollars. The city council will vote in January on forty more streets.',
  keyPoints: ['Planted streets were 1.8 degrees cooler', 'Trees shading the pavement helped most', 'Each street cost around 14,000 dollars'],
};
const BAD = { ...GOOD, summary: 'Planted streets were 2.5 degrees cooler. It cost a lot.' };
const run = (deps: Parameters<NonNullable<typeof article.runText>>[0], i = inst(), text = URL_) => article.runText!(deps, i, text);
const out = (r: { output?: unknown }) => r.output as Record<string, unknown>;

const ITALIAN = `<!doctype html><html lang="it"><head><title>Giardini</title></head><body><article><h1>Giardini in città</h1>
<p>I giardini della città sono più freschi dei parcheggi e gli abitanti lo dicono nelle indagini, con strade più tranquille e ombra.</p>
<p>Il consiglio della città voterà a gennaio per estendere il programma a quaranta strade, ma solo con un piano per l'acqua.</p>
</article></body></html>`;
// A long page in sections; every paragraph has the numbers the scripted answers use.
const longPage = (sections: number) => `<html lang="en"><body><main><h1>Long study</h1>${Array.from({ length: sections }, (_, s) => `<h2>Section ${s + 1}</h2>${Array.from({ length: 10 }, (_, i) => `<p>Paragraph ${s}.${i}: streets with new planting were on average 1.8 degrees cooler, and each street needed around 14,000 dollars for soil, plants and irrigation in the river district study area.</p>`).join('')}`).join('')}</main></body></html>`;
const PART = /one part of a longer page/;
const COMBINE = /summaries of consecutive parts/;
const PART_OK = { summary: 'Planted streets were 1.8 degrees cooler.', keyPoints: ['Cooler streets', 'About 14,000 dollars a street'] };
const PART_BAD = { summary: 'Planted streets were 99 degrees cooler.', keyPoints: ['Very hot'] };
const FINAL_OK = {
  summary: 'Streets with new planting were on average 1.8 degrees cooler. Each street needed around 14,000 dollars. The study covered the river district.',
  keyPoints: ['Planted streets were 1.8 degrees cooler', 'About 14,000 dollars a street', 'River district study', 'Soil, plants and irrigation'],
};
const longWorld = (sections = 18) => {
  const w = demoWorld();
  w.deps.fetchPage = async () => longPage(sections);
  return w;
};
const partCalls = (w: ReturnType<typeof demoWorld>) => w.device.calls.filter((c) => PART.test(c.text));
const combineCalls = (w: ReturnType<typeof demoWorld>) => w.device.calls.filter((c) => COMBINE.test(c.text));

const IT_OUT = {
  summary: 'I giardini rendono le strade più fresche. Il consiglio voterà a gennaio.',
  keyPoints: ['Strade più fresche', 'Voto a gennaio', 'Serve un piano per l\'acqua'],
};

describe('article: store item', () => {
  it('is called "Summarise this page", keeps the id saved installs use, and promises no fixed time', () => {
    expect(article.item.title).toBe('Summarise this page');
    expect(article.item.recipe.title).toBe('Summarise this page');
    const copy = JSON.stringify([article.item, article.specs, article.input]);
    expect(copy).not.toMatch(/\b30\b|seconds?/i);
    expect(copy).toMatch(/whole page/i);
    expect(copy).toMatch(/longer/i);
  });

  it('is a valid manual transform recipe with a run on pasted text and no schedule', () => {
    const r = validateRecipe(article.item.recipe, DEMO_VALIDATE);
    expect(r.ok ? [] : r.error).toEqual([]);
    expect(article.item).toMatchObject({ id: 'article', kind: 'transform', scheduled: false, fields: [] });
    expect(article.run).toBeUndefined();
    expect(article.input?.sample).toMatch(/\/demo-pages\/article$/);
  });
});

describe('article: runText', () => {
  it('summarizes a short page in one Nano call when the code checks pass: on device, nothing sent, saved to the history', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: GOOD }]);
    const r = await run(w.deps);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', step: 'summarize', calls: { L1: 1, L2: 0 } });
    expect(r.entry.sent).toBeUndefined();
    expect(out(r)).toMatchObject({ title: 'How small gardens cool city streets', onDevice: true, parts: 1, share: 100, missing: 0, url: URL_, ...GOOD });
    expect(r.entry.reason).toContain('on this device, nothing left your computer');
    expect(w.device.calls[0]!.prompt.userText).toContain('1.8 degrees cooler');
    expect(w.device.calls[0]!.prompt.userText).toContain('Title: How small gardens cool city streets');
    expect(w.cloud.calls).toHaveLength(0);
    expect(w.consents).toEqual([]);
    const history = r.state.data?.history as unknown[];
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ title: 'How small gardens cool city streets', onDevice: true, level: 'L1' });
    expect(r.state.last).toMatchObject({ ok: true, level: 'L1' });
  });

  it('retries Nano once with the failed checks, then offers the cloud and sends exactly the previewed text', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: BAD }]);
    w.cloud.setScript([{ json: GOOD }]);
    const r = await run(w.deps, cloudOn);
    expect(w.device.calls).toHaveLength(2);
    expect(w.device.calls[1]!.text).toContain('Your previous answer failed');
    expect(w.device.calls[1]!.text).toContain('2.5');
    expect(w.consents).toHaveLength(1);
    expect(w.cloud.calls[0]!.prompt.userText).toBe(w.consents[0]);
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L1: 2, L2: 1 }, sent: w.consents[0] });
    expect(out(r).onDevice).toBe(false);
    expect((r.state.data?.history as { onDevice: boolean }[])[0]!.onDevice).toBe(false);
  });

  it('sends nothing when the person says no to the cloud', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: BAD }]);
    w.setConsent(false);
    const r = await run(w.deps, cloudOn);
    expect(w.consents).toHaveLength(1);
    expect(w.cloud.calls).toHaveLength(0);
    expect(r.entry).toMatchObject({ ok: false, level: 'L1', calls: { L1: 2, L2: 0 } });
    expect(r.entry.sent).toBeUndefined();
    expect(r.entry.result).toMatch(/nothing was sent/i);
    expect(r.state.data).toBeUndefined();
  });

  it('never sends without a way to ask (a run with no consent prompt)', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: BAD }]);
    const { confirmCloud: _c, ...deps } = w.deps;
    const r = await run(deps, cloudOn);
    expect(w.cloud.calls).toHaveLength(0);
    expect(r.entry.ok).toBe(false);
    expect(r.entry.reason).toMatch(/nothing was sent/i);
  });

  it('keeps a language Nano does not read off the device and offers the cloud instead', async () => {
    const w = demoWorld();
    w.deps.fetchPage = async () => ITALIAN;
    w.cloud.setScript([{ json: IT_OUT }]);
    const confirm = vi.fn(w.deps.confirmCloud);
    const r = await run({ ...w.deps, confirmCloud: confirm }, cloudOn, 'https://news.example/giardini');
    expect(w.device.calls).toHaveLength(0);
    expect(confirm.mock.calls[0]![0].reason).toMatch(/Italian.*Gemini Nano/);
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L1: 0, L2: 1 } });
    expect(r.entry.reason).toContain('language is it');
    expect(out(r).lang).toBe('it');
  });

  it('offers the cloud when Nano is not available', async () => {
    const w = demoWorld();
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: GOOD }]);
    const r = await run(w.deps, cloudOn);
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L1: 0, L2: 1 } });
    expect(r.entry.reason).toContain('Gemini Nano is not available');
  });

  it('with cloud help off in Settings (the default), never asks and sends nothing', async () => {
    for (const setUp of [(w: ReturnType<typeof demoWorld>) => w.device.setScript([{ json: BAD }]), (w: ReturnType<typeof demoWorld>) => w.device.setAvailable(false)]) {
      const w = demoWorld();
      setUp(w);
      w.cloud.setScript([{ json: GOOD }]);
      const r = await run(w.deps, inst({ allowCloud: false }));
      expect(w.consents).toEqual([]);
      expect(w.cloud.calls).toHaveLength(0);
      expect(r.entry).toMatchObject({ ok: false, calls: { L2: 0 } });
      expect(r.entry.sent).toBeUndefined();
      expect(r.entry.result).toMatch(/cloud help is off.*Settings/);
    }
  });

  it('fails the run when the cloud answer also fails the checks', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: BAD }]);
    w.cloud.setScript([{ json: BAD }]);
    const r = await run(w.deps, cloudOn);
    expect(r.entry).toMatchObject({ ok: false, level: 'L2', calls: { L1: 2, L2: 1 } });
    expect(r.entry.sent).toBe(w.consents[0]);
  });

  it('asks for a page address and reads nothing for other text', async () => {
    const w = demoWorld();
    const fetchPage = vi.fn(w.deps.fetchPage);
    const r = await run({ ...w.deps, fetchPage }, inst(), 'just some pasted words');
    expect(fetchPage).not.toHaveBeenCalled();
    expect(r.entry).toMatchObject({ ok: false, level: 'L0' });
    expect(r.entry.result).toMatch(/web address/);
  });

  it('asks for the site OK in the Once window first, and reads nothing without it', async () => {
    const w = demoWorld();
    const fetchPage = vi.fn(async () => render('article', DEFAULT_DEMO_PAGE_STATE));
    w.device.setScript([{ json: GOOD }]);
    let allow = false;
    const sites: SiteAccess = {
      check: vi.fn(async (url: string) => ({ kind: 'needs' as const, url, host: 'news.example' })),
      ask: vi.fn(async () => allow),
    };
    const denied = await run({ ...w.deps, fetchPage, sites } as typeof w.deps, inst(), 'https://news.example/story');
    expect(sites.ask).toHaveBeenCalledWith('https://news.example/story', expect.any(AbortSignal));
    expect(fetchPage).not.toHaveBeenCalled();
    expect(denied.entry.ok).toBe(false);
    expect(denied.entry.result).toContain('news.example');
    allow = true;
    const ok = await run({ ...w.deps, fetchPage, sites } as typeof w.deps, inst(), 'https://news.example/story');
    expect(ok.entry.ok).toBe(true);
  });

  it('Cancel while waiting for the site OK stops the wait at once and reads nothing', async () => {
    const w = demoWorld();
    const fetchPage = vi.fn(async () => render('article', DEFAULT_DEMO_PAGE_STATE));
    const ac = new AbortController();
    const sites: SiteAccess = {
      check: async (url: string) => ({ kind: 'needs' as const, url, host: 'news.example' }),
      // The person never answers: only Cancel ends the wait.
      ask: vi.fn((_url: string, signal?: AbortSignal) => new Promise<boolean>((res) => signal?.addEventListener('abort', () => res(false)))),
    };
    const p = runArticle({ ...w.deps, fetchPage, sites } as typeof w.deps, inst(), 'https://news.example/story', { signal: ac.signal });
    await vi.waitFor(() => expect(sites.ask).toHaveBeenCalledWith('https://news.example/story', ac.signal));
    ac.abort();
    const r = await p;
    expect(r.entry.result).toMatch(/cancelled/i);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('reads the page again in a tab when the fetched page has no article text yet', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: GOOD }]);
    const readPage = vi.fn(async (url: string, o?: { render?: boolean }) => (o?.render
      ? { html: render('article', DEFAULT_DEMO_PAGE_STATE), finalUrl: url, rendered: true }
      : { html: '<html><body><div id="root"></div></body></html>', finalUrl: url }));
    const r = await run({ ...w.deps, readPage, renders: () => true }, inst(), 'https://news.example/app-story');
    expect(readPage).toHaveBeenCalledTimes(2);
    expect(r.entry.ok).toBe(true);
    expect(r.entry.reason).toContain(RENDER_REASON);
  });

  it('says so when the page has no article text at all', async () => {
    const w = demoWorld();
    w.deps.fetchPage = async () => '<html><body><nav><a href="/">Home</a></nav></body></html>';
    const r = await run(w.deps);
    expect(r.entry).toMatchObject({ ok: false, level: 'L0' });
    expect(w.device.calls).toHaveLength(0);
  });

  it('keeps only the 10 newest summaries and drops malformed saved ones', async () => {
    const w = demoWorld();
    w.device.setScript([{ json: GOOD }]);
    const old = Array.from({ length: 10 }, (_, i) => ({ at: i, url: URL_, title: `Old ${i}`, summary: 's', keyPoints: ['a', 'b', 'c'], level: 'L1', onDevice: true, shortened: false }));
    const r = await run(w.deps, inst({ state: { data: { history: [{ ...old[0]!, url: 'javascript:alert(1)', title: 'Bad link' }, ...old, { title: 42 }, 'junk'] } } }));
    const h = r.state.data?.history as { title: string }[];
    expect(h).toHaveLength(10);
    expect(h[0]!.title).toBe('How small gardens cool city streets');
    expect(h.map((x) => x.title)).not.toContain('Old 9');
    expect(h.map((x) => x.title)).not.toContain('Bad link');
  });
});

describe('article: the whole of a long page', () => {
  it('summarizes every part on Nano in turn, then combines the part summaries, with progress and Nano time', async () => {
    const w = longWorld();
    w.device.setScript([{ match: PART, json: PART_OK }, { match: COMBINE, json: FINAL_OK }]);
    let t = 0;
    const progress: string[] = [];
    const r = await runArticle({ ...w.deps, now: () => (t += 1000) }, inst(), URL_, { onProgress: (p) => progress.push(p) });
    const n = partCalls(w).length;
    expect(n).toBeGreaterThanOrEqual(3);
    expect(combineCalls(w)).toHaveLength(1);
    expect(progress).toEqual(['Reading the page…', ...Array.from({ length: n }, (_, i) => `Part ${i + 1} of ${n} on Gemini Nano…`), 'Combining…']);
    // Each part prompt holds about 3,000 tokens of the page at most, and together they hold all of it.
    const texts = partCalls(w).map((c) => c.prompt.userText);
    for (const u of texts) expect(u.length).toBeLessThan(10_500 + 300);
    expect(texts[1]).toContain(`Part 2 of ${n}`);
    for (const s of ['Section 1\n', `Section 18\n`, 'Paragraph 17.9']) expect(texts.join('\n')).toContain(s);
    // The combine call reads the part summaries, not the page.
    expect(combineCalls(w)[0]!.prompt.userText).toContain('Planted streets were 1.8 degrees cooler.');
    expect(combineCalls(w)[0]!.prompt.userText).not.toContain('Paragraph 3.4');
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', calls: { L1: n + 1, L2: 0 } });
    expect(r.entry.sent).toBeUndefined();
    expect(out(r)).toMatchObject({ ...FINAL_OK, onDevice: true, parts: n, share: 100, missing: 0 });
    expect(out(r).chars).toBeGreaterThan(30_000);
    expect(out(r).nanoMs).toBe((n + 1) * 1000);
    expect(r.entry.result).toMatch(new RegExp(`summarised \\(${n} parts, [\\d,]+ characters, \\d+ s on Gemini Nano\\)`));
    expect(r.entry.reason).toContain('on this device, nothing left your computer');
    expect(w.cloud.calls).toHaveLength(0);
  });

  it('retries a failing part once, then leaves it out and says so (cloud help off)', async () => {
    const w = longWorld();
    w.device.setScript([{ match: /one part of a longer page[\s\S]*Part 2 of \d+/, json: PART_BAD }, { match: PART, json: PART_OK }, { match: COMBINE, json: FINAL_OK }]);
    const r = await run(w.deps);
    const n = partCalls(w).length - 1;
    expect(partCalls(w).filter((c) => /Part 2 of/.test(c.prompt.userText))).toHaveLength(2);
    expect(partCalls(w)[2]!.text).toContain('Your previous answer failed');
    expect(combineCalls(w)[0]!.prompt.userText).not.toContain('99 degrees');
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', calls: { L2: 0 } });
    expect(out(r)).toMatchObject({ onDevice: true, parts: n, missing: 1 });
    expect(r.entry.result).toContain('1 part could not be summarised on this device');
    expect(w.consents).toEqual([]);
  });

  it('with cloud help on and your OK, sends the whole page in one call, exactly as shown', async () => {
    const w = longWorld();
    w.device.setScript([{ match: /one part of a longer page[\s\S]*Part 2 of \d+/, json: PART_BAD }, { match: PART, json: PART_OK }, { match: COMBINE, json: FINAL_OK }]);
    w.cloud.setScript([{ json: FINAL_OK }]);
    const r = await run(w.deps, cloudOn);
    expect(w.consents).toHaveLength(1);
    expect(w.cloud.calls).toHaveLength(1);
    expect(w.cloud.calls[0]!.prompt.userText).toBe(w.consents[0]);
    for (const s of ['Paragraph 0.0', 'Paragraph 17.9', 'Section 18']) expect(w.consents[0]).toContain(s);
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L2: 1 }, sent: w.consents[0] });
    expect(out(r)).toMatchObject({ onDevice: false, missing: 0 });
    expect(r.entry.reason).not.toContain('nothing left your computer');
  });

  it('keeps the on-device summary, with the part left out, when you choose not to send', async () => {
    const w = longWorld();
    w.device.setScript([{ match: /one part of a longer page[\s\S]*Part 2 of \d+/, json: PART_BAD }, { match: PART, json: PART_OK }, { match: COMBINE, json: FINAL_OK }]);
    w.setConsent(false);
    const r = await run(w.deps, cloudOn);
    expect(w.cloud.calls).toHaveLength(0);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', calls: { L2: 0 } });
    expect(r.entry.sent).toBeUndefined();
    expect(r.entry.reason).toContain('you chose not to send');
    expect(out(r)).toMatchObject({ onDevice: true, missing: 1 });
  });

  it('fails, sending nothing, when no part passes the checks and cloud help is off', async () => {
    const w = longWorld();
    w.device.setScript([{ match: PART, json: PART_BAD }, { match: COMBINE, json: FINAL_OK }]);
    const r = await run(w.deps);
    expect(combineCalls(w)).toHaveLength(0);
    expect(r.entry).toMatchObject({ ok: false, calls: { L2: 0 } });
    expect(r.entry.result).toMatch(/cloud help is off/);
  });

  it('combines in rounds when the part summaries do not fit one on-device call', async () => {
    const w = longWorld(6);
    // A small device budget: about 700 characters per part, so the part summaries need several combine calls.
    const policy = { ...w.deps.policy, deviceTokenLimit: 1200 };
    const longPart = { summary: `Planted streets were 1.8 degrees cooler in the river district study, ${'which measured soil, plants and irrigation, '.repeat(5)}and the sensors kept running.`, keyPoints: ['Cooler streets'] };
    w.device.setScript([{ match: PART, json: longPart }, { match: COMBINE, json: FINAL_OK }]);
    const progress: string[] = [];
    const r = await runArticle({ ...w.deps, policy }, inst(), URL_, { onProgress: (p) => progress.push(p) });
    expect(combineCalls(w).length).toBeGreaterThan(2);
    expect(combineCalls(w).at(-1)!.prompt.userText).not.toContain('Paragraph');
    expect(progress.filter((p) => p.startsWith('Combining'))).toContain('Combining, round 2…');
    expect(r.entry.ok).toBe(true);
    expect(out(r)).toMatchObject(FINAL_OK);
  });

  it('covers at most 24 parts of a runaway page and says exactly how much it covered', async () => {
    const w = longWorld(140);
    w.device.setScript([{ match: PART, json: PART_OK }, { match: COMBINE, json: FINAL_OK }]);
    const r = await run(w.deps);
    expect(partCalls(w)).toHaveLength(24);
    expect(out(r).parts).toBe(24);
    expect(out(r).share).toBeLessThan(100);
    expect(r.entry.result).toMatch(new RegExp(`covers the first ${String(out(r).share)}% of the page`));
    expect(partCalls(w).map((c) => c.prompt.userText).join('\n')).not.toContain('Paragraph 139.9');
  });

  it('Cancel stops before the next call and sends nothing', async () => {
    const w = longWorld();
    w.device.setScript([{ match: PART, json: PART_OK }, { match: COMBINE, json: FINAL_OK }]);
    w.cloud.setScript([{ json: FINAL_OK }]);
    const ac = new AbortController();
    const r = await runArticle(w.deps, cloudOn, URL_, { signal: ac.signal, onProgress: (p) => { if (p.startsWith('Part 3 of')) ac.abort(); } });
    expect(partCalls(w)).toHaveLength(2);
    expect(w.cloud.calls).toHaveLength(0);
    expect(w.consents).toEqual([]);
    expect(r.entry).toMatchObject({ ok: false, calls: { L1: 2, L2: 0 } });
    expect(r.entry.result).toMatch(/cancelled/i);
    expect(r.state.data).toBeUndefined();
  });

  it('keeps Nano\'s summary, credited to Nano, when the cloud fails after your OK', async () => {
    const w = longWorld();
    w.device.setScript([{ match: /one part of a longer page[\s\S]*Part 2 of \d+/, json: PART_BAD }, { match: PART, json: PART_OK }, { match: COMBINE, json: FINAL_OK }]);
    w.cloud.setScript([{ fail: 'error' }]);
    let t = 0;
    const r = await runArticle({ ...w.deps, now: () => (t += 1000) }, cloudOn, URL_);
    expect(w.cloud.calls).toHaveLength(1);
    // Something left the computer (the ledger says L2 and what was sent), but the summary is Nano's.
    expect(r.entry).toMatchObject({ ok: true, level: 'L2', calls: { L2: 1 }, sent: w.consents[0] });
    expect(out(r)).toMatchObject({ ...FINAL_OK, onDevice: false, wroteBy: 'nano', missing: 1 });
    expect(r.entry.result).toMatch(/\d+ s on Gemini Nano/);
    expect(r.entry.reason).toContain('kept the summary Gemini Nano wrote on this device');
    expect((r.state.data?.history as { wroteBy: string }[])[0]!.wroteBy).toBe('nano');
  });

  it('credits the cloud only when the cloud wrote the summary', async () => {
    const w = longWorld();
    w.device.setScript([{ match: /one part of a longer page[\s\S]*Part 2 of \d+/, json: PART_BAD }, { match: PART, json: PART_OK }, { match: COMBINE, json: FINAL_OK }]);
    w.cloud.setScript([{ json: FINAL_OK }]);
    expect(out(await run(w.deps, cloudOn))).toMatchObject({ onDevice: false, wroteBy: 'cloud' });
  });

  it('checks a part\'s numbers against the part, never its "Part i of n" label', async () => {
    const w = demoWorld();
    // No digits anywhere on the page, so any number in an answer is invented.
    const para = 'Streets with new planting were cooler, and each street needed soil, plants and irrigation in the river district study area, said the team.';
    w.deps.fetchPage = async () => `<html lang="en"><body><main><h1>Quiet study</h1>${Array.from({ length: 30 }, (_, s) => `<h2>Section ${String.fromCharCode(65 + (s % 26))}</h2>${Array.from({ length: 10 }, () => `<p>${para}</p>`).join('')}`).join('')}</main></body></html>`;
    w.device.setScript([{ match: PART, json: { summary: 'It covered 1 of the districts.', keyPoints: ['Districts'] } }, { match: COMBINE, json: FINAL_OK }]);
    const r = await run(w.deps);
    const n = new Set(partCalls(w).map((c) => /Part \d+ of \d+/.exec(c.prompt.userText)![0])).size;
    expect(n).toBeGreaterThanOrEqual(3);
    expect(partCalls(w)).toHaveLength(2 * n); // every part, including part 1, fails and is retried
    expect(combineCalls(w)).toHaveLength(0);
    expect(r.entry.ok).toBe(false);
    expect(r.entry.reason).toContain('part 1: Nano\'s answer failed the code checks (numbers (summary): 1 not in the page)');
  });

  it('when combining fails twice, puts the checked part summaries together instead of losing them', async () => {
    const w = longWorld(6);
    const parts = [
      { summary: 'Planted streets were 1.8 degrees cooler.', keyPoints: ['Cooler streets', 'River district'] },
      { summary: 'Each street needed around 14,000 dollars.', keyPoints: ['About 14,000 dollars a street', 'Cooler streets'] },
    ];
    w.device.setScript([
      { match: /one part of a longer page[\s\S]*Part 1 of \d+/, json: parts[0] }, { match: PART, json: parts[1] },
      { match: COMBINE, json: { ...FINAL_OK, summary: 'Streets were 77 degrees cooler.' } },
    ]);
    const r = await run(w.deps);
    expect(combineCalls(w)).toHaveLength(2);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', calls: { L2: 0 } });
    expect(out(r)).toMatchObject({ combined: false, missing: 0, onDevice: true, wroteBy: 'nano' });
    const n = partCalls(w).length;
    expect(n).toBeGreaterThanOrEqual(2);
    expect(out(r).summary).toBe([parts[0]!.summary, ...Array.from({ length: n - 1 }, () => parts[1]!.summary)].join(' '));
    expect(out(r).keyPoints).toEqual(['Cooler streets', 'River district', 'About 14,000 dollars a street']);
    expect(r.entry.result).toContain('Gemini Nano could not combine the part summaries');
    expect(w.consents).toEqual([]);
  });

  it('when combining fails at a chosen length, the parts put together keep to that length', async () => {
    const w = longWorld(6);
    const part = { summary: 'Planted streets were 1.8 degrees cooler. Each street needed around 14,000 dollars. The study covered the river district.', keyPoints: ['Cooler streets', 'About 14,000 dollars a street'] };
    w.device.setScript([{ match: PART, json: part }, { match: COMBINE, json: { ...FINAL_OK, summary: 'Streets were 77 degrees cooler.' } }]);
    const r = await runArticle(w.deps, inst(), URL_, { size: SIZES.short });
    expect(partCalls(w).length).toBeGreaterThanOrEqual(2);
    expect(out(r)).toMatchObject({ combined: false, keyPoints: ['Cooler streets', 'About 14,000 dollars a street'] });
    expect(out(r).summary).toBe('Planted streets were 1.8 degrees cooler. Each street needed around 14,000 dollars.');
  });

  it('tells the cloud dialog it covers only the first part of a runaway page', async () => {
    const w = longWorld(140);
    w.device.setScript([{ match: /one part of a longer page[\s\S]*Part 2 of \d+/, json: PART_BAD }, { match: PART, json: PART_OK }, { match: COMBINE, json: FINAL_OK }]);
    w.cloud.setScript([{ json: FINAL_OK }]);
    const confirm = vi.fn(w.deps.confirmCloud);
    const r = await run({ ...w.deps, confirmCloud: confirm }, cloudOn);
    const reason = confirm.mock.calls[0]![0].reason;
    expect(reason).toContain(`the first ${String(out(r).share)}% of the page`);
    expect(reason).not.toContain('whole page');
    expect(w.consents[0]).not.toContain('Paragraph 139.9');
  });

  it('never sends a page whose language code cannot tell (and the page declares none) to Nano', async () => {
    const w = demoWorld();
    const para = 'Taman kecil membuat jalan kota lebih sejuk pada musim panas, menurut penelitian dari kawasan sungai yang mengukur suhu selama setahun penuh.';
    w.deps.fetchPage = async () => `<html><body><article><h1>Taman kota</h1>${Array.from({ length: 4 }, () => `<p>${para}</p>`).join('')}</article></body></html>`;
    const r = await run(w.deps, inst(), 'https://news.example/taman');
    expect(out(r)).toBeUndefined();
    expect(w.device.calls).toHaveLength(0);
    expect(r.entry.reason).toContain('could not tell the page language');
    expect(r.entry.result).toMatch(/nothing was sent/);
    const w2 = demoWorld();
    w2.deps.fetchPage = w.deps.fetchPage;
    w2.cloud.setScript([{ json: { summary: 'Taman kecil membuat jalan kota lebih sejuk.', keyPoints: ['Jalan lebih sejuk', 'Penelitian setahun', 'Kawasan sungai'] } }]);
    const confirm = vi.fn(w2.deps.confirmCloud);
    const c = await run({ ...w2.deps, confirmCloud: confirm }, cloudOn, 'https://news.example/taman');
    expect(w2.device.calls).toHaveLength(0);
    expect(confirm.mock.calls[0]![0].reason).toMatch(/could not tell which language/);
    expect(c.entry).toMatchObject({ ok: true, level: 'L2' });
  });

  it('never sends a long page in a language Nano does not read to Nano', async () => {
    const w = demoWorld();
    const para = 'I giardini della città sono più freschi dei parcheggi e gli abitanti lo dicono nelle indagini, con strade più tranquille e ombra.';
    w.deps.fetchPage = async () => `<html lang="it"><body><main><h1>Giardini</h1>${Array.from({ length: 200 }, () => `<p>${para}</p>`).join('')}</main></body></html>`;
    w.cloud.setScript([{ json: IT_OUT }]);
    const r = await run(w.deps, cloudOn, 'https://news.example/giardini');
    expect(w.device.calls).toHaveLength(0);
    expect(w.cloud.calls).toHaveLength(1);
    expect(w.cloud.calls[0]!.prompt.userText).toBe(w.consents[0]);
    expect(r.entry).toMatchObject({ ok: true, level: 'L2' });
  });
});
