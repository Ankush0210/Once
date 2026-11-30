// One manual run: page address → read the page (another site only after the person's OK in the Once window; a page
// its own scripts fill in is read again in a tab) → code finds the readable text and splits a long page into parts of
// about 3,000 tokens → Gemini Nano summarizes each part in turn, then combines the part summaries (in rounds when they
// don't fit one call; if combining fails, code puts the checked part summaries together); code checks every answer
// and Nano gets one retry → the cloud only when cloud help is on for
// this automation and the person OKs exactly what is sent. Reports progress; Cancel stops it before the next call.
// Keeps the last 10 summaries.
import { buildPrompt, verifier, type AIClient, type BuiltPrompt, type Failure } from '@once/ai';
import type { AIStep } from '@once/spec';
import { fetchText, loadPage, quotaOf, RENDER_REASON, type PageOk, type RunDeps } from '../../configure-price';
import type { RunOutcome } from '../../runs';
import { askWhere, type SiteAccess } from '../../site-bridge';
import { uid, type Install, type InstallState, type LedgerEntry, type LedgerLevel } from '../../storage';
import { articleFailures, FINAL, firstSentences, ONE, PART, shapeGist, type Gist, type Limits } from './checks';
import { extractArticle, type Article } from './extract';
import { coverParts, MAX_PARTS, partChars, splitParts } from './parts';
import { PART_STEP, wholeSteps } from './recipe';

export const HISTORY_MAX = 10;

export interface RunOpts {
  /** Aborted by Cancel: the run stops before its next model call and sends nothing more. */
  signal?: AbortSignal;
  /** What the run is doing now ("Part 2 of 5 on Gemini Nano…"), for the card. */
  onProgress?(text: string): void;
  /** The whole summary's sentences and key points (a post summary's chosen length); absent: this item's own. */
  size?: Limits;
}

// A type alias, not an interface, so it fits InstallState.data's JSON type.
export type Saved = {
  at: number; url: string; title: string; summary: string; keyPoints: string[]; level: LedgerLevel; onDevice: boolean; shortened: boolean;
  /** Who wrote the summary: Nano's own when the cloud was tried and failed (absent in summaries saved before this). */
  wroteBy?: WroteBy;
};
export type WroteBy = 'nano' | 'cloud';

// Saved data comes back from localStorage: only a web address may become a link on the card.
const isSaved = (v: unknown): v is Saved => {
  const s = v as Saved;
  return typeof v === 'object' && v !== null && typeof s.at === 'number' && typeof s.url === 'string' && /^https?:\/\//i.test(s.url) && typeof s.title === 'string' &&
    typeof s.summary === 'string' && Array.isArray(s.keyPoints) && s.keyPoints.every((p) => typeof p === 'string') && typeof s.onDevice === 'boolean';
};
/** Saved summaries, newest first; anything malformed in storage is dropped. */
export const historyOf = (inst: Install): Saved[] => {
  const h = inst.state.data?.history;
  return Array.isArray(h) ? h.filter(isSaved) : [];
};

/** The first http(s) address in what the person typed. */
export function articleUrl(text: string): string | undefined {
  for (const word of text.trim().split(/\s+/)) {
    try {
      const u = new URL(word);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    } catch { /* not an address */ }
  }
  return undefined;
}

const languageName = (code: string): string => {
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code; } catch { return code; }
};
const describe = (fs: Failure[]) => fs.map((f) => `${f.check}${f.field ? ` (${f.field})` : ''}: ${f.detail}`).join('; ');
export const fmtChars = (n: number) => n.toLocaleString('en-US');
export const fmtSecs = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};
export const missingText = (k: number) => `${k} ${k === 1 ? 'part' : 'parts'} could not be summarised on this device`;
export const NOT_COMBINED = 'Gemini Nano could not combine the part summaries, so code put them together in page order';
/** Key points kept when code puts the part summaries together. */
const MAX_POINTS = 10;
const render = (label: string, g: Gist) => `${label}:\n${g.summary}\n${g.keyPoints.map((p) => `- ${p}`).join('\n')}`;

class Cancelled extends Error {}

/** What Nano made of the page: null when nothing passed; `combined` false when code put the part summaries together. */
type Dev = { gist: Gist | null; missing: number; combined: boolean };
type Asked = { ok: true; gist: Gist } | { ok: false; model: boolean; why: string; failures?: Failure[] };

