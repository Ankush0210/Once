// Heal (LLD §8.2): repair a stale binding. Pending re-located targets and recently read field values come
// first and need no model; only the items they don't cover are configured again, L1 then L2 (consent and
// quota purpose 'heal'). The old binding is kept as `previous` for rollback.
import type { Policy } from '@once/ai';
import { normText } from '@once/ai';
import { L0_MIN_SCORE, type InboxItemInput } from '@once/runtime';
import { score } from '@once/runtime/act/fingerprint';
import { err, ok, onceError, sha256Hex, type Binding, type BindingDef, type Json, type Level, type Recipe, type Result } from '@once/spec';
import { maxLevel, newBinding, ruleFor, withPrevious } from './build-binding';
import {
  fieldEvaluator, fieldParts, loadFieldsPage, locatorsOf, loopIssue, mergeIssues, pickLoop, pickTargets, session, walkTargetPages,
  type ConfigureCtx, type ConfigureIssue, type FieldFound, type FieldsPage, type GroupResult, type Session, type SetupCost,
  type TargetFound,
} from './configure';
import { testFieldRule, testTarget } from './live-test';
import { fieldItems } from './prompts';

/** How a heal went: the binding (or why not), model calls, and where the repaired items came from. */
export type HealOutcome = Result<Binding> & {
  calls: { L1: number; L2: number };
  /** 'none': nothing was broken; 'pending': rebuilt without a model; 'model': some items needed L1/L2. */
  via: 'none' | 'pending' | 'model';
  /** Items repaired (field names or target keys). */
  healed: string[];
  issue?: ConfigureIssue;
};

/** A binding needs heal once it is stale (staleCount reached heal_after_failures; LLD §8.2). */
export const needsHeal = (b: Binding, policy: Pick<Policy, 'healAfterFailures'>): boolean =>
  b.status === 'stale' || b.staleCount >= policy.healAfterFailures;

/** Restores the binding kept before the last configure or heal. */
export function rollback(b: Binding): Result<Binding> {
  return b.previous ? ok({ ...b.previous }) : err(onceError('STEP_FAILED', `binding "${b.bindingId}" has nothing to roll back to`));
}

const calls = (c: SetupCost) => ({ L1: c.L1Calls, L2: c.L2Calls });
const NUMERIC = new Set(['price', 'number']);

/** A pending value matches what the rule reads now. */
function sameValue(parse: string, now: Json, before: Json): boolean {
  if (NUMERIC.has(parse)) return typeof now === 'number' && typeof before === 'number' && Math.abs(now - before) <= 0.005;
  if (parse === 'match') return before === true && now === true;     // "false" is too ambiguous to look for
  if (parse === 'date' || parse === 'text') return typeof now === 'string' && typeof before === 'string' && normText(now) === normText(before);
  return false;
}

type FieldDef = NonNullable<BindingDef['fields']>[number];

/** The first outline element whose rule reads the pending value back, or null. No model call. */
function ruleFromValue(fp: FieldsPage, f: FieldDef, value: Json): FieldFound {
  for (const c of fp.outline.outline.candidates) {
    const el = fp.outline.element(c.cid);
    const rule = el ? ruleFor(f, el) : null;
    if (!rule) continue;
    const v = testFieldRule(fp.page, rule, f);
    if (v.ok && sameValue(f.parse, v.value, value)) return { rule, value: v.value };
  }
  return null;
}

async function healFields(s: Session, b: Binding): Promise<HealOutcome> {
  const fields = s.def.fields ?? [];
  const loaded = await loadFieldsPage(s, b.url);
  if (!loaded.ok) return { ...err(onceError('FETCH_FAILED', loaded.error.message)), calls: calls(s.cost), via: 'none', healed: [], issue: loaded.error };
  const fp = loaded.value;
  const found: Record<string, FieldFound> = {};
  const levels: Level[] = [];
  const failing: string[] = [];
  for (const f of fields) {
    const rule = b.rules?.find((r) => r.field === f.name);
    const v = rule ? testFieldRule(fp.page, rule, f) : null;
    if (rule && v?.ok) found[f.name] = { rule, value: v.value };
    else if (rule || f.required) failing.push(f.name);
  }
  if (!failing.length) return finish(s, b, fp.url, found, [], 'none', [], await sha256Hex(fp.page.html));

  const pending = s.ctx.pending?.fields?.[b.bindingId];
  const fromPending = failing.filter((k) => {
    const f = fields.find((x) => x.name === k)!;
    const value = pending?.values[k];
    const r = value === undefined ? null : ruleFromValue(fp, f, value);
    if (r) found[k] = r;
    return r !== null;
  });
  if (fromPending.length && pending) levels.push(pending.level);
  const rest = failing.filter((k) => !fromPending.includes(k));
  if (rest.length) {
    const loop = await pickLoop(s, rest, fp.outline.outline, (ks) => fieldItems(fields.filter((f) => ks.includes(f.name))), fieldEvaluator(s, fp));
    const missing = rest.filter((k) => !loop.found[k] && fields.find((f) => f.name === k)?.required);
    if (missing.length) {
      const i = loopIssue(s, missing, loop);
      return { ...err(onceError('STEP_FAILED', i.message, { detail: { items: missing } })), calls: calls(s.cost), via: 'model', healed: [], issue: i };
    }
    for (const [k, v] of Object.entries(loop.found)) { found[k] = v.value; levels.push(v.level); }
  }
  if (pending && fromPending.length) delete s.ctx.pending!.fields![b.bindingId];
  return finish(s, b, fp.url, found, levels, rest.length ? 'model' : 'pending', failing, await sha256Hex(fp.page.html));
}

