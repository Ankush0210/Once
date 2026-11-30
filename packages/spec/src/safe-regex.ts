import { err, ok, type Result } from './errors';

export const MAX_REGEX_LENGTH = 200;

/** A quantifier at `i`: its length (including a lazy `?`) and whether it can repeat more than once. */
function readQuantifier(p: string, i: number): { len: number; repeats: boolean } | null {
  const c = p[i];
  let len = 0;
  let repeats = false;
  if (c === '*' || c === '+') [len, repeats] = [1, true];
  else if (c === '?') [len, repeats] = [1, false];
  else if (c === '{') {
    const m = /^\{(\d+)(,(\d*))?\}/.exec(p.slice(i));
    if (!m) return null;
    const max = m[2] === undefined ? Number(m[1]) : m[3] === '' ? Infinity : Number(m[3]);
    [len, repeats] = [m[0].length, max > 1];
  } else return null;
  if (p[i + len] === '?') len++;
  return { len, repeats };
}

/** Finds backreferences and a repeating quantifier applied to a group that already repeats (e.g. `(a+)+`). */
function findProblem(p: string): string | null {
  const stack = [{ repeats: false }];
  let closed: { repeats: boolean } | null = null; // the group that ended right before `i`
  let i = 0;
  while (i < p.length) {
    const c = p[i];
    const top = stack[stack.length - 1]!;
    if (c === '\\') {
      const n = p[i + 1] ?? '';
      if (/[1-9]/.test(n) || (n === 'k' && p[i + 2] === '<')) return 'backreferences are not allowed';
      i += 2;
      closed = null;
      continue;
    }
    if (c === '[') {
      let j = i + 1;
      if (p[j] === '^') j++;
      if (p[j] === ']') j++;
      while (j < p.length && p[j] !== ']') j += p[j] === '\\' ? 2 : 1;
      i = j + 1;
      closed = null;
      continue;
    }
    if (c === '(') {
      stack.push({ repeats: false });
      i++;
      closed = null;
      continue;
    }
    if (c === ')') {
      const g = stack.length > 1 ? stack.pop()! : { repeats: false };
      stack[stack.length - 1]!.repeats ||= g.repeats;
      closed = g;
      i++;
      continue;
    }
    const q = readQuantifier(p, i);
    if (q) {
      if (q.repeats && closed?.repeats) return 'nested quantifiers are not allowed (ReDoS risk)';
      if (q.repeats) top.repeats = true;
      i += q.len;
    } else i++;
    closed = null;
  }
  return null;
}

/**
 * Compiles an untrusted pattern only if it passes a simple ReDoS guard (LLD §3.4 rule 14):
 * ≤ 200 chars, compiles, no backreferences, no nested quantifiers.
 */
export function safeRegex(pattern: string, flags = ''): Result<RegExp, string> {
  if (pattern.length > MAX_REGEX_LENGTH) return err(`pattern is longer than ${MAX_REGEX_LENGTH} chars`);
  let re: RegExp;
  try {
    re = new RegExp(pattern, flags);
  } catch (e) {
    return err(`pattern does not compile: ${(e as Error).message}`);
  }
  const problem = findProblem(pattern);
  return problem ? err(problem) : ok(re);
}
