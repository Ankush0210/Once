import { isPlainObject, type AIStep, type Check, type OutSchema } from '@once/spec';
import { isLang } from './lang';
import { groundDate, groundNumber, groundString, ISO_DATE, normText, NUMBER_TOLERANCE } from './normalize';

export interface Failure { check: string; field?: string; detail: string }
export interface Verdict { pass: boolean; failures: Failure[] }

export interface VerifyOpts {
  /** A second device answer for `agree` checks. Without it, `agree` checks are skipped (the router decides when to pay for one). */
  second?: unknown;
}

export interface Verifier { verify(output: unknown, step: AIStep, source: string, opts?: VerifyOpts): Verdict }

const verdict = (failures: Failure[]): Verdict => ({ pass: failures.length === 0, failures });

/**
 * LLD §6: JSON parse, then OutSchema, then the declared checks in order. `output` is the client's parsed
 * `json` (undefined when the reply was not JSON). Checks run only on output that fits the schema.
 */
export function verify(output: unknown, step: AIStep, source: string, opts: VerifyOpts = {}): Verdict {
  if (output === undefined) return verdict([{ check: 'json', detail: 'reply is not valid JSON' }]);
  const schema = schemaFailures(output, step.output, '');
  if (schema.length) return verdict(schema);
  return verdict(step.checks.flatMap((c) => runCheck(c, output, source, opts)));
}

export const verifier: Verifier = { verify };

// ---- Field paths: dots, `*` matches every array element ----

export interface Picked { path: string; value: unknown }

export function select(value: unknown, path: string): Picked[] {
  let at: Picked[] = [{ path: '', value }];
  for (const seg of path.split('.')) {
    at = at.flatMap(({ path: p, value: v }): Picked[] => {
      const here = p ? `${p}.${seg}` : seg;
      if (seg === '*') return Array.isArray(v) ? v.map((x, i) => ({ path: p ? `${p}.${i}` : String(i), value: x })) : [{ path: here, value: undefined }];
      if (Array.isArray(v) && /^\d+$/.test(seg)) return [{ path: here, value: v[Number(seg)] }];
      return [{ path: here, value: isPlainObject(v) && Object.hasOwn(v, seg) ? v[seg] : undefined }];
    });
  }
  return at;
}

// ---- OutSchema validation (check 'schema') ----

const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
function isUrl(s: string): boolean {
  try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; }
}
function isDate(s: string): boolean {
  const d = new Date(`${s}T00:00:00Z`);
  return ISO_DATE.test(s) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function schemaFailures(v: unknown, s: OutSchema, path: string): Failure[] {
  const fail = (detail: string): Failure[] => [{ check: 'schema', ...(path && { field: path }), detail }];
  switch (s.type) {
    case 'string': {
      if (typeof v !== 'string') return fail(`expected a string, got ${kindOf(v)}`);
      if (s.enum && !s.enum.includes(v)) return fail(`"${clip(v)}" is not one of ${s.enum.join(', ')}`);
      if (s.maxLength !== undefined && v.length > s.maxLength) return fail(`longer than ${s.maxLength} chars`);
      if (s.format === 'date' && !isDate(v)) return fail(`"${clip(v)}" is not a YYYY-MM-DD date`);
      if (s.format === 'url' && !isUrl(v)) return fail(`"${clip(v)}" is not an http(s) URL`);
      if (s.format === 'email' && !isEmail(v)) return fail(`"${clip(v)}" is not an email address`);
      return [];
    }
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) return fail(`expected a number, got ${kindOf(v)}`);
      if (s.min !== undefined && v < s.min) return fail(`${v} is below ${s.min}`);
      if (s.max !== undefined && v > s.max) return fail(`${v} is above ${s.max}`);
      return [];
    case 'boolean':
      return typeof v === 'boolean' ? [] : fail(`expected a boolean, got ${kindOf(v)}`);
    case 'array':
      if (!Array.isArray(v)) return fail(`expected an array, got ${kindOf(v)}`);
      if (s.maxItems !== undefined && v.length > s.maxItems) return fail(`more than ${s.maxItems} items`);
      return v.flatMap((x, i) => schemaFailures(x, s.items, join(path, String(i))));
    case 'object': {
      if (!isPlainObject(v)) return fail(`expected an object, got ${kindOf(v)}`);
      const out: Failure[] = [];
      for (const k of Object.keys(v)) {
        if (!Object.hasOwn(s.properties, k)) out.push({ check: 'schema', field: join(path, k), detail: 'unexpected property' });
      }
      for (const [k, sub] of Object.entries(s.properties)) {
        const x = v[k];
        // The prompt says "if a value is missing use null": optional properties may be null or absent.
        if (x === undefined || x === null) {
          if (s.required?.includes(k)) out.push({ check: 'schema', field: join(path, k), detail: 'required property is missing' });
          continue;
        }
        out.push(...schemaFailures(x, sub, join(path, k)));
      }
      return out;
    }
  }
}

