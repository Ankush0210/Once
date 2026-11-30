import { catalogEntry } from './catalog';
import { subStepsOf, type ActStep, type ActSubStep, type Recipe, type Risk, type Step } from './recipe';

/** Whole words, case-insensitive (LLD §3.3). Runtime detection matches these against an element's name or text. */
export const COMMIT_WORDS = [
  'buy', 'pay', 'purchase', 'order', 'place order', 'checkout', 'send', 'submit', 'post', 'publish', 'delete',
  'remove', 'transfer', 'confirm', 'book', 'subscribe', 'unsubscribe', 'sign', 'cancel',
] as const;

const MAX_EXTRA_WORDS = 100;
const WORD = /^[\p{L}\p{N}][\p{L}\p{N}' -]{0,39}$/u;

/**
 * The commit-word list in use: the compiled §3.3 list plus any extra words (Remote Config
 * `commit_words`). Extra words can only add to the list, never remove a compiled word, so a bad
 * config can't make a commit look safe. Entries that aren't plain words or phrases are ignored.
 */
export function commitWords(extra: readonly unknown[] = []): string[] {
  const added = extra.slice(0, MAX_EXTRA_WORDS)
    .map((w) => (typeof w === 'string' ? w.trim().toLowerCase().replace(/\s+/g, ' ') : ''))
    .filter((w) => WORD.test(w));
  return [...new Set<string>([...COMMIT_WORDS, ...added])];
}

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
const toRegex = (words: readonly string[]) => new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:${[...words].sort((a, b) => b.length - a.length).map(escape).join('|')})(?![\\p{L}\\p{N}_])`,
  'iu',
);

const DEFAULT_RE = toRegex(COMMIT_WORDS);
let cached: { key: string; re: RegExp } | undefined;

/**
 * Whole-word, case-insensitive match against the commit words. Callers pass `policy().commitWords`
 * (Remote Config `commit_words`) as `extra`; without it only the compiled words are used.
 */
export function hasCommitWord(text: string, extra?: readonly unknown[]): boolean {
  if (!extra?.length) return DEFAULT_RE.test(text);
  const words = commitWords(extra);
  const key = words.join('\n');
  if (cached?.key !== key) cached = { key, re: toRegex(words) };
  return cached.re.test(text);
}

const RANK: Record<Risk, number> = { read: 0, interact: 1, commit: 2 };

export function maxRisk(...risks: (Risk | undefined)[]): Risk {
  return risks.reduce<Risk>((m, r) => (r && RANK[r] > RANK[m] ? r : m), 'read');
}

/**
 * Risk known before running: max of the catalog default, `step.risk` and `commit` when the target is
 * marked commit; for `act.sequence`, the max over its sub-steps. Unknown kinds are treated as commit.
 * Run-time detection (commit words, form submit, card/password forms) can only raise this further.
 */
export function staticRisk(step: ActStep | ActSubStep, recipe: Pick<Recipe, 'targets'>): Risk {
  const entry = catalogEntry(step.kind);
  if (!entry || entry.family !== 'act') return 'commit';
  const targetCommit = step.target !== undefined && recipe.targets?.[step.target]?.commit === true;
  const children = step.kind === 'act.sequence' ? subStepsOf(step as Step).map((s) => staticRisk(s, recipe)) : [];
  return maxRisk(entry.risk, step.risk, targetCommit ? 'commit' : undefined, ...children);
}

/** A code step whose catalog entry is a side effect (needs confirm; never in background). Unknown kinds count as side effects. */
export function isSideEffect(step: Pick<Step, 'kind'>): boolean {
  return catalogEntry(step.kind)?.sideEffect ?? true;
}
