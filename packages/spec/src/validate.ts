import { catalogEntry, isKnownKind, type CatalogEntry } from './catalog';
import { err, ok, type Result } from './errors';
import type { Json } from './json';
import type { OutSchema } from './outschema';
import type { Permission } from './permissions';
import { isAIStep, RecipeSchema, subStepsOf, type ActStep, type ActSubStep, type AIStep, type Recipe, type Step } from './recipe';
import { staticRisk } from './risk';
import { safeRegex } from './safe-regex';
import { parseTemplate, refsOf, type TemplateExpr, type TemplateRef } from './template';

/** LLD §3.4. `rule` is the rule number 1..14. */
export interface Issue { rule: number; path: string; message: string }

export interface ValidateContext {
  /** Remote Config `minScheduleMinutes` (default 15). */
  minScheduleMinutes?: number;
  /** Eval and test builds only: allow localhost and loopback hosts, over http or https. */
  allowLocalhost?: boolean;
}

export const DEFAULT_MIN_SCHEDULE_MINUTES = 15;

type Add = (rule: number, path: string, message: string) => void;

/** A top-level step or an `act.sequence` sub-step, with what rules need to know about its position. */
interface Unit {
  step: Step | ActSubStep;
  path: string;
  /** Index of the top-level step (the parent, for sub-steps). */
  index: number;
  sub: boolean;
  /** `{{item}}` and `{{index}}` are bound (the step or its parent sequence has forEach). */
  inLoop: boolean;
}

interface Ctx {
  r: Recipe;
  units: Unit[];
  stepIndex: Map<string, number>;
  add: Add;
  allowLocalhost: boolean;
}

const TEMPLATE_EXPR = /\{\{[^}]*\}\}/g;

function unitsOf(r: Recipe): Unit[] {
  return r.steps.flatMap((step, index) => [
    { step, path: `steps.${index}`, index, sub: false, inLoop: step.forEach !== undefined },
    ...subStepsOf(step).map((s, j) => ({ step: s, path: `steps.${index}.with.steps.${j}`, index, sub: true, inLoop: step.forEach !== undefined })),
  ]);
}

/** Catalog entry of a unit, or undefined when unknown (rule 4) or a non-act sub-step (rule 12). */
function entryOf(u: Unit): CatalogEntry | undefined {
  const e = catalogEntry(u.step.kind);
  return u.sub && e?.family !== 'act' ? undefined : e;
}

const isAI = (s: Step | ActSubStep): s is AIStep => 'instruction' in s;
const isAct = (s: Step | ActSubStep) => s.kind.startsWith('act.');

/** Every string inside `v`, with its dot path. */
function stringsIn(v: Json | undefined, path: string, out: { path: string; text: string }[] = []) {
  if (typeof v === 'string') out.push({ path, text: v });
  else if (Array.isArray(v)) v.forEach((x, i) => stringsIn(x, `${path}.${i}`, out));
  else if (v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) stringsIn(x, `${path}.${k}`, out);
  return out;
}

/** Templated fields of a unit. `forEach` is flagged because item/index inside it is nesting (rule 12). */
function templatesOf(u: Unit): { path: string; text: string; forEach?: boolean }[] {
  const s = u.step;
  const out: { path: string; text: string; forEach?: boolean }[] = [];
  if (isAI(s)) {
    out.push({ path: `${u.path}.input`, text: s.input });
    if (s.image !== undefined) out.push({ path: `${u.path}.image`, text: s.image });
    if (s.compile) out.push({ path: `${u.path}.compile.source`, text: s.compile.source });
  } else {
    const params = s.kind === 'act.sequence' ? { ...s.with, steps: null } : s.with;
    out.push(...stringsIn(params, `${u.path}.with`));
  }
  if (s.if !== undefined) out.push({ path: `${u.path}.if`, text: s.if });
  if (s.forEach !== undefined) out.push({ path: `${u.path}.forEach`, text: s.forEach, forEach: true });
  return out;
}

