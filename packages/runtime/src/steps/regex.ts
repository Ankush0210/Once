import { safeRegex } from '@once/spec';
import type { StepHandler } from '../context';
import { done, fail, text } from './util';

export const MAX_MATCHES = 100;

/** code.regex: every match (the first capture group when the pattern has one), at most 100. Pattern passes safeRegex. */
export const regex: StepHandler = async (p) => {
  const flags = text(p, 'flags');
  if (!/^[imsu]{0,4}$/.test(flags)) return fail(`bad regex flags "${flags}"`);
  const re = safeRegex(text(p, 'pattern'), `${flags}g`);
  if (!re.ok) return fail(`unsafe regex: ${re.error}`);
  const matches: string[] = [];
  for (const m of text(p, 'text').matchAll(re.value)) {
    matches.push(m.length > 1 ? (m[1] ?? '') : m[0]);
    if (matches.length >= MAX_MATCHES) break;
  }
  return done({ matches });
};
