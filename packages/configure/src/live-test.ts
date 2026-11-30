// Live tests for a candidate binding (LLD §8.1): a binding is saved only after it works on the real page.
import { groundDate, groundNumber, groundString } from '@once/ai';
import { applyRules, L0_MIN_SCORE, type ElementHandle, type TabDriver } from '@once/runtime';
import { roleCompatible, score } from '@once/runtime/act/fingerprint';
import { err, hasCommitWord, ok, type BindingDef, type Fingerprint, type Json, type Locator, type Result, type Rule, type TargetDef } from '@once/spec';

type FieldDef = NonNullable<BindingDef['fields']>[number];

/** A parsed page with its text, so several rules are tested against one parse. */
export interface TestPage { html: string; doc: Document; text: string }

/**
 * One field rule on the page: applyRules reads it, the parse succeeds, and the value is grounded in the
 * page text (numbers, dates and text). Returns the value or why it failed.
 */
export function testFieldRule(page: TestPage, rule: Rule, field: FieldDef): Result<Json, string> {
  const r = applyRules(page.html, [rule], () => page.doc);
  if (!r.ok) return err(r.error.message);
  const v = r.value[field.name] ?? null;
  switch (field.parse) {
    case 'price': case 'number':
      return typeof v === 'number' && groundNumber(v, page.text) ? ok(v) : err(`${field.name} value ${String(v)} is not on the page`);
    case 'date':
      return typeof v === 'string' && groundDate(v, page.text) ? ok(v) : err(`${field.name} date ${String(v)} is not on the page`);
    case 'text':
      return typeof v === 'string' && groundString(v, page.text) ? ok(v) : err(`${field.name} text is not on the page`);
    case 'present':
      return v === true || !field.required ? ok(v) : err(`${field.name} is not present`);
    case 'match':
      // applyRules reads a negated line ("Not in stock") as no (runtime negatedMatch).
      return typeof v === 'boolean' ? ok(v) : err(`${field.name} did not read as yes/no`);
  }
}

/** A picked or proposed element for a target. */
export interface PickedTarget { handle?: ElementHandle; fingerprint: Fingerprint; locator: Locator }

/**
 * One target locator on the open page: the role fits, a non-commit target isn't bound to a commit control,
 * and the locator finds exactly the element (at least one for `many`). Returns why it failed, or null.
 */
export async function testTarget(tabs: TabDriver, tabId: number, t: TargetDef, p: PickedTarget, words: readonly string[] = []): Promise<string | null> {
  const fp = p.fingerprint;
  if (!roleCompatible(t.role, fp.role)) return `is a ${fp.role}, expected ${t.role}`;
  if (!t.commit && hasCommitWord(fp.name, words)) return `"${fp.name}" looks like a commit control`;
  const hs = await tabs.query(tabId, p.locator);
  if (t.many) return hs.length > 0 ? null : 'the locator matches nothing';
  if (hs.length !== 1) return `the locator matches ${hs.length} elements`;
  const same = p.handle ? hs[0]!.id === p.handle.id : false;
  return same || score(hs[0]!.fingerprint, fp) >= L0_MIN_SCORE ? null : 'the locator finds a different element';
}
