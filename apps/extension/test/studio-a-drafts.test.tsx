// D6 Studio drafts. E2E-12 in unit form: create a draft, reload the panel, it is still there; a remix sets
// `parent`. Also: the draft store (ids, autosave, delete) and the Studio tabs reading one shared store.
import { afterEach, describe, expect, it } from 'vitest';
import { ok } from '@once/spec';
import type { Version } from '@once/store-client';
import {
  blankRecipe, createDraft, deleteDraft, getCreatorBindings, getDraft, listDrafts, newDraftId, saveRecipe, setCreatorBindings,
  updateDraft, type StudioDraft,
} from '../src/sidepanel/state/studio-drafts';
import { validateRecipe } from '@once/spec';
import { fakeStore } from './shell-fixtures';
import { byText, click, dataRecipe, productBinding, typeInto, type Mounted } from './studio-b-fixtures';
import { heading, renderStudio, settle, studioApp } from './studio-a-fixtures';

let view: Mounted | undefined;
afterEach(() => { view?.unmount(); view = undefined; document.body.innerHTML = ''; });

const stored = async (): Promise<Record<string, StudioDraft>> => ((await chrome.storage.local.get('drafts')) as { drafts?: Record<string, StudioDraft> }).drafts ?? {};

describe('draft store', () => {
  it('a blank draft holds a valid recipe whose id is the draft id', async () => {
    const id = await createDraft({ source: 'describe' }, () => 5);
    const d = (await getDraft(id))!;
    expect(id).toBe('my-recipe');
    expect(d).toMatchObject({ source: 'describe', updatedAt: 5, testCases: [] });
    expect(d.recipe.id).toBe(id);
    expect(validateRecipe(blankRecipe(id)).ok).toBe(true);
    expect(await createDraft({ source: 'record' })).toBe('my-recipe-2');
  });

  it('new ids are recipe ids, unique and derived from the recipe', () => {
    expect(newDraftId(() => false, 'Price check!')).toBe('price-check');
    expect(newDraftId((c) => c === 'price-check', 'price-check')).toBe('price-check-2');
    expect(newDraftId(() => false, '')).toBe('my-recipe');
  });

  it('saveRecipe stores only a recipe with the Recipe shape', async () => {
    const id = await createDraft({ source: 'blank', recipe: dataRecipe() });
    expect(await saveRecipe(id, { ...dataRecipe(), title: 'Renamed' })).toBe(true);
    expect((await getDraft(id))!.recipe.title).toBe('Renamed');
    expect(await saveRecipe(id, { ...dataRecipe(), steps: [] })).toBe(false);
    expect(await saveRecipe(id, 'not a recipe')).toBe(false);
    expect((await getDraft(id))!.recipe.title).toBe('Renamed');
  });

  it('lists newest first, updates, and deletes a draft with its creator bindings', async () => {
    const a = await createDraft({ source: 'blank' }, () => 1);
    const b = await createDraft({ source: 'blank' }, () => 2);
    await setCreatorBindings(a, { product: productBinding() });
    expect((await listDrafts()).map((x) => x.id)).toEqual([b, a]);
    await updateDraft(a, (d) => d, () => 3);
    expect((await listDrafts()).map((x) => x.id)).toEqual([a, b]);
    await deleteDraft(a);
    expect(await getDraft(a)).toBeUndefined();
    expect(await getCreatorBindings(a)).toEqual({});
    await expect(updateDraft(a, (d) => d)).rejects.toThrow(/not found/);
  });
});

describe('Drafts page (E2E-12)', () => {
  it('creates a draft from "Describe it", autosaves the description, and still lists it after a reload', async () => {
    view = await renderStudio('/studio');
    expect(view.el.textContent).toContain('No drafts yet');
    await click(byText(view.el, 'Describe it'));
    expect(heading(view.el)).toBe('Build');
    const ids = Object.keys(await stored());
    expect(ids).toEqual(['my-recipe']);

    await typeInto(view.el.querySelector('#build-desc'), 'Tell me when the kettle gets cheaper.');
    await settle();
    expect((await stored())['my-recipe']!.brief?.description).toBe('Tell me when the kettle gets cheaper.');

    // "Reload": a fresh panel over the same storage.
    view.unmount();
    view = await renderStudio('/studio');
    const row = view.el.querySelector('[data-draft="my-recipe"]')!;
    expect(row.textContent).toContain('Untitled recipe');
    await click(row.querySelector('a'));
    expect(heading(view.el)).toBe('Build');
    expect((view.el.querySelector('#build-desc') as HTMLTextAreaElement).value).toBe('Tell me when the kettle gets cheaper.');
  });

  it('remix copies a listing version into a draft with parent set (E2E-12)', async () => {
    const version = { version: '1.2.0', recipe: dataRecipe(), testCases: [], contentHash: 'a'.repeat(64) } as unknown as Version;
    const asked: string[] = [];
    const store = fakeStore({ getVersion: async (id: string) => { asked.push(id); return ok(version); } } as never);
    view = await renderStudio('/studio', studioApp({ store }));
    await click(byText(view.el, 'Remix from the store'));
    await typeInto(view.el.querySelector('#remix-from'), 'https://once.example/store/l/price-check');
    await click(byText(view.el, 'Copy into a draft'));
    expect(asked).toEqual(['price-check']);
    const d = (await stored())['price-check-remix']!;
    expect(d.parent).toEqual({ id: 'price-check', version: '1.2.0' });
    expect(d.recipe.id).toBe('price-check-remix');
    expect(heading(view.el)).toBe('Edit');

    view.unmount();
    view = await renderStudio('/studio');
    expect(view.el.querySelector('[data-draft="price-check-remix"]')!.textContent).toContain('Remix of price-check 1.2.0');
  });

  it('says why remix is unavailable without the store', async () => {
    view = await renderStudio('/studio');
    await click(byText(view.el, 'Remix from the store'));
    await typeInto(view.el.querySelector('#remix-from'), 'price-check');
    await click(byText(view.el, 'Copy into a draft'));
    expect(view.el.querySelector('[role="alert"]')!.textContent).toContain('fake: no store');
  });

  it('deletes a draft only after confirmation', async () => {
    await createDraft({ source: 'blank', recipe: dataRecipe() });
    view = await renderStudio('/studio');
    await click(view.el.querySelector('[aria-label="Delete draft Price check"]'));
    await click(byText(document.body, 'Keep it'));
    expect(Object.keys(await stored())).toEqual(['price-check']);
    await click(view.el.querySelector('[aria-label="Delete draft Price check"]'));
    await click(byText(document.querySelector('[role="alertdialog"]')!, 'Delete'));
    expect(await stored()).toEqual({});
    expect(view.el.textContent).toContain('No drafts yet');
  });
});
