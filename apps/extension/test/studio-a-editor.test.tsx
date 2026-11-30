// D8 visual editor and D9 JSON view. E2E-14 in unit form (edit a step, see a validation issue, fix it), a form
// for every catalog kind, and the D9 rule: an invalid JSON edit shows issues and never overwrites the last valid
// recipe. Plus the pure editor logic (fields from params schemas, step operations, issue paths, line markers).
import { afterEach, describe, expect, it } from 'vitest';
import { CATALOG, STEP_KINDS, type Recipe, type StepKind } from '@once/spec';
import {
  addStep, changeKind, duplicateStep, issueLine, issuesAt, moveStep, newStep, paramFields, pathLines, removeStep, uniqueStepId,
} from '../src/sidepanel/state/studio-editor';
import type { StudioDraft } from '../src/sidepanel/state/studio-drafts';
import { actRecipe, byText, click, dataRecipe, flush, putDraft, typeInto, type Mounted } from './studio-b-fixtures';
import { heading, renderStudio, settle } from './studio-a-fixtures';

let view: Mounted | undefined;
afterEach(() => { view?.unmount(); view = undefined; document.body.innerHTML = ''; });

const storedRecipe = async (id = 'd1'): Promise<Recipe> => ((await chrome.storage.local.get('drafts')) as { drafts: Record<string, StudioDraft> }).drafts[id]!.recipe;
const field = (el: ParentNode, path: string) => el.querySelector<HTMLElement>(`[data-path="${path}"]`);
const control = (el: ParentNode, path: string) => field(el, path)?.querySelector<HTMLInputElement>('input, textarea, select') ?? null;
const status = (el: ParentNode) => el.querySelector('[data-testid="save-status"]')?.textContent ?? '';