// ---- output types (rules 3 and 12) ----------------------------------------------

type RefType = 'array' | 'other' | 'unknown' | 'missing';

function outSchemaAt(o: OutSchema, path: string[]): OutSchema | null {
  let cur: OutSchema = o;
  for (const seg of path) {
    if (cur.type === 'object' && Object.hasOwn(cur.properties, seg)) cur = cur.properties[seg]!;
    else if (cur.type === 'array' && /^\d+$/.test(seg)) cur = cur.items;
    else return null;
  }
  return cur;
}

/** Type of `steps.<id>.<rest>`: 'missing' when the step has no such output field. */
function stepFieldType(step: Step, rest: string[]): RefType {
  if (step.forEach !== undefined) return rest.length ? 'unknown' : 'array';
  if (isAIStep(step)) {
    const node = outSchemaAt(step.output, rest);
    return node === null ? 'missing' : node.type === 'array' ? 'array' : 'other';
  }
  const output = catalogEntry(step.kind)?.output;
  if (!output || output === 'schema') return 'unknown';
  const [field, ...deeper] = rest;
  if (field === undefined) return 'other';
  if (!Object.hasOwn(output, field)) return 'missing';
  const t = output[field];
  if (t === 'json') return 'unknown';
  if (deeper.length) return t === 'array' || t === 'object' ? 'unknown' : 'missing';
  return t === 'array' ? 'array' : 'other';
}

// ---- URLs and match patterns (rule 9) -------------------------------------------

const PATTERN = /^(https?):\/\/([^/]+)(\/.*)$/;
const HOST_PORT = /^(\[[^\]]+\]|[^:]+)(?::(\d{1,5}))?$/;

const isLoopback = (host: string) =>
  host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
