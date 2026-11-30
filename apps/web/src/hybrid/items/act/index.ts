// "Do a task in a web app": two store items that hand off to the Once extension, which already has these act recipes,
// tab drivers, the locator engine, the site lock and confirm-before-commit. Install (and each later run) sends
// OPEN_INSTALL from the click, so the side panel opens on its install screen: permissions, settings, setup on this
// device first, then a dry run. This page never acts on a site.
import { createElement } from 'react';
import { err, type Result } from '@once/spec';
import type { CatalogItem } from '../../catalog';
import type { RunDeps } from '../../configure-price';
import type { RunOutcome } from '../../runs';
import { uid, type Install, type LedgerEntry } from '../../storage';
import type { ItemModule } from '..';
import { ActCard, OPENED } from './Card';
import { openActInstall } from './handoff';
import { ACT_TASKS, type ActRecipeId } from './tasks';

function entry(deps: RunDeps, inst: Install, at: number, recipeId: ActRecipeId, r: Result<void, string>): LedgerEntry {
  return {
    id: uid('run'), at, installId: inst.id, automation: inst.title, step: 'handoff', level: 'L0', ms: (deps.now ?? Date.now)() - at,
    ok: r.ok, result: r.ok ? OPENED : r.error, reason: `asked the Once extension to open its install screen for ${recipeId}`, calls: { L1: 0, L2: 0 },
  };
}

async function handOff(deps: RunDeps, inst: Install, recipeId: ActRecipeId, signal?: AbortSignal) {
  const at = (deps.now ?? Date.now)();
  const r = signal?.aborted ? err('Cancelled. Nothing was sent to the extension.') : await openActInstall(recipeId);
  return { r, entry: entry(deps, inst, at, recipeId, r), data: r.ok ? { recipeId, openedAt: at } : inst.state.data };
}

type Copy = Pick<CatalogItem, 'title' | 'blurb' | 'howItRuns'> & Pick<ItemModule, 'plan' | 'specs'>;

function actItem(id: CatalogItem['id'], recipeId: ActRecipeId, o: Copy): ItemModule {
  const { recipe, guard } = ACT_TASKS[recipeId];
  return {
    item: {
      id, kind: 'act', scheduled: false, recipe, fields: [],
      title: o.title, blurb: o.blurb, howItRuns: o.howItRuns,
      setupNote: `Install opens the Once extension's side panel on "Install ${recipe.title}". There you allow the site, fill in the details and watch a dry run before anything is turned on. Nothing runs from this page.`,
    },
    plan: o.plan,
    specs: o.specs,
    phaseText: { fetch: 'Opening the Once side panel on its install screen', done: 'Handed to the Once extension' },
    async setup({ deps, inst, phase, signal }) {
      phase('fetch');
      const h = await handOff(deps, inst, recipeId, signal);
      if (!h.r.ok) return { ok: false, error: h.r.error, entry: h.entry };
      phase('done');
      return {
        ok: true, entry: h.entry, state: { ...inst.state, data: { ...h.data } },
        message: `Once opened "Install ${recipe.title}", in its side panel or a new tab. Finish there.`,
        note: `${guard} It works only on ${recipe.sites!.join(', ')}.`,
      };
    },
    // The text is not used: the side panel asks for this task's own settings.
    async runText(deps, inst): Promise<RunOutcome> {
      const h = await handOff(deps, inst, recipeId);
      return {
        entry: h.entry,
        state: { ...inst.state, ...(h.data && { data: h.data }), last: { at: h.entry.at, ok: h.entry.ok, level: 'L0', result: h.entry.result } },
      };
    },
    Card: () => createElement(ActCard, { recipeId }),
  };
}

export const actShop = actItem('act', 'shop-reorder', {
  title: 'Reorder from Demo Shop',
  blurb: 'Searches the demo shop for your usual items, fills the cart and stops at Place order for you.',
  howItRuns: 'Setup: in the Once extension, Gemini Nano first · Runs: plain code clicks, Gemini Nano if the shop layout changed',
  plan: { setup: 'L1', every: 'L0', changed: 'L1' },
  specs: [['You give', 'a list of items'], ['Runs on', 'Demo Shop only'], ['Before Place order', 'always asks you']],
});

export const actForm = actItem('act-form', 'form-helper', {
  title: 'Fill a form on Demo Portal',
  blurb: 'Turns rough notes into a clear paragraph and types it into the demo portal form. You press Submit.',
  howItRuns: 'Setup: in the Once extension, Gemini Nano first · Runs: Gemini Nano writes the text, plain code types it',
  plan: { setup: 'L1', every: 'L1', changed: 'L1' },
  specs: [['You give', 'rough notes'], ['Runs on', 'Demo Portal only'], ['Submit', 'never pressed: you send it']],
});
