import { err, ok, type Result } from './errors';
import type { Json } from './json';

/** `{{path | filter:arg | filter}}` templates (LLD §2.3). Pure: no evaluation beyond path lookup and fixed filters. */

export const FILTERS = { trim: 'int', json: 'none', lines: 'int', lower: 'none', number: 'none' } as const;
export type FilterName = keyof typeof FILTERS;
export const TEMPLATE_ROOTS = ['inputs', 'steps', 'item', 'index', 'trigger', 'run'] as const;
export type TemplateRoot = (typeof TEMPLATE_ROOTS)[number];

export interface TemplateExpr { raw: string; path: string[]; filters: { name: FilterName; arg?: number }[] }
export type TemplatePart = string | TemplateExpr;
export interface TemplateRef {
  raw: string;
  root: TemplateRoot;
  /** The input key or step id, for `inputs.*` and `steps.*`. */
  key?: string;
  path: string[];
}

const SEGMENT = /^(?:[A-Za-z_][A-Za-z0-9_]*|\d+)$/;
const MAX_FILTER_ARG = 100_000;

function checkPath(path: string[]): string | null {
  if (path.some((s) => !SEGMENT.test(s))) return 'bad path';
  const [root, ...rest] = path;
  switch (root) {
    case 'inputs': case 'steps': return rest.length ? null : `${root} needs a name`;
    case 'item': return null;
    case 'index': return rest.length ? 'index has no fields' : null;
    case 'trigger': return rest.length === 1 && rest[0] === 'url' ? null : 'only trigger.url is allowed';
    case 'run': return rest.length === 1 && (rest[0] === 'now' || rest[0] === 'id') ? null : 'only run.now and run.id are allowed';
    default: return `unknown root "${root}"`;
  }
}

function parseExpr(body: string): TemplateExpr | string {
  const [pathText = '', ...filterTexts] = body.split('|').map((s) => s.trim());
  const path = pathText.split('.');
  const pathError = checkPath(path);
  if (pathError) return `{{${body}}}: ${pathError}`;
  const filters: TemplateExpr['filters'] = [];
  for (const f of filterTexts) {
    const m = /^([a-z]+)(?::(\d+))?$/.exec(f);
    const name = m?.[1];
    if (!m || !name || !Object.hasOwn(FILTERS, name)) return `{{${body}}}: unknown filter "${f}"`;
    const needsArg = FILTERS[name as FilterName] === 'int';
    if (needsArg !== (m[2] !== undefined)) return `{{${body}}}: filter "${name}" ${needsArg ? 'needs a number' : 'takes no argument'}`;
    const arg = m[2] === undefined ? undefined : Number(m[2]);
    if (arg !== undefined && (arg < 1 || arg > MAX_FILTER_ARG)) return `{{${body}}}: filter "${name}" argument must be 1..${MAX_FILTER_ARG}`;
    filters.push(arg === undefined ? { name: name as FilterName } : { name: name as FilterName, arg });
  }
  return { raw: `{{${body}}}`, path, filters };
}

/** Splits a template into literal text and expressions; errors list every bad expression. */
export function parseTemplate(t: string): Result<TemplatePart[], string[]> {
  const parts: TemplatePart[] = [];
  const errors: string[] = [];
  let i = 0;
  while (i < t.length) {
    const open = t.indexOf('{{', i);
    if (open < 0) { parts.push(t.slice(i)); break; }
    if (open > i) parts.push(t.slice(i, open));
    const close = t.indexOf('}}', open + 2);
    if (close < 0) { errors.push(`unclosed "{{" at ${open}`); break; }
    const body = t.slice(open + 2, close);
    if (body.includes('{{')) { errors.push(`nested "{{" at ${open}`); break; }
    const e = parseExpr(body.trim());
    if (typeof e === 'string') errors.push(e); else parts.push(e);
    i = close + 2;
  }
  return errors.length ? err(errors) : ok(parts);
}

export const isTemplate = (s: string): boolean => s.includes('{{');