const isIpLiteral = (host: string) => /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[');

/** Why a URL may not be fetched or opened, or null when it may. */
function urlProblem(u: URL, allowLocalhost: boolean): string | null {
  if (u.username || u.password) return 'URLs must not contain credentials';
  if (isLoopback(u.hostname)) return allowLocalhost && /^https?:$/.test(u.protocol) ? null : 'localhost is not allowed';
  if (u.protocol !== 'https:') return `only https: URLs are allowed (got ${u.protocol})`;
  if (isIpLiteral(u.hostname)) return 'IP address hosts are not allowed';
  return null;
}

function parseUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** Why a match pattern (sites, page_visit) is not allowed, or null. */
function patternProblem(pattern: string, allowLocalhost: boolean): string | null {
  const m = PATTERN.exec(pattern);
  const hp = m && HOST_PORT.exec(m[2]!);
  if (!m || !hp) return 'must be a match pattern like https://*.example.org/*';
  const host = hp[1]!.toLowerCase();
  const bare = host.startsWith('*.') ? host.slice(2) : host;
  if (bare.includes('*')) return 'host wildcard is only allowed as a leading "*."';
  const u = parseUrl(`${m[1]}://${bare}/`);
  if (!u || u.hostname !== bare) return `invalid host "${host}"`;
  return urlProblem(u, allowLocalhost);
}

function matchesPattern(u: URL, pattern: string): boolean {
  const m = PATTERN.exec(pattern);
  const hp = m && HOST_PORT.exec(m[2]!);
  if (!m || !hp || u.protocol !== `${m[1]}:`) return false;
  const host = hp[1]!.toLowerCase();
  if (hp[2] !== undefined && u.port !== hp[2]) return false;
  const hostOk = host.startsWith('*.') ? u.hostname === host.slice(2) || u.hostname.endsWith(host.slice(1)) : u.hostname === host;
  const glob = new RegExp(`^${m[3]!.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return hostOk && glob.test(u.pathname + u.search);
}

/**
 * A URL param with a literal origin: the text before the first template must contain the whole origin.
 * Returns the URL with templates replaced by "x" (for site matching), or a problem.
 */
function literalOrigin(text: string): URL | string {
  const head = text.split('{{')[0]!;
  if (head !== text && !/^[a-z][a-z0-9+.-]*:\/\/[^/?#]+[/?#]/i.test(head)) return 'the host must be literal or come from a url input';
  return parseUrl(text.replace(TEMPLATE_EXPR, 'x')) ?? 'not a valid URL';
}

// ---- secrets (rule 13) ----------------------------------------------------------

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z_-]{35}/,
  /(?<![A-Za-z0-9_-])sk-(?:proj-)?[A-Za-z0-9_-]{20,}/,
  /(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}/,
  /gh[pousr]_[A-Za-z0-9]{36}/,
  /xox[abprs]-[A-Za-z0-9-]{10,}/,
  /AKIA[0-9A-Z]{16}/,
  /ya29\.[0-9A-Za-z_-]{20,}/,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i,
  /(?:api[_-]?key|secret|token|passw(?:or)?d|pwd)\s*["']?\s*[:=]\s*["']?[^\s"']{6,}/i,
  /\/\/[^/\s:@]+:[^/\s@]+@/,
];
const SECRET_NAME = /pass(?:word|wd|code)|secret|token|api.?key|credential/i;
const SENSITIVE_TARGET = /pass(?:word|wd|code)|\bpin\b|card number|credit card|\bcvc\b|\bcvv\b|security code/i;

/** Template expressions are removed first, so `token={{inputs.token}}` is not a secret. */
const looksSecret = (text: string) => SECRET_PATTERNS.some((re) => re.test(text.replace(TEMPLATE_EXPR, '')));

/** A single token mixing at least three character classes, like "Tr0ub4dor&3". */
function looksLikePassword(text: string): boolean {
  if (!/^\S{8,64}$/.test(text)) return false;
  return [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(text)).length >= 3;
}

// ---- rules ----------------------------------------------------------------------

function ruleParams({ units, add }: Ctx) {
  for (const u of units) {
    const e = entryOf(u);
    if (!e || e.family === 'ai' || !e.params) continue;
    const s = u.step as Exclude<Step | ActSubStep, AIStep>;
    const r = e.params.safeParse(s.with ?? {});
    if (!r.success) for (const i of r.error.issues) add(1, [`${u.path}.with`, ...i.path].join('.'), i.message);
    if (e.family !== 'act') continue;
    const { target } = s as ActSubStep;
    if (e.target === 'required' && target === undefined) add(1, `${u.path}.target`, `${s.kind} needs a target`);
    if (e.target === 'none' && target !== undefined) add(1, `${u.path}.target`, `${s.kind} takes no target`);
  }
}

function ruleUniqueIds({ r, add }: Ctx) {
  const check = (ids: string[], path: (i: number) => string, what: string) => {
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      if (seen.has(id)) add(2, path(i), `duplicate ${what} id "${id}"`);
      seen.add(id);
    });
  };
  check(r.steps.map((s) => s.id), (i) => `steps.${i}.id`, 'step');
  check(r.inputs.map((x) => x.key), (i) => `inputs.${i}.key`, 'input');
  check((r.setup?.bindings ?? []).map((b) => b.id), (i) => `setup.bindings.${i}.id`, 'binding');
  // Target ids are object keys, so they are unique by construction.
}

function refProblem(ref: TemplateRef, c: Ctx, u: Unit, inForEach: boolean): string | null {
  const { r, stepIndex } = c;
  switch (ref.root) {
    case 'inputs':
      return r.inputs.some((i) => i.key === ref.key) ? null : `${ref.raw}: no input "${ref.key}"`;
    case 'steps': {
      const at = stepIndex.get(ref.key!);
      if (at === undefined) return `${ref.raw}: no step "${ref.key}"`;
      if (at >= u.index) return `${ref.raw}: a template may reference only earlier steps`;
      return stepFieldType(r.steps[at]!, ref.path.slice(2)) === 'missing' ? `${ref.raw}: step "${ref.key}" has no such output` : null;
    }
    case 'item':
    case 'index':
      if (inForEach) return null; // nesting: rule 12
      return u.inLoop ? null : `${ref.raw}: item and index exist only inside forEach`;
    default:
      return null; // trigger.url, run.now, run.id (paths checked by the parser)
  }
}

function ruleReferences(c: Ctx) {
  const { r, units, add } = c;
  for (const u of units) {
    for (const t of templatesOf(u)) {
      const parsed = parseTemplate(t.text);
      if (!parsed.ok) {
        for (const e of parsed.error) add(3, t.path, e);
        continue;
      }
      for (const ref of refsOf(t.text)) {
        const problem = refProblem(ref, c, u, t.forEach === true);
        if (problem) add(3, t.path, problem);
      }
    }
  }
  // Binding pages are resolved at configure time, when only inputs exist.
  (r.setup?.bindings ?? []).forEach((b, i) => {
    const path = `setup.bindings.${i}.page`;
    const parsed = parseTemplate(b.page);
    if (!parsed.ok) return parsed.error.forEach((e) => add(3, path, e));
    for (const ref of refsOf(b.page)) {
      if (ref.root !== 'inputs') add(3, path, `${ref.raw}: a binding page may reference only inputs`);
      else if (!r.inputs.some((x) => x.key === ref.key)) add(3, path, `${ref.raw}: no input "${ref.key}"`);
    }
  });
}

function ruleKnownKinds({ units, add }: Ctx) {
  for (const u of units) {
    if (u.sub && !isAct(u.step)) continue; // rule 12
    if (!isKnownKind(u.step.kind)) add(4, `${u.path}.kind`, `unknown step kind "${u.step.kind}"`);
  }
}

/** Whether cloud help (L2 steps, L2 re-locate, L2 configure) could be used at all. */
function cloudUsed(r: Recipe, units: Unit[]): boolean {
  if (r.cloud?.allow === false) return false;
  return units.some((u) => (isAI(u.step) && u.step.route !== 'local_only') || isAct(u.step))
    || (r.setup?.bindings ?? []).some((b) => !b.formOnly);
}

function rulePermissions({ r, units, add }: Ctx) {
  const declared = new Set<Permission>(r.permissions);
  const used = new Set<Permission>();
  for (const u of units) {
    for (const p of entryOf(u)?.permissions ?? []) {
      used.add(p);
      if (!declared.has(p)) add(5, `${u.path}.kind`, `${u.step.kind} uses "${p}", which permissions don't declare`);
    }
    if (isAI(u.step) && u.step.route === 'cloud_only' && !declared.has('cloud.ai')) add(5, `${u.path}.route`, 'route cloud_only needs the "cloud.ai" permission');
  }
  const cloud = cloudUsed(r, units);
  if (r.cloud?.allow === true && cloud && !declared.has('cloud.ai')) add(5, 'permissions', 'cloud.allow is true, so "cloud.ai" must be declared');
  const hasAct = units.some((u) => isAct(u.step));
  if (cloud) used.add('cloud.ai');
  if (hasAct) used.add('act.driver.cdp');
  if (hasAct && r.trigger.type !== 'manual') used.add('act.unattended');
  r.permissions.forEach((p, i) => {
    if (!used.has(p)) add(6, `permissions.${i}`, `"${p}" is declared but no step uses it`);
  });
}