const join = (a: string, b: string) => (a ? `${a}.${b}` : b);
const kindOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const clip = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);

// ---- Declared checks ----

const isEmpty = (v: unknown) =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
const present = (picked: Picked[]) => picked.filter((p) => p.value !== undefined && p.value !== null);

function runCheck(c: Check, out: unknown, source: string, opts: VerifyOpts): Failure[] {
  const f = (field: string, detail: string): Failure => ({ check: c.type, field, detail });
  switch (c.type) {
    case 'required':
      return c.fields.flatMap((field) => select(out, field).filter((p) => isEmpty(p.value)).map((p) => f(p.path, 'missing or empty')));
    case 'grounded':
      return c.fields.flatMap((field) => present(select(out, field))
        .filter((p) => !grounded(p.value, source))
        .map((p) => f(p.path, `${preview(p.value)} is not in the source text`)));
    case 'enum':
      return present(select(out, c.field)).filter((p) => !c.values.includes(String(p.value)))
        .map((p) => f(p.path, `${preview(p.value)} is not one of ${c.values.join(', ')}`));
    case 'length':
      return present(select(out, c.field)).flatMap((p) => {
        const n = Array.isArray(p.value) ? p.value.length : String(p.value).length;
        if (c.min !== undefined && n < c.min) return [f(p.path, `length ${n} is below ${c.min}`)];
        if (c.max !== undefined && n > c.max) return [f(p.path, `length ${n} is above ${c.max}`)];
        return [];
      });
    case 'pattern': {
      let re: RegExp;
      // The validator only lets safe patterns through (safeRegex); a bad one still must not throw here.
      try { re = new RegExp(c.regex); } catch { return [f(c.field, 'pattern does not compile')]; }
      return present(select(out, c.field)).filter((p) => !re.test(String(p.value)))
        .map((p) => f(p.path, `${preview(p.value)} does not match the pattern`));
    }
    case 'agree': {
      if (opts.second === undefined) return [];
      return c.fields.flatMap((field) => {
        const a = select(out, field);
        const b = select(opts.second, field);
        const same = a.length === b.length && a.every((p, i) => sameValue(p.value, b[i]!.value));
        return same ? [] : [f(field, 'the second run gave a different answer')];
      });
    }
    case 'not_equal_input': {
      const src = normText(source);
      return present(select(out, c.field)).filter((p) => normText(String(p.value)) === src)
        .map((p) => f(p.path, 'output repeats the input unchanged'));
    }
    case 'language':
      return present(select(out, c.field)).filter((p) => typeof p.value === 'string' && !isLang(p.value, c.lang))
        .map((p) => f(p.path, `text is not in language "${c.lang}"`));
  }
}

/** Strings, numbers and ISO dates are grounded; booleans and nulls have nothing to ground; containers ground every leaf. */
function grounded(v: unknown, source: string): boolean {
  if (typeof v === 'number') return groundNumber(v, source);
  if (typeof v === 'string') {
    if (ISO_DATE.test(v) && groundDate(v, source)) return true;
    // A number the model returned as a string may be formatted differently from the source.
    if (/^-?\d+(?:\.\d+)?$/.test(v) && groundNumber(Number(v), source)) return true;
    return groundString(v, source);
  }
  if (Array.isArray(v)) return v.every((x) => grounded(x, source));
  if (isPlainObject(v)) return Object.values(v).every((x) => grounded(x, source));
  return true;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= NUMBER_TOLERANCE;
  if (typeof a === 'string' && typeof b === 'string') return normText(a) === normText(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((k) => sameValue(a[k], b[k]));
  }
  return a === b;
}

const preview = (v: unknown) => clip(typeof v === 'string' ? `"${v}"` : JSON.stringify(v) ?? String(v));
