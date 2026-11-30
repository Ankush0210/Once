// Studio drafts (card D6, LLD §11.4): storage keys `drafts` and `creatorBindings:<draftId>`. One module for every
// Studio tab: list, create (describe / record / remix), delete, autosave, and a hook that keeps each tab in sync
// with edits made in the others. A remix draft carries `parent` (store/remix.ts creates it from a listing version).
import { useCallback, useEffect, useState } from 'react';
import { RECIPE_ID_PATTERN, RecipeSchema, type Binding, type Recipe, type Recording, type TestCase } from '@once/spec';
import { creatorBindingsKey, type Draft } from '../../shared/keys';
import { local } from '../../shared/storage';

/** What the Build tab keeps between visits: the description, the example-page choice and the recording. */
export interface DraftBrief { description?: string; usePage?: boolean; startUrl?: string; recording?: Recording }

/** A stored draft. `parent` is the listing version a remix came from; publishing records it as lineage. */
export interface StudioDraft extends Draft {
  parent?: { id: string; version: string };
  /** How the draft was started. */
  source?: 'describe' | 'record' | 'remix' | 'blank';
  brief?: DraftBrief;
}

// Same-context writes notify directly; storage.onChanged covers writes from other tabs and contexts.
const changed = new Set<() => void>();
const notify = () => changed.forEach((f) => f());

const all = async (): Promise<Record<string, StudioDraft>> => ((await local.get('drafts')) ?? {}) as Record<string, StudioDraft>;

export const getDraft = async (id: string): Promise<StudioDraft | undefined> => (await all())[id];

/** Drafts, most recently changed first. */
export async function listDrafts(): Promise<{ id: string; draft: StudioDraft }[]> {
  return Object.entries(await all()).map(([id, draft]) => ({ id, draft })).sort((a, b) => b.draft.updatedAt - a.draft.updatedAt);
}

/** A recipe that validates, for a draft that has nothing yet. The Build tab replaces it. */
export function blankRecipe(id: string): Recipe {
  return RecipeSchema.parse({
    specVersion: 1, id, version: '0.1.0', title: 'Untitled recipe', description: 'Describe what this recipe does.',
    kind: 'transform', category: 'productivity', trigger: { type: 'manual' }, permissions: [], inputs: [],
    steps: [{ id: 'show', kind: 'code.show', with: { text: 'Hello from your new recipe.' } }],
  });
}

/** `my-recipe`, then `my-recipe-2`, … ; also the new recipe's id. */
export function newDraftId(taken: (id: string) => boolean, base = 'my-recipe'): string {
  const stem = base.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 54) || 'my-recipe';
  for (let n = 1; ; n++) {
    const id = n === 1 ? stem : `${stem}-${n}`;
    if (!taken(id) && RECIPE_ID_PATTERN.test(id)) return id;
  }
}

export interface NewDraft { source: StudioDraft['source']; recipe?: Recipe; testCases?: TestCase[]; brief?: DraftBrief; parent?: StudioDraft['parent'] }

/** Creates a draft and returns its id (the id of its starting recipe). */
export async function createDraft(d: NewDraft, now = Date.now): Promise<string> {
  let id = '';
  await local.update('drafts', (prev = {}) => {
    id = newDraftId((c) => c in prev, d.recipe?.id);
    const draft: StudioDraft = {
      recipe: d.recipe ? { ...d.recipe, id } : blankRecipe(id), testCases: d.testCases ?? [], updatedAt: now(),
      ...(d.source ? { source: d.source } : {}), ...(d.brief ? { brief: d.brief } : {}), ...(d.parent ? { parent: d.parent } : {}),
    };
    return { ...prev, [id]: draft };
  });
  notify();
  return id;
}