describe('editor logic', () => {
  it('builds form fields from the catalog params schemas', () => {
    expect(paramFields('code.compare')).toEqual([
      { name: 'left', optional: false, type: 'json' },
      { name: 'op', optional: false, type: 'enum', options: ['eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'contains'] },
      { name: 'right', optional: false, type: 'json' },
    ]);
    expect(paramFields('act.type')).toEqual([
      { name: 'text', optional: false, type: 'text' },
      { name: 'clear', optional: true, type: 'bool' },
      { name: 'submit', optional: true, type: 'bool' },
    ]);
    expect(paramFields('code.show').map((f) => f.name)).toEqual(['text', 'json']);          // a refined schema
    expect(paramFields('act.assert').map((f) => f.name)).toEqual(['exists', 'textContains', 'urlMatches', 'valueEquals']);
    expect(paramFields('code.close_tabs')).toEqual([{ name: 'ids', optional: false, type: 'json' }]);
    expect(paramFields('ai.extract')).toEqual([]);
    expect(paramFields('act.click')).toEqual([]);
    expect(paramFields('nope.kind')).toEqual([]);
  });

  it('new steps have the catalog shape for every kind', () => {
    const r = actRecipe();
    for (const kind of STEP_KINDS) {
      const s = newStep(kind, r) as { kind: string; with?: Record<string, unknown>; target?: string; route?: string };
      expect(s.kind).toBe(kind);
      for (const f of paramFields(kind).filter((x) => !x.optional)) expect(s.with).toHaveProperty(f.name);
      if (CATALOG[kind].target === 'required') expect(s.target).toBe('addToCart');
      if (CATALOG[kind].family === 'ai') expect(s.route).toBe(CATALOG[kind].route);
    }
  });

  it('adds, moves, duplicates and removes steps with unique ids', () => {
    let r = dataRecipe();
    r = addStep(r, 'code.notify');
    expect(r.steps.map((s) => s.id)).toEqual(['page', 'facts', 'notify']);
    r = duplicateStep(r, 0);
    expect(r.steps.map((s) => s.id)).toEqual(['page', 'page_copy', 'facts', 'notify']);
    r = moveStep(r, 1, 1);
    expect(r.steps.map((s) => s.id)).toEqual(['page', 'facts', 'page_copy', 'notify']);
    expect(moveStep(r, 0, -1)).toBe(r);
    r = removeStep(r, 2);
    expect(r.steps.map((s) => s.id)).toEqual(['page', 'facts', 'notify']);
    expect(uniqueStepId(r, 'notify')).toBe('notify2');
  });

  it('changing a kind keeps the id, the common fields and the params that still fit', () => {
    const r = dataRecipe();
    const s = changeKind({ id: 'page', kind: 'code.fetch_page', with: { url: '{{inputs.url}}', selector: 'main' }, if: '{{inputs.url}}' }, 'code.read_page', r);
    expect(s).toEqual({ id: 'page', kind: 'code.read_page', with: { selector: 'main' }, if: '{{inputs.url}}' });
  });

  it('groups issues by path and finds the JSON line of a path', () => {
    const issues = [{ rule: 1, path: 'steps.1.instruction', message: 'a' }, { rule: 9, path: 'steps.10.with.url', message: 'b' }];
    expect(issuesAt(issues, 'steps.1')).toEqual([issues[0]]);
    const r = dataRecipe();
    const text = JSON.stringify(r, null, 2).split('\n');
    const lines = pathLines(r);
    expect(text[lines.get('steps.1.instruction')! - 1]).toContain('"instruction"');
    expect(text[lines.get('steps.0.with.url')! - 1]).toContain('"url": "{{inputs.url}}"');
    expect(issueLine(lines, 'steps.1.output.properties.nope')).toBe(lines.get('steps.1.output.properties'));
  });
});

describe('Editor page', () => {
  it('E2E-14: edit a step, see the validation issue at that field, fix it, and it autosaves', async () => {
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/edit');
    const el = view.el;
    expect(heading(el)).toBe('Edit');
    expect(status(el)).toBe('Saved. No problems found.');
    // Level and risk badges: the compiled extract is expected to need no model; it only reads.
    expect(el.querySelector('[data-step="facts"]')!.textContent).toMatch(/No model.*Read/);

    await typeInto(control(el, 'steps.0.with.url'), 'http://tracker.example/p');
    await flush();
    const err = field(el, 'steps.0.with.url')!.querySelector('[role="alert"]')!;
    expect(err.textContent).toMatch(/https|url input|address/i);
    expect(control(el, 'steps.0.with.url')!.getAttribute('aria-invalid')).toBe('true');

    await typeInto(control(el, 'steps.0.with.url'), '{{inputs.url}}');
    await settle();
    expect(field(el, 'steps.0.with.url')!.querySelector('[role="alert"]')).toBeNull();
    expect(status(el)).toBe('Saved. No problems found.');
    expect((await storedRecipe()).steps[0]).toMatchObject({ with: { url: '{{inputs.url}}' } });

    // A shape error (empty instruction) is shown but never saved over the last valid recipe.
    await typeInto(control(el, 'steps.1.instruction'), '');
    await settle();
    expect(field(el, 'steps.1.instruction')!.textContent).toMatch(/at least 1/);
    expect(status(el)).toMatch(/^Not saved/);
    expect((await storedRecipe()).steps[1]).toEqual(dataRecipe().steps[1]);
    await typeInto(control(el, 'steps.1.instruction'), 'Extract the price and stock.');
    await settle();
    expect((await storedRecipe()).steps[1]).toMatchObject({ instruction: 'Extract the price and stock.' });
  });

  it('adds, duplicates, reorders and removes steps', async () => {
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/edit');
    const el = view.el;
    const ids = () => [...el.querySelectorAll('[data-step]')].map((x) => x.getAttribute('data-step'));
    await click(el.querySelector('[aria-label="Duplicate page"]'));
    expect(ids()).toEqual(['page', 'page_copy', 'facts']);
    await click(el.querySelector('[aria-label="Move page_copy down"]'));
    expect(ids()).toEqual(['page', 'facts', 'page_copy']);
    await click(el.querySelector('[aria-label="Remove page_copy"]'));
    await typeInto(el.querySelector('#new-step-kind'), 'code.notify');
    await click(byText(el, 'Add step'));
    expect(ids()).toEqual(['page', 'facts', 'notify']);
    expect(field(el, 'steps.2.with.title')).not.toBeNull();
    await settle();
    expect((await storedRecipe()).steps.map((s) => s.id)).toEqual(['page', 'facts', 'notify']);
  });

  it('renders a form for every catalog kind', async () => {
    await putDraft('d1', { recipe: actRecipe() });
    view = await renderStudio('/studio/d1/edit');
    for (const kind of STEP_KINDS) {
      await typeInto(view.el.querySelector('#kind-0'), kind);
      const card = view.el.querySelector('[data-step]')!;
      expect((card.querySelector('#kind-0') as HTMLSelectElement).value, kind).toBe(kind);
      for (const f of paramFields(kind)) expect(field(card, `steps.0.with.${f.name}`), `${kind} ${f.name}`).not.toBeNull();
      const e = CATALOG[kind as StepKind];
      if (e.family === 'ai') expect(field(card, 'steps.0.instruction'), kind).not.toBeNull();
      if (e.target === 'required' || e.target === 'optional') expect(field(card, 'steps.0.target'), kind).not.toBeNull();
      if (!paramFields(kind).length && e.family !== 'ai') expect(card.textContent, kind).toContain('This step has no settings.');
    }
  });

  it('edits targets, inputs and the trigger with issues inline', async () => {
    await putDraft('d1', { recipe: actRecipe() });
    view = await renderStudio('/studio/d1/edit');
    const el = view.el;
    await typeInto(control(el, 'targets.addToCart.description'), '');
    await flush();
    expect(field(el, 'targets.addToCart.description')!.querySelector('[role="alert"]')).not.toBeNull();
    await typeInto(control(el, 'targets.addToCart.description'), 'The add to cart button');
    await click(byText(el, 'Add input'));
    expect(el.querySelector('[data-input="input2"]')).not.toBeNull();
    await typeInto(control(el, 'trigger.type'), 'schedule');
    expect(control(el, 'trigger.dailyAt')!.value).toBe('09:00');
    await settle();
    const r = await storedRecipe();
    expect(r.targets!.addToCart!.description).toBe('The add to cart button');
    expect(r.inputs.map((i) => i.key)).toEqual(['shopUrl', 'input2']);
    expect(r.trigger).toEqual({ type: 'schedule', dailyAt: '09:00' });
  });
});

describe('JSON view (D9)', () => {
  const text = (el: ParentNode) => el.querySelector<HTMLTextAreaElement>('textarea')!;
  const jstatus = (el: ParentNode) => el.querySelector('[data-testid="json-status"]')!.textContent;

  it('an invalid JSON edit shows the problem and does not overwrite the last valid recipe', async () => {
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/json');
    const el = view.el;
    expect(heading(el)).toBe('JSON');
    expect(JSON.parse(text(el).value)).toEqual(dataRecipe());

    await typeInto(text(el), '{ "title": ');
    await settle();
    expect(jstatus(el)).toMatch(/not valid JSON/);
    expect(el.textContent).toMatch(/Invalid JSON/);
    expect(await storedRecipe()).toEqual(dataRecipe());

    await typeInto(text(el), JSON.stringify({ ...dataRecipe(), steps: [] }, null, 2));
    await settle();
    expect(jstatus(el)).toMatch(/not a recipe yet/);
    expect(el.querySelector('[aria-label="Validation problems"]')!.textContent).toMatch(/Line \d+: steps/);
    expect(await storedRecipe()).toEqual(dataRecipe());
  });

  it('a valid edit is saved and shows in the visual editor (two-way sync), with live markers', async () => {
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/json');
    const changed = { ...dataRecipe(), title: 'Kettle price check', steps: [{ ...dataRecipe().steps[0]!, with: { url: 'http://tracker.example/' } }, dataRecipe().steps[1]!] };
    await typeInto(text(view.el), JSON.stringify(changed));
    await settle();
    expect((await storedRecipe()).title).toBe('Kettle price check');
    expect(jstatus(view.el)).toBe('Saved, with problems to fix.');
    expect(view.el.textContent).toContain('Press Format to see line numbers.');
    await click(byText(view.el, 'Format'));
    expect(text(view.el).value).toBe(JSON.stringify(changed, null, 2));
    expect(view.el.querySelector('[data-path="steps.0.with.url"]')!.textContent).toMatch(/^Line \d+: steps\.0\.with\.url/);

    // The editor tab reads the same draft.
    await click(view.el.querySelector('a[href$="/studio/d1/edit"]'));
    expect(heading(view.el)).toBe('Edit');
    expect(control(view.el, 'title')!.value).toBe('Kettle price check');
    await typeInto(control(view.el, 'title'), 'Kettle watch');
    await settle();
    await click(view.el.querySelector('a[href$="/studio/d1/json"]'));
    expect(JSON.parse(text(view.el).value).title).toBe('Kettle watch');
  });

  it('copies the JSON', async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    await putDraft('d1', { recipe: dataRecipe() });
    view = await renderStudio('/studio/d1/json');
    await click(byText(view.el, 'Copy'));
    expect(JSON.parse(copied[0]!)).toEqual(dataRecipe());
    expect(document.body.textContent).toContain('Recipe JSON copied.');
  });
});
