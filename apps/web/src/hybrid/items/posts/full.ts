// A post's own page summarised in full: the same whole-page summariser as Summarise this page (read the page through
// the site bridge, code finds its text and splits it into parts, Gemini Nano summarises and combines, code checks
// every number and quote), at the length the person chose. The cloud only as that run allows it: with cloud help on
// and the person's OK on exactly what is sent; scheduled runs pass cloud help off.
import type { RunDeps } from '../../configure-price';
import type { InstallState, Install, LedgerEntry, LedgerLevel } from '../../storage';
import { SIZES, type Size } from '../article/checks';
import { runArticle, type RunOpts, type WroteBy } from '../article/run';

export const SUMS_MAX = 5;
export const STEP = 'summarise post';

// A type alias, not an interface, so it fits InstallState.data's JSON type.
export type PostSum = {
  at: number; link: string; title: string; summary: string; keyPoints: string[]; level: LedgerLevel; onDevice: boolean;
  wroteBy?: WroteBy;
};

const isStr = (v: unknown): v is string => typeof v === 'string';

/** Saved post summaries come back from localStorage: only well-formed ones with a web link are kept. */
export function readSums(v: unknown): PostSum[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((s: Partial<PostSum> | null): PostSum[] => (
    s && typeof s === 'object' && typeof s.at === 'number' && isStr(s.link) && /^https?:\/\//i.test(s.link) && isStr(s.title) &&
    isStr(s.summary) && Array.isArray(s.keyPoints) && s.keyPoints.every(isStr) && typeof s.onDevice === 'boolean' &&
    (s.level === 'L0' || s.level === 'L1' || s.level === 'L2')
      ? [{
        at: s.at, link: s.link, title: s.title, summary: s.summary, keyPoints: s.keyPoints, level: s.level, onDevice: s.onDevice,
        ...((s.wroteBy === 'nano' || s.wroteBy === 'cloud') && { wroteBy: s.wroteBy }),
      }]
      : [])).slice(0, SUMS_MAX);
}

/** `fresh` first, then the older ones for other posts, up to SUMS_MAX. */
export const withSums = (old: PostSum[], fresh: PostSum[]): PostSum[] =>
  [...fresh, ...old.filter((s) => !fresh.some((f) => f.link === s.link))].slice(0, SUMS_MAX);

/**
 * A run's state saved over the install as it is now: a summary the card made while the run was in flight is kept
 * with the run's own, the newest per post first, up to SUMS_MAX.
 */
export function keepSums(now: InstallState, run: InstallState): InstallState {
  const mine = readSums(now.data?.sums);
  if (!mine.length) return run;
  const all = [...readSums(run.data?.sums), ...mine].sort((a, b) => b.at - a.at);
  const sums = all.filter((s, i) => all.findIndex((t) => t.link === s.link) === i).slice(0, SUMS_MAX);
  return { ...run, data: { ...run.data, sums } };
}

/** The install's state with `sum` saved; everything else in it as it is now. */
export function savedState(state: InstallState, sum: PostSum): InstallState {
  const data = state.data ?? {};
  return { ...state, data: { ...data, sums: withSums(readSums(data.sums), [sum]) } };
}

export async function summarisePost(
  deps: RunDeps, inst: Install, post: { title: string; link: string }, size: Size, opts: Omit<RunOpts, 'size'> = {},
): Promise<{ entry: LedgerEntry; sum?: PostSum }> {
  const r = await runArticle(deps, inst, post.link, { ...opts, size: SIZES[size] });
  const entry: LedgerEntry = { ...r.entry, step: STEP, result: r.entry.ok ? r.entry.result : `${post.title.slice(0, 80)}: ${r.entry.result}` };
  const o = r.output as { summary?: unknown; keyPoints?: unknown; onDevice?: unknown; wroteBy?: unknown } | undefined;
  if (!entry.ok || !o) return { entry };
  const [sum] = readSums([{ at: entry.at, link: post.link, title: post.title, summary: o.summary, keyPoints: o.keyPoints, level: entry.level, onDevice: o.onDevice, wroteBy: o.wroteBy }]);
  return sum ? { entry, sum } : { entry };
}
