// New posts watcher: setup (cloud once, Nano when the cloud is off or declined) and scheduled runs.
// Setup: read the page → lists of posts → the model picks one id → code builds the list rule and live-tests it.
// Runs: L0 read the posts with the rule, compare with the seen ones → the person's words (code) → summaries as chosen:
// none, L1 Nano one-line summaries (fact-checked), or a few posts' own pages summarised in full on Nano (the rest one
// line; never the cloud here) → one alert. The rule finds nothing → read once more in a tab (a page its scripts fill in) → Nano
// picks the list again (heal). A page read in a tab carries the person's session: its private regions are blanked
// (loadPage) and contact details redacted from anything sent.
import type { Json } from '@once/spec';
import { fetchText, loadPage, quotaOf, RENDER_REASON, type PageOk, type RunDeps } from '../../configure-price';
import type { LoadedDoc } from '../../page-doc';
import type { RunOutcome } from '../../runs';
import type { SiteAccess } from '../../site-bridge';
import { uid, type Install, type InstallState, type LedgerEntry, type LedgerLevel } from '../../storage';
import type { ItemSetupContext, ItemSetupResult } from '../index';
import {
  findLists, listPickPrompt, NO_LIST_PICKED, pickList, postKey, readList, SITE_REGIONS, type FoundList, type ListRule, type Post,
} from './lists';
import { readSums, summarisePost, withSums, type PostSum } from './full';
import { optionsOf, wanted, type PostOptions } from './options';
import { POSTS_RECIPE, SUMMARY_STEP } from './recipe';
import { MAX_SUMMARIES, summarize } from './summary';

export { keywordsOf } from './options';

export const SEEN_MAX = 300;
const LAST_NEW_MAX = 10;
/** Posts on the page kept for the card's list, in page order. */
export const ON_PAGE_MAX = 50;

export interface SavedRule extends ListRule {
  /** 'render': the posts show only after the page's own scripts ran, so every run reads it in a tab. */
  read?: 'render';
  /** The first three post titles when the rule was made: what a heal looks for. */
  sample: string[];
  createdBy: 'L1' | 'L2';
  at: number;
  healedAt?: number;
}

export interface NewPost { title: string; link: string; summary?: string }

