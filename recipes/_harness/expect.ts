// Checks a case's `expected` against a finished run.
//   "<stepId>.<path>": value   the step's output at that path (a skipped step's output is null)
//   "$status"                  run status (default expectation: "ok")
//   "$notifications" "$inbox" "$downloads" "$copied" "$shown"   how many of each the host received
//   "$aiCalls"                 model calls in the run (device + cloud)
// A value may be { "anyOf": [...] }. Numbers match within 0.005 (the verifier's tolerance).
import { NUMBER_TOLERANCE } from '@once/ai';
import type { RunResult } from '@once/runtime';
import type { FakeHost } from '@once/runtime/testing/fake-host';
import { isPlainObject, type Json } from '@once/spec';
import type { Expected } from './reply';

export interface Observed { result: RunResult; host: FakeHost }

export const META_KEYS = ['$status', '$notifications', '$inbox', '$downloads', '$copied', '$shown', '$aiCalls'] as const;

function meta(key: string, o: Observed): Json | undefined {
  switch (key) {
    case '$status': return o.result.status;
    case '$notifications': return o.host.notifications.length;
    case '$inbox': return o.host.inboxItems.length;
    case '$downloads': return o.host.downloads.length;
    case '$copied': return o.host.clipboard.length;
    case '$shown': return o.host.shown.length;
    case '$aiCalls': return o.result.calls.L1 + o.result.calls.L2;
    default: return undefined;
  }
}

/** The value at a dotted path in the run's outputs; null when any part is missing. */
export function outputAt(outputs: Record<string, Json>, key: string): Json {
  let cur: Json | undefined = outputs;
  for (const seg of key.split('.')) {
    if (Array.isArray(cur) && /^\d+$/.test(seg)) cur = cur[Number(seg)];
    else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) cur = cur[seg];
    else return null;
  }
  return cur ?? null;
}

export function same(a: Json, b: Json): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= NUMBER_TOLERANCE;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]!));
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && same(a[k]!, b[k]!));
  }
  return a === b;
}

const options = (v: Json): Json[] => (isPlainObject(v) && Array.isArray(v.anyOf) && Object.keys(v).length === 1 ? v.anyOf : [v]);

/** Every expected value the run did not produce, as readable lines (empty when the case passes). */
export function mismatches(expected: Expected | undefined, o: Observed): string[] {
  const all: Record<string, Json> = { $status: 'ok', ...(expected as Record<string, Json> | undefined) };
  const out: string[] = [];
  for (const [key, want] of Object.entries(all)) {
    let got: Json;
    if (key.startsWith('$')) {
      const m = meta(key, o);
      if (m === undefined) { out.push(`${key}: unknown expected key`); continue; }
      got = m;
    } else {
      got = outputAt(o.result.outputs, key);
    }
    if (!options(want).some((w) => same(got, w))) out.push(`${key}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
  if (out.length && o.result.error) out.push(`(run error: ${o.result.error.code} ${o.result.error.message})`);
  return out;
}
