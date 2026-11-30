// Store updates for installed automations (PLAN §8.1, §8.2). When the side panel opens (at most every few hours)
// each installed recipe's listing is checked for a newer latestVersion:
// - nothing more to allow, no new required settings, the same setup → it updates on its own (settings, bindings,
//   on/off and driver kept; bindings are checked on the next run as on every run, and repaired if they went stale);
// - otherwise the update waits: the Library shows "Update … needs your OK" with a link to the update screen
//   (#/install/:id: what changed, re-approve, set up again) and one Inbox item says why.
import { useEffect } from 'react';
import type { Recipe } from '@once/spec';
import { addInboxItem } from '../../../shared/inbox';
import type { InstalledRecipe, UpdateFlag } from '../../../shared/keys';
import { local } from '../../../shared/storage';
import type { StoreApi } from '../../state/services';
import { compareSemver, initialValues, inputDefs, parseInputs } from '../install/install-flow';
import { originsFor, permissionDiff, permissionText } from '../install/permissions';
import { patchInstalled } from './installed';

/** The check runs on panel open at most this often. */
export const UPDATE_CHECK_MS = 6 * 3_600_000;

export type UpdateStore = Pick<StoreApi, 'getListing' | 'getVersion'> & Partial<Pick<StoreApi, 'recordInstall'>>;

export interface UpdateReport { applied: string[]; flagged: string[] }

/** Why `next` can't replace `inst` without the person: more permissions or sites, new required settings, new setup. */
export function updateBlockers(inst: InstalledRecipe, next: Recipe): string[] {
  const out: string[] = [];
  const diff = permissionDiff(inst.recipe, next);
  for (const p of diff.added) out.push(`New: ${permissionText(p, next)}`);
  for (const s of diff.addedSites) out.push(`New site: ${s}`);
  const had = new Set(originsFor(inst.recipe, inst.inputs));
  const newOrigins = originsFor(next, inst.inputs).filter((o) => !had.has(o));
  if (newOrigins.length && !diff.addedSites.length) out.push(`New site access: ${newOrigins.join(', ')}`);
  const defs = inputDefs(next, 'install');
  const filled = parseInputs(defs, initialValues(defs, inst.inputs));
  if (!filled.ok) out.push(`New settings: ${defs.filter((d) => filled.error[d.key]).map((d) => d.label).join(', ')}`);
  const setup = (r: Recipe) => JSON.stringify({ setup: r.setup ?? null, targets: r.targets ?? null });
  if (setup(inst.recipe) !== setup(next)) out.push('It needs to be set up again');
  return out;
}

/** Checks every installed recipe against the store once. Never throws; a recipe the store can't answer for is skipped. */
export async function checkUpdates(store: UpdateStore, now = Date.now()): Promise<UpdateReport> {
  const report: UpdateReport = { applied: [], flagged: [] };
  const installed = (await local.get('installed')) ?? {};
  const before = (await local.get('updates'))?.flagged ?? {};
  const flagged: Record<string, UpdateFlag> = {};
  for (const inst of Object.values(installed)) {
    const id = inst.recipe.id;
    const l = await store.getListing(id);
    if (!l.ok) { if (before[id]) flagged[id] = before[id]; continue; }
    const latest = l.value.latestVersion;
    if (compareSemver(latest, inst.version) <= 0) continue;
    const v = await store.getVersion(id, latest);
    if (!v.ok) continue;
    const reasons = updateBlockers(inst, v.value.recipe);
    if (reasons.length) {
      flagged[id] = { version: latest, reasons };
      report.flagged.push(id);
      if (before[id]?.version !== latest) {
        await addInboxItem({
          kind: 'info', recipeId: id, title: `${inst.recipe.title} ${latest} needs your OK`.slice(0, 200),
          body: `${reasons.join('. ')}. Open it in the Library and choose Review update.`.slice(0, 2000),
        }, now);
      }
      continue;
    }
    await patchInstalled(id, { recipe: v.value.recipe, hash: v.value.contentHash, version: latest });
    report.applied.push(id);
    const rec = await store.recordInstall?.({ recipeId: id, version: latest });
    if (rec && !rec.ok) console.warn(`[once] update not counted: ${rec.error.message}`);
    await addInboxItem({
      kind: 'info', recipeId: id, title: `${inst.recipe.title} updated to ${latest}`.slice(0, 200),
      body: (v.value.changelog || 'No changelog.').slice(0, 2000),
    }, now);
  }
  await local.set('updates', { checkedAt: now, flagged });
  return report;
}

/** Runs the check when the panel opens, unless it ran in the last UPDATE_CHECK_MS. */
export function useUpdateCheck(store: UpdateStore | null): void {
  useEffect(() => {
    if (!store) return;
    void (async () => {
      const last = (await local.get('updates'))?.checkedAt ?? 0;
      if (Date.now() - last >= UPDATE_CHECK_MS) await checkUpdates(store);
    })().catch((e: unknown) => console.warn('[once] update check failed', e));
  }, [store]);
}