/** Changes one draft; fails if it no longer exists (deleted in another tab). */
export async function updateDraft(id: string, fn: (d: StudioDraft) => StudioDraft, now = Date.now): Promise<StudioDraft> {
  let out: StudioDraft | undefined;
  await local.update('drafts', (prev = {}) => {
    const d = prev[id] as StudioDraft | undefined;
    if (!d) throw new Error(`draft ${id} not found`);
    out = { ...fn(d), updatedAt: now() };
    return { ...prev, [id]: out };
  });
  notify();
  return out!;
}

export async function deleteDraft(id: string): Promise<void> {
  await local.update('drafts', (prev = {}) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== id)));
  await local.remove(creatorBindingsKey(id));
  notify();
}

/**
 * Saves a recipe the editor or JSON view produced. Only a recipe with the Recipe shape is stored, so the draft
 * always holds the last recipe that parsed; validator issues (rules 2–14) are shown, not blocking.
 */
export async function saveRecipe(id: string, candidate: unknown): Promise<boolean> {
  const p = RecipeSchema.safeParse(candidate);
  if (!p.success) return false;
  await updateDraft(id, (d) => ({ ...d, recipe: p.data }));
  return true;
}

export const getCreatorBindings = async (id: string): Promise<Record<string, Binding>> => (await local.get(creatorBindingsKey(id))) ?? {};
export async function setCreatorBindings(id: string, b: Record<string, Binding>): Promise<void> {
  await local.set(creatorBindingsKey(id), b);
  notify();
}

/** Re-runs `reload` whenever drafts change in this context or in storage. */
function useDraftChanges(reload: () => void, keys: (k: string) => boolean) {
  useEffect(() => {
    reload();
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && Object.keys(changes).some(keys)) reload();
    };
    changed.add(reload);
    chrome.storage.onChanged?.addListener(onChange);
    return () => { changed.delete(reload); chrome.storage.onChanged?.removeListener(onChange); };
  }, [reload, keys]);
}

/** The draft and its creator bindings, reloaded whenever either key changes. */
export function useDraft(id: string): { draft: StudioDraft | undefined; bindings: Record<string, Binding>; loaded: boolean; reload: () => Promise<void> } {
  const [state, setState] = useState<{ draft?: StudioDraft; bindings: Record<string, Binding>; loaded: boolean }>({ bindings: {}, loaded: false });
  const reload = useCallback(async () => {
    const [draft, bindings] = await Promise.all([getDraft(id), getCreatorBindings(id)]);
    setState({ draft, bindings, loaded: true });
  }, [id]);
  const keys = useCallback((k: string) => k === 'drafts' || k === creatorBindingsKey(id), [id]);
  const run = useCallback(() => void reload(), [reload]);
  useDraftChanges(run, keys);
  return { draft: state.draft, bindings: state.bindings, loaded: state.loaded, reload };
}

const isDrafts = (k: string) => k === 'drafts';

/** Every draft, newest first; null while loading. */
export function useDrafts(): { id: string; draft: StudioDraft }[] | null {
  const [list, setList] = useState<{ id: string; draft: StudioDraft }[] | null>(null);
  const reload = useCallback(() => void listDrafts().then(setList), []);
  useDraftChanges(reload, isDrafts);
  return list;
}

/**
 * Calls `save(value)` once `value` has been stable for `ms`, and on unmount if a save is still pending, so
 * leaving a tab never loses an edit. `value === undefined` means nothing to save.
 */
export function useAutosave<T>(value: T | undefined, save: (v: T) => Promise<unknown>, ms = 400): void {
  const [pending] = useState(() => ({ v: undefined as T | undefined, timer: undefined as ReturnType<typeof setTimeout> | undefined, save }));
  pending.save = save;
  useEffect(() => {
    if (value === undefined) return;
    pending.v = value;
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => { const v = pending.v; pending.v = undefined; if (v !== undefined) void pending.save(v); }, ms);
  }, [value, ms, pending]);
  useEffect(() => () => {
    clearTimeout(pending.timer);
    if (pending.v !== undefined) void pending.save(pending.v);
  }, [pending]);
}
