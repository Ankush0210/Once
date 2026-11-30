// Recording → recipe (LLD §10 "From recording"). Code does the structure; the model only writes words.
import {
  BindingSchema, err, hasCommitWord, isPlainObject, ok, PRESS_KEYS, RecordingSchema,
  type ActSubStep, type Binding, type Fingerprint, type InputDef, type Json, type Locator, type Recipe,
  type Recording, type RecordedEvent, type Result, type Step, type TargetDef,
} from '@once/spec';
import { cloudCaller, type BuilderDeps } from './call';
import { checkRecipeReply } from './draft';
import { buildRecordingPrompt, RECORDING_OUT } from './prompts/recording';
import { withRepairs, type DraftError } from './repair';

/** A navigation this soon after an action is taken to be caused by it. */
export const NAV_WINDOW_MS = 2_000;
const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox']);

export interface RecordedAction {
  kind: 'click' | 'type' | 'select' | 'check' | 'press' | 'navigate';
  t: number;
  url: string;
  /** Identity of the element acted on (locator css, else role and name). */
  element?: string;
  fingerprint?: Fingerprint;
  locator?: Locator;
  value?: string;
  /** Typing that ended with Enter or a form submit. */
  submit?: boolean;
  /** A commit-word click, or a click that submitted a form. */
  commit: boolean;
  navigatesTo?: string;
}

/** Actions [start, start + length) repeat `times` times; `values` are what the block's first typing entered each time. */
export interface RecordingLoop { start: number; length: number; times: number; typeAt: number; values: string[] }

export interface RecordingSummary {
  startUrl: string;
  actions: RecordedAction[];
  loop?: RecordingLoop;
  /** Password, card and hidden-field events, dropped with their (absent) values. */
  masked: number;
  sites: string[];
}

const elementKey = (e: RecordedEvent): string | undefined =>
  e.locator ? `${e.locator.css}#${e.locator.nth ?? 0}` : e.fingerprint ? `${e.fingerprint.role}|${e.fingerprint.name}` : undefined;

const sameElement = (a: RecordedAction | undefined, key: string | undefined, kind: RecordedAction['kind']) =>
  a !== undefined && a.kind === kind && key !== undefined && a.element === key;

/** Merges typing, folds Enter/submit/navigation into the action that caused them, and drops masked events. */
export function preprocessRecording(rec: Recording, commitWords: readonly string[] = []): RecordingSummary {
  const actions: RecordedAction[] = [];
  let masked = 0;
  for (const e of rec.events) {
    if (e.masked) { masked++; continue; }
    const key = elementKey(e);
    const prev = actions.at(-1);
    const base = { t: e.t, url: e.url, element: key, fingerprint: e.fingerprint, locator: e.locator, commit: false };
    switch (e.kind) {
      case 'navigate':
        // Soon after an action: caused by it (a redirect overwrites with the final URL). Otherwise the user went there.
        if (prev && e.t - prev.t <= NAV_WINDOW_MS) {
          if (prev.kind === 'navigate') prev.url = e.url;
          else prev.navigatesTo = e.url;
        } else if (e.url !== (prev?.navigatesTo ?? prev?.url ?? rec.url)) {
          actions.push({ kind: 'navigate', t: e.t, url: e.url, commit: false });
        }
        break;
      case 'type': {
        if (sameElement(prev, key, 'type') && !prev!.submit) { prev!.value = e.value ?? ''; prev!.t = e.t; break; }
        if (sameElement(prev, key, 'click') && TEXT_ROLES.has(prev!.fingerprint?.role ?? '')) actions.pop();   // focus click
        actions.push({ ...base, kind: 'type', value: e.value ?? '' });
        break;
      }
      case 'press':
        if (e.value === 'Enter' && prev?.kind === 'type' && (key === undefined || prev.element === key)) { prev.submit = true; prev.t = e.t; break; }
        if ((PRESS_KEYS as readonly string[]).includes(e.value ?? '')) actions.push({ ...base, kind: 'press', value: e.value });
        break;
      case 'submit':
        if (prev?.kind === 'type') prev.submit = true;
        else if (prev?.kind === 'click') prev.commit = true;
        if (prev) prev.t = e.t;
        break;
      case 'click':
        actions.push({ ...base, kind: 'click', commit: hasCommitWord(`${e.fingerprint?.name ?? ''} ${e.fingerprint?.text ?? ''}`, commitWords) });
        break;
      case 'select':
      case 'check':
        if (sameElement(prev, key, e.kind)) { prev!.value = e.value; prev!.t = e.t; break; }
        actions.push({ ...base, kind: e.kind, value: e.value });
        break;
    }
  }
  const urls = [rec.url, ...actions.flatMap((a) => [a.url, a.navigatesTo ?? ''])];
  return { startUrl: rec.url, actions, loop: findLoop(actions), masked, sites: sitePatterns(urls) };
}