function ruleConfirm({ units, add }: Ctx) {
  for (const u of units) {
    const e = entryOf(u);
    if (e?.family === 'code' && e.sideEffect && (u.step as { confirm?: boolean }).confirm !== true) {
      add(7, `${u.path}.confirm`, `${u.step.kind} has a side effect and needs confirm: true`);
    }
  }
}

function ruleBackground({ r, units, add }: Ctx) {
  const type = r.trigger.type;
  if (type === 'manual') return;
  let actSeen = false;
  for (const u of units) {
    const e = entryOf(u);
    if (!e) continue;
    if (e.family === 'code') {
      if (e.sideEffect) add(8, `${u.path}.kind`, `${u.step.kind} has a side effect, which is never allowed in a ${type} run`);
      else if (e.background === 'no') add(8, `${u.path}.kind`, `${u.step.kind} can't run in a ${type} run`);
      else if (e.background === 'page_visit' && type !== 'page_visit') add(8, `${u.path}.kind`, `${u.step.kind} runs in the background only for a page_visit trigger`);
    }
    if (e.family !== 'act') continue;
    if (!actSeen && !r.permissions.includes('act.unattended')) add(8, `${u.path}.kind`, `act steps in a ${type} run need the "act.unattended" permission`);
    actSeen = true;
    // Unattended commits pause for one approval per run, so they can't repeat in a loop.
    if (!u.sub && u.step.forEach !== undefined && staticRisk(u.step as ActStep, r) === 'commit') {
      add(8, `${u.path}.forEach`, 'a commit act step inside forEach is not allowed in a background run (one approval per run)');
    }
  }
}