/** References in a template ([] when it doesn't parse; use parseTemplate for the errors). */
export function refsOf(t: string): TemplateRef[] {
  const r = parseTemplate(t);
  if (!r.ok) return [];
  return r.value.filter((p): p is TemplateExpr => typeof p !== 'string').map(({ raw, path }) => {
    const root = path[0] as TemplateRoot;
    const key = root === 'inputs' || root === 'steps' ? path[1] : undefined;
    return key === undefined ? { raw, root, path } : { raw, root, key, path };
  });
}

/** Truthy means not null, '', false, 0 or [] (undefined counts as null). */
export const truthy = (v: Json | undefined): boolean =>
  !(v === undefined || v === null || v === '' || v === false || v === 0 || (Array.isArray(v) && v.length === 0));

export interface TemplateScope {
  inputs?: Record<string, Json>;
  steps?: Record<string, Json>;
  item?: Json;
  index?: number;
  trigger?: { url?: string };
  run?: { now: number; id: string };
}
export interface Resolved { value: Json; warnings: string[] }

export const toText = (v: Json): string =>
  typeof v === 'string' ? v : v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);

function lookup(scope: TemplateScope, path: string[]): Json | undefined {
  let cur: unknown = scope[path[0] as TemplateRoot];
  for (const seg of path.slice(1)) {
    if (Array.isArray(cur) && /^\d+$/.test(seg)) cur = cur[Number(seg)];
    else if (cur !== null && typeof cur === 'object' && !Array.isArray(cur) && Object.hasOwn(cur, seg)) cur = (cur as Record<string, unknown>)[seg];
    else return undefined;
  }
  return cur as Json | undefined;
}

function applyFilter(v: Json, f: TemplateExpr['filters'][number], warnings: string[], raw: string): Json {
  switch (f.name) {
    case 'trim': return toText(v).slice(0, f.arg);
    case 'json': return JSON.stringify(v);
    case 'lines': return toText(v).split('\n').slice(0, f.arg).join('\n');
    case 'lower': return toText(v).toLowerCase();
    case 'number': {
      if (typeof v === 'number') return v;
      const m = /-?\d+(?:\.\d+)?/.exec(toText(v).replace(/(\d)[,\s](?=\d{3}\b)/g, '$1'));
      if (m) return Number(m[0]);
      warnings.push(`not a number: ${raw}`);
      return null;
    }
  }
}

function evalExpr(e: TemplateExpr, scope: TemplateScope, warnings: string[]): Json | undefined {
  const v = lookup(scope, e.path);
  if (v === undefined) {
    warnings.push(`missing value: ${e.raw}`);
    return undefined;
  }
  return e.filters.reduce<Json>((acc, f) => applyFilter(acc, f, warnings, e.raw), v);
}

/**
 * Resolves a template. In 'param' mode a template that is exactly one expression keeps the value's type
 * (arrays for forEach, numbers for compare) and a missing value is null; otherwise the result is a string
 * and missing values are ''. Every missing value adds a warning for the ledger.
 */
export function resolve(template: string, scope: TemplateScope, mode: 'string' | 'param' = 'string'): Resolved {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return { value: mode === 'param' ? null : '', warnings: parsed.error.map((e) => `invalid template: ${e}`) };
  const warnings: string[] = [];
  const [only] = parsed.value;
  if (mode === 'param' && parsed.value.length === 1 && only !== undefined && typeof only !== 'string') {
    return { value: evalExpr(only, scope, warnings) ?? null, warnings };
  }
  const text = parsed.value.map((p) => (typeof p === 'string' ? p : toText(evalExpr(p, scope, warnings) ?? ''))).join('');
  return { value: text, warnings };
}

/** Resolves every string inside step params ('param' mode); keys are never templated. */
export function resolveParams(params: Json, scope: TemplateScope): Resolved {
  const warnings: string[] = [];
  const walk = (v: Json): Json => {
    if (typeof v === 'string') {
      const r = resolve(v, scope, 'param');
      warnings.push(...r.warnings);
      return r.value;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { value: walk(params), warnings };
}