export async function runArticle(deps: RunDeps, inst: Install, input: string, opts: RunOpts = {}): Promise<RunOutcome> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const calls = { L1: 0, L2: 0 };
  let nanoMs = 0;
  const reasons: string[] = [];
  const log: { sent?: string } = {};
  const say = (text: string) => opts.onProgress?.(text);
  const guard = () => { if (opts.signal?.aborted) throw new Cancelled(); };
  const level = (): LedgerLevel => (calls.L2 ? 'L2' : calls.L1 ? 'L1' : 'L0');
  const one = opts.size ?? ONE;
  const final = opts.size ?? FINAL;
  const steps = wholeSteps(one, final);
  const entry = (ok: boolean, result: string): LedgerEntry => ({
    id: uid('run'), at: t0, installId: inst.id, automation: inst.title, step: 'summarize', level: level(), ms: now() - t0,
    ok, result, reason: reasons.join(' → '), calls: { ...calls }, ...(log.sent !== undefined && { sent: log.sent }),
  });
  const withLast = (state: InstallState, e: LedgerEntry): InstallState => ({ ...state, last: { at: e.at, ok: e.ok, level: e.level, result: e.result } });
  const fail = (result: string): RunOutcome => { const e = entry(false, result); return { entry: e, state: withLast(inst.state, e) }; };

  /** One model call on `p`, checked by code against `source` (the page text the answer stands for). */
  async function ask(client: AIClient, step: AIStep, p: BuiltPrompt, source: string, limits: Limits): Promise<Asked> {
    guard();
    const device = client.level === 'L1';
    if (device) calls.L1++;
    const t = now();
    // Cancel also ends a Nano call under way; a cloud call the person just allowed runs to the end.
    const g = await client.generate(p, step.output, device && opts.signal ? { signal: opts.signal } : undefined);
    if (device) { nanoMs += now() - t; guard(); }
    if (!g.ok) return { ok: false, model: true, why: g.error.message };
    const json = shapeGist(g.value.json, limits);
    const v = verifier.verify(json, step, source);
    const fs = v.pass ? articleFailures(json, source, limits) : v.failures;
    return fs.length ? { ok: false, model: false, why: describe(fs), failures: fs } : { ok: true, gist: json as Gist };
  }

  /** Nano, with one retry that names the failed checks; null when both answers fail. */
  async function onNano(step: AIStep, text: string, source: string, limits: Limits, what: string): Promise<Gist | null> {
    let failures: Failure[] | undefined;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const r = await ask(deps.device, step, buildPrompt(step, text, { maxInputChars: text.length, ...(failures && { retry: failures }) }), source, limits);
      if (r.ok) { reasons.push(`${what}: Nano passed the code checks${attempt > 1 ? ' on the second try' : ''}`); return r.gist; }
      reasons.push(r.model ? `${what}: Nano could not answer (${r.why})` : `${what}: Nano's answer failed the code checks (${r.why})`);
      failures = r.failures;
    }
    return null;
  }

  try {
    const url = articleUrl(input);
    if (!url) { reasons.push('no web address given'); return fail('Paste the page\'s web address, starting with http:// or https://.'); }
    say('Reading the page…');

    // App deps carry the site bridge; a site the person has not allowed yet is asked for first.
    const sites = (deps as RunDeps & { sites?: SiteAccess }).sites;
    if (sites) {
      const site = await sites.check(url);
      if (site.kind === 'no-extension') { reasons.push(site.message); return fail(`Could not read the page: ${site.message}.`); }
      if (site.kind === 'needs') {
        reasons.push(`asked for your OK to read ${site.host} ${askWhere(sites)}`);
        // Cancel also ends the wait for the person's answer.
        if (!await sites.ask(url, opts.signal)) { guard(); reasons.push('not allowed, so nothing was read'); return fail(`Once needs your OK to read ${site.host}. Choose Allow ${askWhere(sites)}, then run again.`); }
        reasons.push('you allowed it');
      }
    }
    guard();

    const read = await readArticle(deps, url, reasons);
    if (!read) return fail('Could not find readable text on that page.');
    if ('error' in read) return fail(read.error);
    guard();
    const page = read;
    const budget = partChars(deps.policy, page.lang);
    const { parts, share } = coverParts(splitParts(page.text, budget), page.text.length);
    const n = parts.length;
    const chars = page.text.length;
    if (n > 1) reasons.push(`long page: ${n} parts of about 3,000 tokens (${fmtChars(chars)} characters)`);
    if (share < 100) reasons.push(`very long page: it covers the first ${MAX_PARTS} parts, ${share}% of the page`);
    const head = [`Title: ${page.title}`, page.byline && `By: ${page.byline}`, page.date && `Date: ${page.date}`].filter(Boolean).join('\n');
    const withHead = (body: string) => `${head}\n\n${body}`;
    const whole = withHead(parts.join('\n\n'));

    // `onDevice`: nothing left this computer. `wroteBy`: whose summary it is; Nano's when the cloud was sent the page
    // but its answer failed, so the card never credits the cloud with Nano's text.
    const done = ({ gist, missing, combined }: Dev & { gist: Gist }, wroteBy: WroteBy): RunOutcome => {
      const onDevice = calls.L2 === 0;
      if (onDevice) reasons.push('on this device, nothing left your computer');
      else if (wroteBy === 'nano') reasons.push('kept the summary Gemini Nano wrote on this device');
      const stats = `${n} ${n === 1 ? 'part' : 'parts'}, ${fmtChars(chars)} characters${wroteBy === 'nano' ? `, ${fmtSecs(nanoMs)} on Gemini Nano` : ''}`;
      const notes = [share < 100 ? `covers the first ${share}% of the page` : '', missing ? missingText(missing) : '', combined ? '' : NOT_COMBINED].filter(Boolean);
      const e = entry(true, `${page.title.slice(0, 80)}: summarised (${stats})${notes.map((x) => `; ${x}`).join('')}`);
      const saved: Saved = { at: t0, url, title: page.title, summary: gist.summary, keyPoints: gist.keyPoints, level: e.level, onDevice, shortened: share < 100, wroteBy };
      const history = [saved, ...historyOf(inst)].slice(0, HISTORY_MAX);
      return {
        entry: e,
        state: withLast({ ...inst.state, data: { ...inst.state.data, history } }, e),
        output: {
          url, title: page.title, byline: page.byline, date: page.date, lang: page.lang, summary: gist.summary,
          keyPoints: gist.keyPoints, onDevice, wroteBy, combined, parts: n, chars, nanoMs, share, missing,
        },
      };
    };

    /** Part summaries combined into one, in rounds while they don't fit one call; null when a combine fails. */
    async function combine(items: string[]): Promise<Gist | null> {
      for (let round = 1; ; round++) {
        say(round === 1 ? 'Combining…' : `Combining, round ${round}…`);
        // At least two per group, so every round shrinks the list (two still fit the device limit).
        const groups: string[][] = [];
        for (const it of items) {
          const g = groups.at(-1);
          if (g && (g.length < 2 || [...g, it].join('\n\n').length <= budget)) g.push(it); else groups.push([it]);
        }
        if (groups.length === 1) return onNano(steps.combine, withHead(groups[0]!.join('\n\n')), whole, final, 'combining');
        const next: string[] = [];
        for (const [k, g] of groups.entries()) {
          const out = g.length > 1 ? await onNano(steps.combine, withHead(g.join('\n\n')), whole, final, `combining, round ${round}`) : null;
          if (g.length > 1 && !out) return null;
          next.push(out ? render(`Section ${k + 1}`, out) : g[0]!);
        }
        items = next;
      }
    }

    async function onDevice(): Promise<Dev> {
      if (n === 1) {
        say('Summarising on Gemini Nano…');
        const text = withHead(parts[0]!);
        return { gist: await onNano(steps.gist, text, text, one, 'summary'), missing: 0, combined: true };
      }
      const gists: Gist[] = [];
      const digests: string[] = [];
      for (const [i, part] of parts.entries()) {
        say(`Part ${i + 1} of ${n} on Gemini Nano…`);
        // Checked against the part and the page's own title, byline and date, never the "Part i of n" label.
        const g = await onNano(PART_STEP, withHead(`Part ${i + 1} of ${n}\n\n${part}`), withHead(part), PART, `part ${i + 1}`);
        if (g) { gists.push(g); digests.push(render(`Part ${i + 1}`, g)); }
      }
      reasons.push(`Nano summarised ${digests.length} of ${n} parts`);
      if (!gists.length) return { gist: null, missing: n, combined: true };
      const joined = await combine(digests);
      if (joined) return { gist: joined, missing: n - gists.length, combined: true };
      // Every part summary already passed the checks: put them together in page order rather than lose them, at the
      // length the person chose when they chose one.
      reasons.push('combining failed, so code put the part summaries together in page order');
      const together = gists.map((g) => g.summary).join(' ');
      const gist = {
        summary: opts.size ? firstSentences(together, final.sentences) : together,
        keyPoints: [...new Set(gists.flatMap((g) => g.keyPoints))].slice(0, opts.size ? final.points[1] : MAX_POINTS),
      };
      return { gist, missing: n - gists.length, combined: false };
    }

    // A language Nano does not read, or one code cannot tell (the page declares none), never goes to Nano.
    const langs = deps.policy.deviceLanguages;
    const deviceLang = langs.includes(page.lang);
    let dev: Dev = { gist: null, missing: 0, combined: true };
    if (!deviceLang) {
      reasons.push(page.lang === 'unknown'
        ? `could not tell the page language; Gemini Nano reads only ${langs.join(', ')}`
        : `page language is ${page.lang} (${languageName(page.lang)}); Gemini Nano reads ${langs.join(', ')}`);
    } else if (!await deps.device.available()) reasons.push('Gemini Nano is not available');
    else dev = await onDevice();
    if (dev.gist && !dev.missing) return done({ ...dev, gist: dev.gist }, 'nano');

    // Nano could not (or may not) do all of it: the cloud, only with the person's OK on exactly this text. Without
    // it, an on-device summary that left a part out is still the result, and says so.
    const notSent = 'Not summarised, and nothing was sent';
    const stop = (reason: string, result: string): RunOutcome => {
      reasons.push(reason);
      return dev.gist ? done({ ...dev, gist: dev.gist }, 'nano') : fail(result);
    };
    const covered = share < 100 ? `the first ${share}% of the page` : 'the whole page';
    const why = !deviceLang
      ? page.lang === 'unknown'
        ? `Once could not tell which language this page is in, and Gemini Nano reads only ${langs.map(languageName).join(', ')}. Gemini in the cloud can summarise it.`
        : `This page looks like ${languageName(page.lang)}, which Gemini Nano does not read. Gemini in the cloud can summarise it.`
      : dev.gist
        ? `Gemini Nano could not summarise ${dev.missing} of the ${n} parts of this page so that the code checks passed (every number and quote must be on the page). Gemini in the cloud can summarise ${covered} in one go, from the text below.`
        : calls.L1
          ? 'Gemini Nano could not write a summary that passed the code checks in two tries (every number and quote must be on the page). Gemini in the cloud can try once.'
          : 'Gemini Nano is not available on this computer. Gemini in the cloud can summarise it.';
    // The person's standing choice for this automation (Settings, off by default) comes before any per-run ask.
    if (!inst.allowCloud) return stop('cloud help is off for this automation, so nothing was sent', `${notSent}: cloud help is off. To let the cloud try, turn on Allow cloud help in Settings.`);
    if (!deps.policy.cloudEnabled) return stop('cloud AI is turned off, so nothing was sent', `${notSent}: cloud AI is turned off.`);
    if (!deps.confirmCloud) return stop('this run cannot ask for your OK to use the cloud, so nothing was sent', `${notSent}.`);
    if (!await deps.cloud.available()) return stop('cloud AI is not available, so nothing was sent', `${notSent}: cloud AI is not available.`);
    const quota = quotaOf(deps);
    if (!await quota.allow('run', { installId: inst.id })) return stop('daily cloud limit reached, so nothing was sent', `${notSent}: the daily cloud limit is reached.`);
    const [step, limits] = n === 1 ? [steps.gist, one] : [steps.long, final];
    const p = buildPrompt(step, whole, { maxInputChars: whole.length });
    guard();
    say('Waiting for your OK to use the cloud…');
    reasons.push('asked for your OK to send the page text to Gemini in the cloud');
    if (!await deps.confirmCloud({ preview: p.userText, reason: why })) return stop('you chose not to send', `${notSent}: you chose not to send it.`);
    guard();
    calls.L2++;
    log.sent = p.userText;
    say('Gemini in the cloud is summarising…');
    const r = await ask(deps.cloud, step, p, whole, limits);
    await quota.spend('run', { installId: inst.id });
    if (r.ok) { reasons.push('cloud summarised; code checks passed'); return done({ gist: r.gist, missing: 0, combined: true }, 'cloud'); }
    return stop(r.model ? `cloud could not answer (${r.why})` : `cloud summary failed the code checks (${r.why})`, 'Could not write a summary that passed the checks.');
  } catch (e) {
    if (!(e instanceof Cancelled)) throw e;
    reasons.push('you cancelled, so it stopped before the next step');
    return fail('Stopped: you cancelled. Nothing more was read or sent.');
  }
}

/** The page text from one read of the page, or once more in a tab when the fetched page has no readable text yet. */
async function readArticle(deps: RunDeps, url: string, reasons: string[]): Promise<Article | { error: string } | null> {
  const fromPage = async (page: PageOk): Promise<Article | null> => {
    const loaded = await loadPage(deps, page);
    try { return extractArticle(loaded.doc); } finally { loaded.dispose(); }
  };
  const first = await fetchText(deps, url);
  if (!first.ok) { reasons.push(first.reason); return { error: `Could not read the page: ${first.reason}.` }; }
  const found = await fromPage(first);
  if (found) { reasons.push('code found the page text'); return found; }
  if (first.mode !== 'fetch' || !deps.renders?.(url)) { reasons.push('no readable text on the page'); return null; }
  reasons.push('no readable text as fetched (the page may fill it in with its own scripts)');
  const again = await fetchText(deps, url, 'render');
  if (!again.ok) { reasons.push(again.reason); return { error: `Could not read the page: ${again.reason}.` }; }
  if (again.mode === 'render') reasons.push(RENDER_REASON);
  const rendered = await fromPage(again);
  reasons.push(rendered ? 'code found the page text' : 'no readable text on the page');
  return rendered;
}
