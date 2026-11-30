import { subStepsOf, type Recipe } from './recipe';

/** Top-level fields that don't change what a recipe does (LLD §3.5). */
const EXCLUDED = new Set(['version', 'author']);

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const keys = Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** Keys sorted recursively, no whitespace, top-level `version` and `author` excluded. */
export function canonicalJson(recipe: object): string {
  return canonical(Object.fromEntries(Object.entries(recipe).filter(([k]) => !EXCLUDED.has(k))));
}

/** SHA-256 hex via WebCrypto, which is the same implementation surface in browsers and Node 20+. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const contentHash = (recipe: object): Promise<string> => sha256Hex(canonicalJson(recipe));

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'from', 'by', 'with', 'as', 'is',
  'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that', 'these', 'those', 'if', 'then', 'so', 'into',
  'than', 'there', 'their', 'them', 'they', 'you', 'your', 'i', 'me', 'my', 'we', 'our', 'do', 'does',
]);

/** Lowercase, punctuation stripped, stop words removed, whitespace collapsed. */
export function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter((w) => w && !STOP_WORDS.has(w)).join(' ');
}

/** Near-duplicate key: step kinds (incl. sub-steps), normalized instructions and normalized target descriptions. */
export function structureHash(recipe: Pick<Recipe, 'steps' | 'targets'>): Promise<string> {
  const steps = recipe.steps.map((s) => ({
    kind: s.kind,
    instruction: 'instruction' in s ? normalizeText(s.instruction) : '',
    sub: subStepsOf(s).map((x) => x.kind),
  }));
  const targets = Object.values(recipe.targets ?? {}).map((t) => normalizeText(t.description)).sort();
  return sha256Hex(canonical({ steps, targets }));
}