const sig = (a: RecordedAction) => `${a.kind}|${a.element ?? a.url}|${a.submit ? 's' : ''}`;

/** The repeated block covering most actions whose first typing differs between repeats (a `forEach` candidate). */
export function findLoop(actions: RecordedAction[]): RecordingLoop | undefined {
  const sigs = actions.map(sig);
  const same = (a: number, b: number, len: number) => sigs.slice(a, a + len).every((s, i) => s === sigs[b + i]);
  let best: RecordingLoop | undefined;
  for (let len = 1; len * 2 <= actions.length; len++) {
    for (let start = 0; start + 2 * len <= actions.length; start++) {
      let times = 1;
      while (start + (times + 1) * len <= actions.length && same(start, start + times * len, len)) times++;
      const typeAt = actions.slice(start, start + len).findIndex((a) => a.kind === 'type');
      if (times < 2 || typeAt < 0) continue;
      const values = Array.from({ length: times }, (_, j) => actions[start + j * len + typeAt]?.value ?? '');
      if (new Set(values).size < 2) continue;
      if (!best || len * times > best.length * best.times) best = { start, length: len, times, typeAt, values };
    }
  }
  return best;
}

/** One match pattern per origin: the deepest common path prefix of every recorded URL, e.g. `https://h/demo/shop*`. */
export function sitePatterns(urls: string[]): string[] {
  const byOrigin = new Map<string, string[][]>();
  for (const u of urls) {
    let url: URL;
    try { url = new URL(u); } catch { continue; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
    const segs = url.pathname.split('/').filter(Boolean);
    byOrigin.set(url.origin, [...(byOrigin.get(url.origin) ?? []), segs]);
  }
  return [...byOrigin].map(([origin, paths]) => {
    const common: string[] = [];
    for (let i = 0; paths.every((p) => p[i] !== undefined && p[i] === paths[0]![i]); i++) common.push(paths[0]![i]!);
    return common.length ? `${origin}/${common.join('/')}*` : `${origin}/*`;
  });
}

// ---- Skeleton ---------------------------------------------------------------

export interface TargetSource { locator?: Locator; fingerprint?: Fingerprint; commit: boolean }

export interface RecordingSkeleton {
  recipe: Recipe;
  /** Recorded locator and fingerprint per target key: the creator binding, and the commit marks code enforces. */
  sources: Record<string, TargetSource>;
}

export const RECORDING_BINDING = 'site';
const REGION_WORDS: Record<string, string> = { header: 'header', nav: 'navigation', main: 'main area', aside: 'side panel', footer: 'footer', dialog: 'dialog' };

function camel(text: string): string {
  const words = text.replace(/\(.*?\)/g, ' ').toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const s = words.map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w)).join('').slice(0, 24);
  return /^[a-z]/.test(s) ? s : '';
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The leading path made only of characters that mean the same as a substring and as a regex. */
const safePath = (u: string): string => {
  try { return /^[A-Za-z0-9/_-]*/.exec(new URL(u).pathname)?.[0] ?? ''; } catch { return ''; }
};
const commonPrefix = (xs: string[]) => xs.reduce((p, x) => { let i = 0; while (i < p.length && p[i] === x[i]) i++; return p.slice(0, i); });

function stripQuery(u: string): string {
  try { const url = new URL(u); return `${url.origin}${url.pathname}`; } catch { return u; }
}