function finish(
  s: Session, b: Binding, url: string, found: Record<string, FieldFound>, levels: Level[], via: HealOutcome['via'],
  healed: string[], pageHash: string,
): HealOutcome {
  const { rules, values } = fieldParts(s.def.fields ?? [], found);
  const at = (s.ctx.now ?? Date.now)();
  const next = newBinding(s.recipe, s.def, { url, rules, values, level: levels.length ? maxLevel(levels) : b.createdBy, at, pageHash });
  return { ...ok(via === 'none' ? { ...next, ...(b.previous ? { previous: b.previous } : {}) } : withPrevious(next, b)), calls: calls(s.cost), via, healed };
}

async function healTargets(s: Session, b: Binding): Promise<HealOutcome> {
  const keys = s.def.targets ?? [];
  const entries = b.locators ?? {};
  const pending = s.ctx.pending?.locators?.[b.bindingId] ?? {};
  const kept: Record<string, TargetFound> = {};
  const healed: string[] = [];
  const usedPending: string[] = [];
  let modelUsed = false;

  const group = async (tabId: number, _url: string, ks: string[]): Promise<GroupResult> => {
    const found: GroupResult['found'] = {};
    const broken: string[] = [];
    for (const k of ks) {
      const t = s.recipe.targets?.[k];
      const e = entries[k];
      if (!t) continue;
      if (e) {
        const hs = await s.ctx.tabs.query(tabId, e.locator);
        const works = t.many ? hs.length > 0 : hs.length === 1 && score(hs[0]!.fingerprint, e.fingerprint) >= L0_MIN_SCORE;
        if (works) { kept[k] = e; continue; }
      }
      // A pending pick was validated in a real run; it only has to pass the live test on today's page.
      const p = pending[k];
      if (p && !await testTarget(s.ctx.tabs, tabId, t, { fingerprint: p.fingerprint, locator: p.locator }, s.ctx.policy().commitWords)) {
        found[k] = { locator: p.locator, fingerprint: p.fingerprint, level: p.level };
        healed.push(k);
        usedPending.push(k);
        continue;
      }
      if (e) broken.push(k);     // never-configured targets stay re-located per run
    }
    if (!broken.length) return { found };
    modelUsed = true;
    const previous = Object.fromEntries(broken.map((k) => [k, entries[k]!.fingerprint]));
    const r = await pickTargets(s, tabId, broken, previous);
    healed.push(...Object.keys(r.found));
    return { found: { ...found, ...r.found }, ...(r.issue ? { issue: r.issue } : {}) };
  };

  const walk = await walkTargetPages(s, b.url, s.ctx.inputs ?? {}, keys, group);
  const i = mergeIssues(s, walk.issues);
  if (i) {
    return {
      ...err(onceError('TARGET_NOT_FOUND', i.message, { detail: { items: i.items } })),
      calls: calls(s.cost), via: modelUsed ? 'model' : 'pending', healed: [], issue: i,
    };
  }
  const levels = Object.values(walk.found).map((f) => f.level);
  const at = (s.ctx.now ?? Date.now)();
  const next = newBinding(s.recipe, s.def, {
    url: b.url, locators: locatorsOf(keys, { ...kept, ...walk.found }), level: levels.length ? maxLevel(levels) : b.createdBy, at,
    pageHash: walk.pageHash,
  });
  const bucket = s.ctx.pending?.locators?.[b.bindingId];
  if (bucket) for (const k of usedPending) delete bucket[k];
  if (!healed.length) return { ...ok({ ...next, ...(b.previous ? { previous: b.previous } : {}) }), calls: calls(s.cost), via: 'none', healed };
  return { ...ok(withPrevious(next, b)), calls: calls(s.cost), via: modelUsed ? 'model' : 'pending', healed };
}

/**
 * Heals one stale binding. Foreground: right away. Background: only with consent 'always' for heal;
 * otherwise an inbox item asks the user, and the result is PAUSED with `detail.inboxId`.
 */
export async function heal(binding: Binding, recipe: Recipe, ctx: ConfigureCtx): Promise<HealOutcome> {
  const none = { calls: { L1: 0, L2: 0 }, via: 'none' as const, healed: [] };
  const def = recipe.setup?.bindings.find((d) => d.id === binding.bindingId);
  if (!def) return { ...err(onceError('STEP_FAILED', `recipe has no binding "${binding.bindingId}"`)), ...none };
  if (ctx.background && await ctx.consent.store.get(recipe.id, 'heal') !== 'always') {
    const item: InboxItemInput = {
      kind: 'heal', recipeId: recipe.id, title: `"${recipe.title}" needs a quick repair`,
      body: `The page changed, so "${def.purpose}" has to be set up again. Open Once to repair it.`,
      action: { type: 'heal', recipeId: recipe.id, bindingId: def.id },
    };
    const inboxId = await ctx.host.inbox(item);
    return { ...err(onceError('PAUSED', 'heal waits for you in the inbox', { detail: { inboxId } })), ...none };
  }
  const s = session(ctx, recipe, def, 'heal');
  if (def.formOnly) return { ...ok(binding), ...none };
  return def.kind === 'fields' ? healFields(s, binding) : healTargets(s, binding);
}