/** What this item keeps in `InstallState.data`. */
export interface PostsData {
  rule?: SavedRule;
  /**
   * postKey of posts already seen, newest first: every post on the page at the last read, plus older ones up to
   * SEEN_MAX in all. A key still on the page is never dropped, or a long list would alert on the same posts forever.
   * Absent: the next run is a first look.
   */
  seen?: string[];
  lastNew?: NewPost[];
  lastNewAt?: number;
  /** Posts on the page at the last good read. */
  onPage?: number;
  /** New posts found since setup (matching the keywords or not). */
  found?: number;
  /** The posts on the page at the last good read, for the card (each can be summarised in full). */
  posts?: { title: string; link: string }[];
  /** The last few full post summaries, newest first. */
  sums?: PostSum[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isWeb = (v: unknown): v is string => isStr(v) && /^https?:\/\//i.test(v);

/** Saved state is read back from localStorage: anything malformed is dropped, never trusted. */
export function readData(data: InstallState['data']): PostsData {
  const d: Record<string, unknown> = isObj(data) ? data : {};
  const out: PostsData = {};
  const r = d.rule;
  if (isObj(r) && isObj(r.list) && isStr(r.list.css) && isStr(r.item) && Array.isArray(r.sample) && isNum(r.at) && (r.createdBy === 'L1' || r.createdBy === 'L2')) {
    out.rule = {
      list: { css: r.list.css, ...(isNum(r.list.nth) && { nth: r.list.nth }) }, item: r.item, sample: r.sample.filter(isStr).slice(0, 3),
      createdBy: r.createdBy, at: r.at, ...(r.read === 'render' && { read: 'render' as const }), ...(isNum(r.healedAt) && { healedAt: r.healedAt }),
    };
  }
  if (Array.isArray(d.seen)) out.seen = d.seen.filter(isStr);
  if (Array.isArray(d.lastNew)) {
    out.lastNew = (d.lastNew as unknown[]).flatMap((p): NewPost[] => (isObj(p) && isStr(p.title) && isWeb(p.link)
      ? [{ title: p.title, link: p.link, ...(isStr(p.summary) && { summary: p.summary }) }] : [])).slice(0, LAST_NEW_MAX);
  }
  for (const k of ['lastNewAt', 'onPage', 'found'] as const) if (isNum(d[k])) out[k] = d[k];
  if (Array.isArray(d.posts)) {
    out.posts = (d.posts as unknown[]).flatMap((p) => (isObj(p) && isStr(p.title) && isWeb(p.link) ? [{ title: p.title, link: p.link }] : [])).slice(0, ON_PAGE_MAX);
  }
  const sums = readSums(d.sums);
  if (sums.length) out.sums = sums;
  return out;
}

const toJson = (d: PostsData): { [key: string]: Json } => JSON.parse(JSON.stringify(d)) as { [key: string]: Json };

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface Draft { t0: number; calls: { L1: number; L2: number }; reasons: string[]; sent?: string }

function entryOf(deps: RunDeps, inst: Install, d: Draft, step: string, level: LedgerLevel, ok: boolean, result: string): LedgerEntry {
  const now = deps.now ?? Date.now;
  return {
    id: uid('run'), at: d.t0, installId: inst.id, automation: inst.title, step, level, ms: now() - d.t0, ok, result,
    reason: d.reasons.join(' → '), calls: { ...d.calls }, ...(d.sent !== undefined && { sent: d.sent }),
  };
}

const withLast = (state: InstallState, e: LedgerEntry): InstallState =>
  ({ ...state, last: { at: e.at, ok: e.ok, level: e.level, result: e.result } });

const sampleOf = (posts: Post[]) => posts.slice(0, 3).map((p) => p.title);
const listOf = (posts: Post[]) => posts.slice(0, ON_PAGE_MAX).map((p) => ({ title: p.title, link: p.link }));

// ---- Setup ----

const CLOUD_REASON = 'Find which list on the page holds the posts, once, so later checks need no model.';

/** `ctx.signal` cancels: it stops before the next step; the returned entry (marked cancelled) still says what was sent. */
export async function setupPosts(ctx: ItemSetupContext): Promise<ItemSetupResult> {
  const { deps, inst, phase, signal } = ctx;
  const now = deps.now ?? Date.now;
  const url = String(inst.fields.url ?? '');
  const d: Draft = { t0: now(), calls: { L1: 0, L2: 0 }, reasons: [] };
  const level = (): LedgerLevel => (d.calls.L2 ? 'L2' : d.calls.L1 ? 'L1' : 'L0');
  const fail = (error: string): ItemSetupResult => ({ ok: false, error, entry: entryOf(deps, inst, d, 'setup', level(), false, error) });
  const cancelled = (): ItemSetupResult => {
    d.reasons.push('cancelled by you');
    return { ok: false, error: 'Setup cancelled.', entry: entryOf(deps, inst, d, 'setup', level(), false, 'Setup cancelled') };
  };

  phase('fetch');
  let page = await fetchText(deps, url);
  if (signal.aborted) return cancelled();
  if (!page.ok) { d.reasons.push(page.reason); return fail(`Setup failed: ${page.reason}.`); }
  for (;;) {
    const r = await setupOn(page);
    if (!r.retry) return r.outcome;
    // The posts may come in only from the page's own scripts: read it again once they ran.
    phase('render');
    const again = await fetchText(deps, url, 'render');
    if (signal.aborted) return cancelled();
    if (!again.ok) { d.reasons.push(again.reason); return fail(`Setup failed: ${again.reason}.`); }
    if (again.mode !== 'render') return r.outcome;
    d.reasons.push(RENDER_REASON);
    page = again;
  }

  async function setupOn(page: PageOk): Promise<{ outcome: ItemSetupResult; retry?: true }> {
    const canRetry = page.mode === 'fetch' && !!deps.renders?.(url);
    const session = page.mode === 'render';
    phase('read');
    const loaded = await loadPage(deps, page);
    try {
      if (signal.aborted) return { outcome: cancelled() };
      const lists = findLists(loaded.doc, page.finalUrl);
      d.reasons.push(plural(lists.length, 'candidate list'));
      // Lists only in the site's menus and footer: the posts likely come from the page's own scripts.
      if (canRetry && !lists.some((l) => !SITE_REGIONS.has(l.region))) return { outcome: fail('Setup failed: no list of posts was found on this page.'), retry: true };
      if (!lists.length) return { outcome: fail('Setup failed: no list of posts was found on this page.') };
      const pageInfo = { url: page.finalUrl, title: loaded.doc.title };
      const done = (lvl: 'L1' | 'L2', rule: ListRule, posts: Post[], note?: string): { outcome: ItemSetupResult } => {
        phase('done');
        const saved: SavedRule = { ...rule, sample: sampleOf(posts), createdBy: lvl, at: now(), ...(session && { read: 'render' as const }) };
        const entry = entryOf(deps, inst, d, 'setup', lvl, true, `Found the posts list: ${plural(posts.length, 'post')}`);
        const data: PostsData = { rule: saved, seen: posts.map(postKey), onPage: posts.length, found: 0, posts: listOf(posts) };
        return {
          outcome: {
            ok: true, entry, state: withLast({ ...inst.state, data: toJson(data) }, entry), ...(note && { note }),
            message: `Found the posts list: ${plural(posts.length, 'post')}, starting with "${posts[0]!.title}". Those count as seen; later checks tell you about new ones with no model.`,
          },
        };
      };
      const failures: string[] = [];
      let note: string | undefined;

      const quota = quotaOf(deps);
      const confirm = deps.confirmCloud;
      const cloudUp = !!confirm && await deps.cloud.available();
      const quotaOk = cloudUp && await quota.allow('setup', { installId: inst.id });
      if (signal.aborted) return { outcome: cancelled() };
      if (confirm && cloudUp && quotaOk) {
        const prompt = listPickPrompt(lists, pageInfo, { session });
        phase('consent');
        const allowed = await confirm({ preview: prompt.userText, reason: CLOUD_REASON });
        if (signal.aborted) return { outcome: cancelled() };
        if (allowed) {
          phase('cloud');
          await quota.spend('setup', { installId: inst.id });
          d.calls.L2++;
          d.sent = d.sent === undefined ? prompt.userText : `${d.sent}\n---\n${prompt.userText}`;
          const r = await pickList(deps.cloud, loaded.doc, lists, prompt, page.finalUrl);
          if (signal.aborted) return { outcome: cancelled() };
          if (r.ok) {
            d.reasons.push(`cloud picked ${r.pick}`, 'code built the rule', 'live test passed');
            return done('L2', r.rule, r.posts);
          }
          d.reasons.push(r.stage === 'model' ? `cloud model error (${r.reason})` : `cloud pick failed (${r.reason})`);
          if (r.reason === NO_LIST_PICKED && canRetry) return { outcome: fail(`Setup failed: the cloud pick failed (${r.reason}).`), retry: true };
          failures.push(r.reason);
          note = r.stage === 'model'
            ? `The cloud model could not answer (${r.reason}), so Gemini Nano tried instead.`
            : 'The cloud pick did not pass the live test, so Gemini Nano tried instead.';
        } else {
          d.reasons.push('you chose not to send');
          note = 'Nothing was sent. Gemini Nano set it up on this device instead.';
        }
      } else {
        d.reasons.push(cloudUp ? 'cloud setup limit reached' : 'cloud AI unavailable');
        note = cloudUp ? 'The cloud setup limit for this automation is reached, so Gemini Nano set it up instead.' : 'Cloud AI is not available, so Gemini Nano set it up on this device instead.';
      }

      const deviceUp = await deps.device.available();
      if (signal.aborted) return { outcome: cancelled() };
      if (!deviceUp) {
        d.reasons.push('Gemini Nano unavailable');
        return { outcome: fail(`Setup failed: ${failures.length ? `the cloud pick failed (${failures[0]}) and ` : cloudUp ? '' : 'cloud AI is unavailable and '}Gemini Nano is not available on this device.`) };
      }
      phase('device');
      d.calls.L1++;
      const r = await pickList(deps.device, loaded.doc, lists, listPickPrompt(lists, pageInfo, { session, failures }), page.finalUrl);
      if (signal.aborted) return { outcome: cancelled() };
      if (!r.ok) {
        d.reasons.push(`Nano pick failed (${r.reason})`);
        const outcome = fail(`Setup failed: ${failures.length ? `cloud: ${failures[0]}; ` : ''}Gemini Nano: ${r.reason}.`);
        return { outcome, ...(r.reason === NO_LIST_PICKED && canRetry && { retry: true as const }) };
      }
      d.reasons.push(`Nano picked ${r.pick}`, 'code built the rule', 'live test passed');
      return done('L1', r.rule, r.posts, note);
    } finally {
      loaded.dispose();
    }
  }
}

// ---- Runs ----

type Read = { page: PageOk; loaded: LoadedDoc };

export async function runPosts(deps: RunDeps, inst: Install): Promise<RunOutcome> {
  const now = deps.now ?? Date.now;
  const d: Draft = { t0: now(), calls: { L1: 0, L2: 0 }, reasons: [] };
  const url = String(inst.fields.url ?? '');
  const data = readData(inst.state.data);
  const failed = (level: LedgerLevel, result: string): RunOutcome => {
    const entry = entryOf(deps, inst, d, 'check', level, false, result);
    return { entry, state: withLast(inst.state, entry) };
  };
  const rule = data.rule;
  if (!rule) { d.reasons.push('no saved list rule'); return failed('L0', 'Not set up yet. Open settings and run setup again.'); }

  const first = await fetchText(deps, url, rule.read === 'render' ? 'render' : 'fetch');
  if (!first.ok) { d.reasons.push(first.reason); return failed('L0', `Check failed: ${first.reason}.`); }
  if (first.mode === 'render') d.reasons.push(RENDER_REASON);
  const reads: Read[] = [];
  const open = async (page: PageOk): Promise<Read> => {
    const r = { page, loaded: await loadPage(deps, page) };
    reads.push(r);
    return r;
  };

  /** L1 Nano picks the list again on one read of the page. */
  const heal = async ({ page, loaded }: Read): Promise<{ rule: SavedRule; posts: Post[] } | undefined> => {
    const lists: FoundList[] = findLists(loaded.doc, page.finalUrl);
    if (!lists.length) { d.reasons.push('no lists on the page'); return undefined; }
    d.calls.L1++;
    const session = page.mode === 'render';
    const prompt = listPickPrompt(lists, { url: page.finalUrl, title: loaded.doc.title }, { session, previous: rule.sample });
    const r = await pickList(deps.device, loaded.doc, lists, prompt, page.finalUrl);
    if (!r.ok) { d.reasons.push(r.stage === 'model' ? `Nano could not answer (${r.reason})` : `Nano pick failed (${r.reason})`); return undefined; }
    d.reasons.push('Nano found the posts list again', 'healed');
    const { read: _read, ...kept } = rule;
    return { rule: { ...kept, ...r.rule, healedAt: now(), ...(session && { read: 'render' as const }) }, posts: r.posts };
  };

  try {
    const main = await open(first);
    let current = rule;
    let healed = false;
    let l0 = readList(main.loaded.doc, rule, main.page.finalUrl);
    let tab: Read | undefined;
    if (!l0.ok && first.mode === 'fetch' && deps.renders?.(url)) {
      // A fetched page whose posts now come from its own scripts: read it once in a tab before healing.
      d.reasons.push(`list rule failed (${l0.reason})`);
      const again = await fetchText(deps, url, 'render');
      if (!again.ok) d.reasons.push(again.reason);
      else if (again.mode === 'render') {
        d.reasons.push(RENDER_REASON);
        tab = await open(again);
        l0 = readList(tab.loaded.doc, rule, again.finalUrl);
        if (l0.ok) current = { ...rule, read: 'render' };
      }
    }
    let found: Post[];
    if (l0.ok) {
      found = l0.posts;
      d.reasons.push('list rule passed');
    } else {
      d.reasons.push(`list rule failed (${l0.reason})`);
      let h: Awaited<ReturnType<typeof heal>>;
      if (await deps.device.available()) {
        for (const r of tab ? [main, tab] : [main]) if ((h = await heal(r))) break;
      } else {
        d.reasons.push('Gemini Nano is not available');
      }
      if (!h) return failed(d.calls.L1 ? 'L1' : 'L0', 'Could not find the posts list on the page. It may have changed a lot.');
      found = h.posts;
      current = h.rule;
      healed = true;
    }
    d.reasons.push(`${plural(found.length, 'post')} on the page`);

    const keys = found.map(postKey);
    const done = (level: LedgerLevel, result: string, next: PostsData, output?: Json): RunOutcome => {
      const entry = entryOf(deps, inst, d, healed ? 'heal' : level === 'L1' ? 'summarize' : 'check', level, true, result);
      const seen = [...new Set([...keys, ...(next.seen ?? [])])].slice(0, Math.max(SEEN_MAX, keys.length));
      const state = withLast({ ...inst.state, data: toJson({ ...next, rule: current, seen, onPage: found.length, posts: listOf(found) }) }, entry);
      return { entry, state, ...(output !== undefined && { output }) };
    };
    const level = (): LedgerLevel => (d.calls.L1 ? 'L1' : 'L0');

    if (!data.seen) {
      d.reasons.push('first look saved');
      return done(level(), `First look saved: ${plural(found.length, 'post')}. Later checks tell you about new ones.`, { ...data, seen: [] });
    }
    const seen = new Set(data.seen);
    // A heal onto a list none of whose posts were seen is more likely another list than all-new posts: no flood.
    if (healed && data.seen.length && !keys.some((k) => seen.has(k))) {
      d.reasons.push('none of its posts were seen before', 'first look saved');
      return done(level(), 'Found the list again, but none of its posts were seen before: saved them as a new first look.', { ...data, seen: [] });
    }
    const fresh = found.filter((_, i) => !seen.has(keys[i]!));
    if (!fresh.length) {
      d.reasons.push('no new posts', ...(level() === 'L0' ? ['no model needed'] : []));
      return done(level(), 'No new posts', data, { new: 0, posts: found.length });
    }
    d.reasons.push(`${fresh.length} new`);
    const counted: PostsData = { ...data, found: (data.found ?? 0) + fresh.length };
    const o = optionsOf(inst.fields);
    const hits = fresh.filter((p) => wanted(p, o));
    const words = o.only.length || o.skip.length;
    if (words) d.reasons.push(hits.length ? `${hits.length} match your words` : 'none match your words');
    if (!hits.length) return done(level(), `${plural(fresh.length, 'new post')}, none match your keywords`, counted, { new: 0, posts: found.length });

    // Summaries only for the posts the alert names.
    const shown = hits.slice(0, o.maxAlert);
    const full = o.mode === 'full post' ? await fullSummaries(deps, inst, shown.slice(0, o.fullMax), o, d) : [];
    const lines = new Map(full.map((s) => [s.link, s.summary]));
    const rest = o.mode === 'off' ? [] : shown.filter((p) => !lines.has(p.link));
    if (o.mode === 'off') d.reasons.push('summaries are off, so titles only and no model');
    if (rest.length) {
      const sums = await summarize(deps, POSTS_RECIPE, SUMMARY_STEP, rest, `${inst.id}-${d.t0}`);
      d.calls.L1 += sums.calls;
      if (!sums.available) d.reasons.push('Gemini Nano is not available, so the alert has titles only');
      else {
        if (sums.byLink.size) d.reasons.push(`Nano summarized ${sums.byLink.size} of ${rest.length}`);
        if (sums.failed) {
          const one = sums.failed === 1;
          d.reasons.push(`${sums.failed} Nano ${one ? 'summary' : 'summaries'} did not pass the checks, so ${one ? 'that post shows its title' : 'those posts show their titles'} only`);
        }
      }
      const over = rest.length - MAX_SUMMARIES;
      if (sums.available && over > 0) d.reasons.push(`${plural(over, 'post')} past the first ${MAX_SUMMARIES} ${over === 1 ? 'shows its title' : 'show their titles'} only (Nano writes at most ${MAX_SUMMARIES} lines a check)`);
      for (const [link, line] of sums.byLink) lines.set(link, line);
    }
    const newPosts: NewPost[] = hits.map((p) => {
      const summary = lines.get(p.link);
      return { title: p.title, link: p.link, ...(summary && { summary }) };
    });
    const body = newPosts.slice(0, o.maxAlert).map((p) => (p.summary ? `${p.title}: ${p.summary}` : p.title));
    if (newPosts.length > o.maxAlert) body.push(`and ${newPosts.length - o.maxAlert} more`);
    deps.notify({
      title: `${plural(hits.length, 'new post')} on ${hostOf(url)}`,
      body: body.join('\n'),
      url: hits.length === 1 ? hits[0]!.link : url,
    });
    d.reasons.push('alert sent');
    const named = newPosts.slice(0, 3).map((p) => `"${p.title}"`).join(', ') + (newPosts.length > 3 ? ` and ${newPosts.length - 3} more` : '');
    const next: PostsData = { ...counted, lastNew: newPosts.slice(0, LAST_NEW_MAX), lastNewAt: now(), ...(full.length ? { sums: withSums(data.sums ?? [], full) } : {}) };
    return done(level(), `${plural(hits.length, 'new post')}: ${named}`, next, { new: hits.length, posts: found.length });
  } finally {
    for (const r of reads) r.loaded.dispose();
  }
}

/**
 * Full post: each post's own page summarised on Gemini Nano, one at a time. Never the cloud (cloud help is passed
 * off) and never a prompt: a post on a site not allowed yet keeps its one line, and the reasons say why.
 */
async function fullSummaries(deps: RunDeps, inst: Install, posts: Post[], o: PostOptions, d: Draft): Promise<PostSum[]> {
  const sites = (deps as RunDeps & { sites?: SiteAccess }).sites;
  const out: PostSum[] = [];
  if (posts.length && !await deps.device.available()) { d.reasons.push('Gemini Nano is not available, so no full post summaries'); return out; }
  for (const p of posts) {
    const name = `"${p.title.slice(0, 60)}"`;
    const site = sites ? await sites.check(p.link) : { kind: 'ok' as const };
    if (site.kind === 'needs') { d.reasons.push(`${name}: Once may not read ${site.host} yet, so one line instead (Summarise on the card asks)`); continue; }
    if (site.kind === 'no-extension') { d.reasons.push(`${name}: ${site.message}, so one line instead`); continue; }
    const r = await summarisePost(deps, { ...inst, allowCloud: false }, p, o.size);
    d.calls.L1 += r.entry.calls.L1;
    if (r.sum) { out.push(r.sum); d.reasons.push(`${name}: full post summarised on Gemini Nano`); }
    else {
      // The cloud is never tried here, so its step says nothing; the one before it is why.
      const why = r.entry.reason.split(' → ').filter((x) => !/cloud/.test(x)).at(-1) ?? r.entry.result;
      d.reasons.push(`${name}: no full summary (${why}), so one line instead`);
    }
  }
  return out;
}