/** Builds a valid act recipe from the summary. Typed values become inputs without defaults (they may be personal). */
export function recordingSkeleton(sum: RecordingSummary): RecordingSkeleton {
  const { actions, loop } = sum;
  const inLoop = (i: number) => loop !== undefined && i >= loop.start && i < loop.start + loop.length * loop.times;
  const offset = (i: number) => (loop ? (i - loop.start) % loop.length : 0);

  // Targets: one per element; loop elements whose name changes per repeat get a generic description.
  const targetOf = new Map<string, string>();
  const targets: Record<string, TargetDef> = {};
  const sources: Record<string, TargetSource> = {};
  const used = new Set<string>();
  actions.forEach((a, i) => {
    if (!a.element || a.kind === 'press' || a.kind === 'navigate') return;
    let key = targetOf.get(a.element);
    if (!key) {
      const fp = a.fingerprint;
      const varies = inLoop(i) && loop !== undefined &&
        new Set(Array.from({ length: loop.times }, (_, j) => actions[loop.start + j * loop.length + offset(i)]?.fingerprint?.name)).size > 1;
      const role = fp?.role ?? 'generic';
      const base = (varies ? `item${role[0]!.toUpperCase()}${role.slice(1)}` : camel(fp?.name ?? '')) || role;
      key = base;
      for (let n = 2; used.has(key); n++) key = `${base}${n}`;
      used.add(key);
      targetOf.set(a.element, key);
      const where = fp && REGION_WORDS[fp.region] ? ` in the ${REGION_WORDS[fp.region]}` : '';
      const description = !fp ? `The element at ${a.locator?.css ?? 'this place'}`
        : varies ? `The ${role} the user picked for each item${where} (first: "${fp.name}")`
        : `The ${role} "${fp.name}"${where}`;
      targets[key] = { description: clip(description, 160), ...(fp && fp.role !== 'generic' && { role: fp.role }), binding: RECORDING_BINDING };
      sources[key] = { ...(a.locator && { locator: a.locator }), ...(fp && { fingerprint: fp }), commit: false };
    }
    if (a.commit) { targets[key]!.commit = true; sources[key]!.commit = true; }
  });

  // Inputs: the start page, the loop list, and one text input per other typing.
  const inputs: InputDef[] = [{ key: 'startUrl', label: 'Start page', kind: 'url', required: true, scope: 'install', default: stripQuery(sum.startUrl) }];
  const textInput = new Map<number, string>();
  if (loop) {
    const name = actions[loop.start + loop.typeAt]?.fingerprint?.name;
    inputs.push({ key: 'items', label: clip(name ? `Items to enter in "${name}"` : 'Items', 80), kind: 'list', required: true, scope: 'install' });
  }
  actions.forEach((a, i) => {
    if (a.kind !== 'type' || (inLoop(i) && (i - loop!.start >= loop!.length || offset(i) === loop!.typeAt))) return;
    const key = `${targetOf.get(a.element ?? '') ?? 'field'}Text`.slice(0, 32);
    let k = key;
    for (let n = 2; inputs.some((x) => x.key === k); n++) k = `${key.slice(0, 30)}${n}`;
    textInput.set(i, k);
    inputs.push({ key: k, label: clip(a.fingerprint?.name ? `Text for "${a.fingerprint.name}"` : 'Text to enter', 80), kind: 'text', required: true, scope: 'install' });
  });

  const assertAfter = (i: number): ActSubStep[] => {
    const a = actions[i]!;
    if (!a.navigatesTo || a.kind === 'navigate') return [];
    const paths = inLoop(i) ? Array.from({ length: loop!.times }, (_, j) => actions[loop!.start + j * loop!.length + offset(i)]?.navigatesTo ?? '') : [a.navigatesTo];
    const path = commonPrefix(paths.map(safePath));
    return path.length > 1 ? [{ kind: 'act.assert', with: { urlMatches: path } }] : [];
  };

  const mainStep = (i: number): ActSubStep => {
    const a = actions[i]!;
    const target = a.element ? targetOf.get(a.element) : undefined;
    switch (a.kind) {
      case 'click': return { kind: 'act.click', target };
      case 'type': {
        const text = loop && inLoop(i) && offset(i) === loop.typeAt ? '{{item}}' : `{{inputs.${textInput.get(i)}}}`;
        return { kind: 'act.type', target, with: a.submit ? { text, submit: true } : { text } };
      }
      case 'select': return { kind: 'act.select', target, with: { option: a.value ?? '' } };
      case 'check': return { kind: 'act.check', target, with: { checked: a.value !== 'false' } };
      case 'press': return { kind: 'act.press', with: { key: a.value ?? 'Enter' } };
      case 'navigate': return { kind: 'act.navigate', with: { url: a.url } };
    }
  };
  const stepsFor = (i: number): ActSubStep[] => [mainStep(i), ...assertAfter(i)];

  const steps: Step[] = [{ id: 'open', kind: 'act.open', with: { url: '{{inputs.startUrl}}' } }];
  let n = 0;
  const withId = (s: ActSubStep): Step => ({ id: `${s.kind.slice(4)}${++n}`, ...s }) as Step;
  for (let i = 0; i < actions.length;) {
    if (loop && i === loop.start) {
      const sub = Array.from({ length: loop.length }, (_, p) => stepsFor(loop.start + p)).flat();
      steps.push({ id: 'eachItem', kind: 'act.sequence', forEach: '{{inputs.items}}', with: { steps: sub as unknown as Json[] } });
      i += loop.length * loop.times;
      continue;
    }
    steps.push(...stepsFor(i).map(withId));
    i++;
  }

  const host = (() => { try { return new URL(sum.startUrl).host; } catch { return 'the site'; } })();
  const keys = Object.keys(targets);
  const recipe: Recipe = {
    specVersion: 1, id: 'recorded-automation', version: '0.1.0',
    title: 'Recorded automation',
    description: clip(`Repeats the steps you recorded on ${host}.`, 400),
    kind: 'act', category: 'productivity',
    trigger: { type: 'manual' },
    permissions: ['act.sites', 'cloud.ai'],
    sites: sum.sites,
    inputs,
    ...(keys.length && {
      targets,
      setup: { bindings: [{ id: RECORDING_BINDING, purpose: 'Find the controls this automation uses on your site', page: '{{inputs.startUrl}}', kind: 'targets', targets: keys }] },
    }),
    steps,
  };
  return { recipe, sources };
}