function ruleHosts({ r, units, add, allowLocalhost }: Ctx) {
  const sites = r.sites ?? [];
  sites.forEach((p, i) => {
    const problem = patternProblem(p, allowLocalhost);
    if (problem) add(9, `sites.${i}`, problem);
  });
  if (r.trigger.type === 'page_visit') {
    r.trigger.urlPatterns.forEach((p, i) => {
      const problem = patternProblem(p, allowLocalhost);
      if (problem) add(9, `trigger.urlPatterns.${i}`, problem);
    });
  }
  r.inputs.forEach((input, i) => {
    if (input.kind !== 'url' || typeof input.default !== 'string' || input.default === '') return;
    const u = parseUrl(input.default);
    const problem = u ? urlProblem(u, allowLocalhost) : 'not a valid URL';
    if (problem) add(9, `inputs.${i}.default`, problem);
  });
  const urlInputs = new Set(r.inputs.filter((i) => i.kind === 'url').map((i) => i.key));
  let needSites = false;
  for (const u of units) {
    const { kind } = u.step;
    if (isAct(u.step)) needSites = true;
    const url = (u.step as { with?: Record<string, Json> }).with?.url;
    if (typeof url !== 'string') continue;
    const path = `${u.path}.with.url`;
    if (kind === 'code.fetch_page') {
      // The URL is sent as a GET even when CORS blocks the reply, so it must not carry run data
      // (page text, AI output, item, trigger.url) to any host: only the user's own input values.
      const leak = refsOf(url).slice(url.startsWith('{{') ? 1 : 0).find((ref) => ref.root !== 'inputs');
      if (leak) add(9, path, `${leak.raw}: a fetch URL may carry only input values, not run data`);
      if (url.startsWith('{{')) {
        const parsed = parseTemplate(url);
        const first = parsed.ok ? parsed.value[0] : undefined;
        const rooted = typeof first === 'object' && first.path[0] === 'inputs' && urlInputs.has(first.path[1]!);
        if (!rooted) add(9, path, 'a fetch URL must start with a url input or be a literal https: URL');
        continue;
      }
      const lit = literalOrigin(url);
      const problem = typeof lit === 'string' ? lit : urlProblem(lit, allowLocalhost);
      if (problem) add(9, path, problem);
    } else if ((kind === 'act.open' || kind === 'act.navigate') && !url.startsWith('{{')) {
      // URLs from templates are checked at run time by the site lock.
      const lit = literalOrigin(url);
      const problem = typeof lit === 'string' ? lit : urlProblem(lit, allowLocalhost)
        ?? (sites.some((p) => matchesPattern(lit, p)) ? null : `${url} is outside the recipe's sites`);
      if (problem) add(9, path, problem);
    }
  }
  if (needSites && sites.length === 0) add(9, 'sites', 'act steps need the sites they may open');
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function ruleSchedule({ r, add }: Ctx, min: number) {
  const t = r.trigger;
  if (t.type !== 'schedule') return;
  if (t.every && t.every.minutes < min) add(10, 'trigger.every.minutes', `must be at least ${min} minutes`);
  const times: [string, string | undefined][] = [['trigger.dailyAt', t.dailyAt], ['trigger.weekly.at', t.weekly?.at], ['trigger.monthly.at', t.monthly?.at]];
  for (const [path, v] of times) if (v !== undefined && !TIME.test(v)) add(10, path, 'time must be HH:MM (00:00-23:59)');
  if (t.monthly && (t.monthly.day < 1 || t.monthly.day > 28)) add(10, 'trigger.monthly.day', 'monthly day must be 1-28');
}

function ruleTargets({ r, units, add }: Ctx) {
  const targets = r.targets ?? {};
  const bindings = r.setup?.bindings ?? [];
  for (const [key, t] of Object.entries(targets)) {
    const b = bindings.find((x) => x.id === t.binding);
    if (!b) add(11, `targets.${key}.binding`, `binding "${t.binding}" does not exist`);
    else if (b.kind !== 'targets') add(11, `targets.${key}.binding`, `binding "${t.binding}" must have kind 'targets'`);
    else if (!b.targets?.includes(key)) add(11, `targets.${key}.binding`, `binding "${t.binding}" does not list target "${key}"`);
  }
  bindings.forEach((b, i) => b.targets?.forEach((key, j) => {
    if (!Object.hasOwn(targets, key)) add(11, `setup.bindings.${i}.targets.${j}`, `no target "${key}"`);
  }));
  for (const u of units) {
    const target = (u.step as { target?: string }).target;
    if (target !== undefined && !Object.hasOwn(targets, target)) add(11, `${u.path}.target`, `no target "${target}"`);
    if (!isAI(u.step) || !u.step.compile) continue;
    const s = u.step;
    const path = `${u.path}.compile.binding`;
    const b = bindings.find((x) => x.id === s.compile!.binding);
    if (!catalogEntry(s.kind)?.compilable) add(11, `${u.path}.compile`, `${s.kind} can't be compiled to rules`);
    if (!b) add(11, path, `binding "${s.compile!.binding}" does not exist`);
    else if (b.kind !== 'fields') add(11, path, `binding "${b.id}" must have kind 'fields'`);
    else {
      const names = new Set((b.fields ?? []).map((f) => f.name));
      const required = s.output.type === 'object' ? (s.output.required ?? []) : [];
      const missing = required.filter((f) => !names.has(f));
      if (missing.length) add(11, path, `binding "${b.id}" has no field for required output ${missing.join(', ')}`);
    }
  }
}

function forEachType(expr: TemplateExpr, c: Ctx, u: Unit): RefType {
  if (expr.filters.length) return 'other';
  const [root, key, ...rest] = expr.path;
  if (root === 'inputs') {
    const input = c.r.inputs.find((i) => i.key === key);
    return !input ? 'unknown' : input.kind === 'list' && rest.length === 0 ? 'array' : 'other';
  }
  if (root === 'steps') {
    const at = c.stepIndex.get(key!);
    return at === undefined || at >= u.index ? 'unknown' : stepFieldType(c.r.steps[at]!, rest);
  }
  return 'other';
}

function ruleForEach(c: Ctx) {
  for (const u of c.units) {
    const s = u.step;
    if (u.sub) {
      if (!isAct(s)) c.add(12, `${u.path}.kind`, `act.sequence sub-steps must be act steps, not ${s.kind}`);
      else if (s.kind === 'act.sequence') c.add(12, `${u.path}.kind`, "act.sequence can't be nested");
      if (s.forEach !== undefined) c.add(12, `${u.path}.forEach`, "forEach can't be nested");
      continue;
    }
    if (s.forEach === undefined) continue;
    const parsed = parseTemplate(s.forEach);
    if (!parsed.ok) continue; // rule 3
    const [only, ...more] = parsed.value;
    if (!only || more.length || typeof only === 'string') {
      c.add(12, `${u.path}.forEach`, 'forEach must be a single {{…}} reference');
      continue;
    }
    if (only.path[0] === 'item' || only.path[0] === 'index') {
      c.add(12, `${u.path}.forEach`, "forEach can't be nested");
      continue;
    }
    if (forEachType(only, c, u) === 'other') c.add(12, `${u.path}.forEach`, `${only.raw} is not an array`);
  }
}

function ruleSecrets({ r, units, add }: Ctx) {
  r.inputs.forEach((input, i) => {
    for (const { path, text } of stringsIn(input.default, `inputs.${i}.default`)) {
      if (looksSecret(text)) add(13, path, 'input default looks like a key, token or password');
      else if (text && (SECRET_NAME.test(input.key) || SECRET_NAME.test(input.label))) add(13, path, 'secret-like inputs must not have a default');
    }
  });
  for (const u of units) {
    const s = u.step;
    const literals = isAI(s)
      ? [{ path: `${u.path}.instruction`, text: s.instruction }, ...(s.examples ?? []).map((e, j) => ({ path: `${u.path}.examples.${j}.input`, text: e.input }))]
      : stringsIn(s.kind === 'act.sequence' ? { ...s.with, steps: null } : s.with, `${u.path}.with`);
    for (const { path, text } of literals) if (looksSecret(text)) add(13, path, 'looks like a key, token or password');
    if (s.kind !== 'act.type') continue;
    const a = s as ActSubStep;
    const text = a.with?.text;
    if (typeof text === 'string' && !text.includes('{{') && looksLikePassword(text)) add(13, `${u.path}.with.text`, 'act.type text must not be a literal that looks like a password');
    const target = a.target === undefined ? undefined : r.targets?.[a.target];
    if (target && SENSITIVE_TARGET.test(target.description)) add(13, `${u.path}.target`, 'never type into password or card fields');
  }
}

function ruleRegex({ units, add }: Ctx) {
  for (const u of units) {
    const s = u.step;
    if (isAI(s)) {
      s.checks.forEach((ch, j) => {
        if (ch.type !== 'pattern') return;
        const res = safeRegex(ch.regex);
        if (!res.ok) add(14, `${u.path}.checks.${j}.regex`, res.error);
      });
      continue;
    }
    if (s.kind !== 'code.regex') continue;
    const { pattern, flags } = s.with ?? {};
    if (typeof pattern !== 'string') continue; // rule 1
    if (pattern.includes('{{')) {
      add(14, `${u.path}.with.pattern`, 'pattern must be a literal, not a template');
      continue;
    }
    const res = safeRegex(pattern, typeof flags === 'string' && /^[imsu]{0,4}$/.test(flags) ? flags : '');
    if (!res.ok) add(14, `${u.path}.with.pattern`, res.error);
  }
}

/**
 * Validates an untrusted recipe (LLD §3.4). On a schema failure only rule 1 issues are returned,
 * because the other rules need a well-formed recipe.
 */
export function validateRecipe(input: unknown, ctx: ValidateContext = {}): Result<Recipe, Issue[]> {
  const parsed = RecipeSchema.safeParse(input);
  if (!parsed.success) return err(parsed.error.issues.map((i) => ({ rule: 1, path: i.path.join('.'), message: i.message })));
  const r = parsed.data;
  const issues: Issue[] = [];
  const stepIndex = new Map<string, number>();
  r.steps.forEach((s, i) => { if (!stepIndex.has(s.id)) stepIndex.set(s.id, i); });
  const c: Ctx = {
    r, units: unitsOf(r), stepIndex, allowLocalhost: ctx.allowLocalhost ?? false,
    add: (rule, path, message) => issues.push({ rule, path, message }),
  };
  ruleParams(c);
  ruleUniqueIds(c);
  ruleReferences(c);
  ruleKnownKinds(c);
  rulePermissions(c);
  ruleConfirm(c);
  ruleBackground(c);
  ruleHosts(c);
  ruleSchedule(c, ctx.minScheduleMinutes ?? DEFAULT_MIN_SCHEDULE_MINUTES);
  ruleTargets(c);
  ruleForEach(c);
  ruleSecrets(c);
  ruleRegex(c);
  return issues.length ? err(issues) : ok(r);
}
