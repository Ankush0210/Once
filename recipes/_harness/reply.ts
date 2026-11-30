// Scripted model replies for a test case (TESTING §5 "FakeAIClient scripted from the case's expected output").
// An AI step's reply is: a schema-valid default, then the recipe's `fill` for free text, then every expected
// value under that step's id (`"<stepId>.<field>": value`; `{ anyOf }` uses its first option).
import { isPlainObject, type AIStep, type Json, type OutSchema, type TestCase } from '@once/spec';

export type Expected = NonNullable<TestCase['expected']>;
export type Fill = (step: AIStep, tc: TestCase, page: { text: string }) => Record<string, Json> | undefined;

/** The first line of the page with some substance, cut to `max`: grounded in the source by construction. */
export function sentenceOf(text: string, max = 160): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => l.length >= 20) ?? lines[0] ?? 'No text.';
  return line.slice(0, max);
}

/** A value that passes the OutSchema check, built from the page text where text is needed. */
export function defaultFor(s: OutSchema, text: string): Json {
  switch (s.type) {
    case 'string':
      if (s.enum?.length) return s.enum[0]!;
      if (s.format === 'date') return '2026-01-01';
      if (s.format === 'url') return 'https://example.org/';
      if (s.format === 'email') return 'someone@example.org';
      return sentenceOf(text, s.maxLength ?? 160);
    case 'number': return s.min ?? 0;
    case 'boolean': return false;
    case 'array': return s.items.type === 'string' && !s.items.enum ? [sentenceOf(text, s.items.maxLength ?? 160)] : [];
    case 'object': return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, defaultFor(v, text)]));
  }
}

/** `{ anyOf: [a, …] }` → a; anything else as is. */
export const firstOption = (v: Json): Json => (isPlainObject(v) && Array.isArray(v.anyOf) && Object.keys(v).length === 1 ? v.anyOf[0]! : v);

function setPath(target: Record<string, Json>, path: string[], value: Json): void {
  let cur: Record<string, Json> = target;
  for (const seg of path.slice(0, -1)) {
    const next = cur[seg];
    if (!isPlainObject(next)) cur[seg] = {};
    cur = cur[seg] as Record<string, Json>;
  }
  cur[path.at(-1)!] = value;
}

/** The reply a fake model gives for `step` in this case. */
export function replyFor(step: AIStep, tc: TestCase, page: { text: string }, fill?: Fill): Json {
  const base = defaultFor(step.output, page.text);
  if (!isPlainObject(base)) {
    const own = tc.expected?.[step.id];
    return own === undefined ? base : firstOption(own);
  }
  const out: Record<string, Json> = { ...base, ...fill?.(step, tc, page) };
  for (const [key, v] of Object.entries(tc.expected ?? {})) {
    const value = firstOption(v as Json);
    if (key === step.id && isPlainObject(value)) Object.assign(out, value);
    else if (key.startsWith(`${step.id}.`)) setPath(out, key.slice(step.id.length + 1).split('.'), value);
  }
  return out;
}