/** Code keeps every recorded commit mark, whatever the model wrote. Mutates the parsed draft before validation. */
export function enforceRecordedCommits(draft: unknown, sources: Record<string, TargetSource>): void {
  if (!isPlainObject(draft) || !isPlainObject(draft.targets)) return;
  for (const [key, s] of Object.entries(sources)) {
    const t = Object.hasOwn(draft.targets, key) ? draft.targets[key] : undefined;
    if (s.commit && isPlainObject(t)) t.commit = true;
  }
}

/** Creator bindings for Studio tests (storage `creatorBindings:<draftId>`), from the recorded locators. */
export function creatorBindings(recipe: Recipe, sources: Record<string, TargetSource>, url: string, now: number): Binding[] {
  const byBinding = new Map<string, Binding['locators']>();
  for (const [key, t] of Object.entries(recipe.targets ?? {})) {
    const s = Object.hasOwn(sources, key) ? sources[key] : undefined;
    if (!s?.locator || !s.fingerprint) continue;
    byBinding.set(t.binding, { ...byBinding.get(t.binding), [key]: { locator: s.locator, fingerprint: s.fingerprint } });
  }
  return [...byBinding].map(([bindingId, locators]) => BindingSchema.parse({
    recipeId: recipe.id, recipeVersion: recipe.version, bindingId, url, locators,
    createdAt: now, createdBy: 'L0', tested: { at: now, pageHash: '' }, status: 'ok', staleCount: 0,
  }));
}

export interface FromRecordingResult { recipe: Recipe; creatorBindings: Binding[]; summary: RecordingSummary }

/** Pre-process in code, one L2 call for names and descriptions, enforce commits, validate, repair. */
export async function fromRecording(
  deps: BuilderDeps, recording: Recording, opts: { description?: string } = {},
): Promise<Result<FromRecordingResult, DraftError>> {
  const parsed = RecordingSchema.safeParse(recording);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({ rule: 1, path: i.path.join('.'), message: i.message }));
    return err({ code: 'INVALID_RECIPE', message: 'The recording is malformed.', issues });
  }
  const summary = preprocessRecording(parsed.data, deps.commitWords);
  const skeleton = recordingSkeleton(summary);
  const ask = cloudCaller(deps, 'recording', 'Turn your recording into a recipe');
  const r = await withRepairs(
    (repair) => ask(buildRecordingPrompt({ summary, skeleton: skeleton.recipe, description: opts.description, repair }), RECORDING_OUT),
    (reply) => checkRecipeReply(reply, deps.validate, (d) => enforceRecordedCommits(d, skeleton.sources)),
  );
  if (!r.ok) return r;
  const now = (deps.now ?? Date.now)();
  return ok({ recipe: r.value, creatorBindings: creatorBindings(r.value, skeleton.sources, summary.startUrl, now), summary });
}
