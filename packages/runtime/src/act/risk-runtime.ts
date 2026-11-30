// Run-time risk (LLD §3.3): the static risk can only go up once the real element is known. An element
// is a commit when its name or text has a commit word, it submits a form, or its form asks for a
// password or card. Typing into password and card fields is refused outright.
import { hasCommitWord, maxRisk, staticRisk, type ActStep, type ActSubStep, type Fingerprint, type Recipe, type Risk } from '@once/spec';
import type { ElementHandle, TabDriver } from '../context';

/** Submit controls inside a form (a <button> without a type submits). */
export const FORM_SUBMIT_CSS = 'form button:not([type=button]):not([type=reset]), form input[type=submit], form input[type=image]';
/** Password and payment-card fields inside forms. */
export const SENSITIVE_FORM_CSS = 'form input[type=password], form input[autocomplete^="cc-"]';
/** A form that asks for a password or a payment card, and everything in it. */
const SENSITIVE_FORM = 'form:has(input[type=password], input[autocomplete^="cc-"])';
export const IN_SENSITIVE_FORM_CSS = `${SENSITIVE_FORM}, ${SENSITIVE_FORM} *`;
export const PASSWORD_CSS = 'input[type=password]';

/** Fields marked secret by attributes a fingerprint doesn't carry (autocomplete), selects included. */
export const SECRET_FIELD_CSS = 'input[type=password], input[autocomplete^="cc-"], select[autocomplete^="cc-"], '
  + 'input[autocomplete~="current-password"], input[autocomplete~="new-password"], input[autocomplete~="one-time-code"]';

const SECRET_WORDS = /passw(?:or)?d|\bpwd\b|passcode|one.?time.?code|card.?num|cc.?num|credit.?card|\bcvc\b|\bcvv\b|\bcsc\b|security.?code/i;
// Card expiry and card type are usually <select> elements (`cc-exp-month`, `card_expiry_year`, `card-type`).
const CARD_SELECT_WORDS = /\bcc.?(?:exp|type)|card.?(?:exp|type)|\bexp(?:iry|iration)?.?(?:month|year|mm|yy)/i;

/** True for a password or card field, judged from its fingerprint (type, attributes, label, placeholder). */
export function isSecretField(fp: Fingerprint): boolean {
  const attrs = [fp.nameAttr, fp.idAttr, fp.testId, fp.label, fp.placeholder, fp.name].filter(Boolean).join(' ');
  if (fp.tag === 'select') return SECRET_WORDS.test(attrs) || CARD_SELECT_WORDS.test(attrs);
  if (fp.tag !== 'input' && fp.tag !== 'textarea') return false;
  return fp.type === 'password' || SECRET_WORDS.test(attrs);
}

/** isSecretField, plus what only the page knows (autocomplete="cc-…", "current-password"). */
export async function isSecretElement(tabs: TabDriver, tabId: number, h: ElementHandle): Promise<boolean> {
  if (isSecretField(h.fingerprint)) return true;
  if (h.fingerprint.tag !== 'input' && h.fingerprint.tag !== 'select') return false;
  return (await tabs.query(tabId, { css: SECRET_FIELD_CSS })).some((s) => s.id === h.id);
}

/** What the page says about an element's form, for commit detection. */
export interface PageSignals {
  /** The element is a form's submit control. */
  submitsForm: boolean;
  /** The element's own form asks for a password or card (any form on the page when the element is unknown). */
  sensitiveForm: boolean;
  /** Enter in the element's form would submit it through a control with a commit word. */
  commitSubmitInForm: boolean;
}

/**
 * Asks the driver about the element's form (driver handles keep one id per element). With no element
 * (act.press without a target: the focused element is unknown), and for commit submits when the driver
 * can't tell forms apart (no closestForm), the check is page-wide, which only ever raises the risk.
 */
export async function pageSignals(tabs: TabDriver, tabId: number, h: ElementHandle | null, words: readonly string[] = []): Promise<PageSignals> {
  const submits = await tabs.query(tabId, { css: FORM_SUBMIT_CSS });
  const commitSubmits = submits.filter((s) => hasCommitWord(`${s.fingerprint.name} ${s.fingerprint.text}`, words));
  if (!h) {
    return { submitsForm: false, sensitiveForm: (await tabs.query(tabId, { css: SENSITIVE_FORM_CSS })).length > 0, commitSubmitInForm: commitSubmits.length > 0 };
  }
  const inSensitive = await tabs.query(tabId, { css: IN_SENSITIVE_FORM_CSS });
  let commitSubmitInForm = commitSubmits.length > 0;
  if (tabs.closestForm && commitSubmitInForm) {
    const form = await tabs.closestForm(tabId, h);
    commitSubmitInForm = false;
    for (const s of form ? commitSubmits : []) {
      if ((await tabs.closestForm(tabId, s))?.id === form?.id) { commitSubmitInForm = true; break; }
    }
  }
  return {
    submitsForm: submits.some((s) => s.id === h.id),
    sensitiveForm: inSensitive.some((s) => s.id === h.id),
    commitSubmitInForm,
  };
}

export interface RiskVerdict { risk: Risk; detectedCommit: boolean; why?: string }

type ActLike = Pick<ActStep | ActSubStep, 'kind' | 'target' | 'risk'>;

/**
 * The effective risk of an act step on this element: the static risk (catalog, step.risk, target.commit),
 * raised to commit at run time. Detection applies to steps that act on the element: click, select,
 * check, download; and typing with submit or pressing Enter, which submit the focused form.
 */
export function classifyRisk(
  step: ActLike, recipe: Pick<Recipe, 'targets'>, el: { fingerprint: Fingerprint; signals: PageSignals } | null,
  params: { submit?: boolean; key?: string } = {}, words: readonly string[] = [],
): RiskVerdict {
  const base = staticRisk(step as ActStep, recipe);
  if (base === 'commit' || !el) return { risk: base, detectedCommit: false };
  const fp = el.fingerprint;
  const s = el.signals;
  let why: string | undefined;
  switch (step.kind) {
    case 'act.click': case 'act.select': case 'act.check': case 'act.download':
      if (hasCommitWord(`${fp.name} ${fp.text}`, words)) why = `"${fp.name}" is a commit word`;
      else if (s.sensitiveForm) why = s.submitsForm ? 'it submits a form that asks for a password or card' : 'its form asks for a password or card';
      else if (s.submitsForm) why = 'it submits a form';
      break;
    case 'act.type':
      if (params.submit && (s.sensitiveForm || s.commitSubmitInForm)) why = 'pressing Enter submits a form';
      break;
    case 'act.press':
      if (params.key === 'Enter' && (s.sensitiveForm || s.commitSubmitInForm)) why = 'pressing Enter submits a form';
      break;
    default:
      break;
  }
  return why ? { risk: maxRisk(base, 'commit'), detectedCommit: true, why } : { risk: base, detectedCommit: false };
}
