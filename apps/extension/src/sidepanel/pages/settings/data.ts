// Settings data helpers: quota usage rows (LLD §14.6), export of everything this device stores (one JSON file),
// and clearing it (storage, scheduled alarms, screenshots). Nothing here leaves the device.
import type { QuotaLimits, QuotaStore } from '@once/ai';
import { idbScreenBackend, type ScreenBackend } from '../../../shared/idb';
import type { InstalledRecipe } from '../../../shared/keys';
import { send } from '../../../shared/messages';
import { local } from '../../../shared/storage';

export interface QuotaRow { id: string; label: string; used: number; limit: number }

/** Cloud AI use against the client quotas: runs today, Studio builds today, setup per install, repairs this week. */
export async function quotaUsage(quota: QuotaStore, limits: QuotaLimits, installed: Record<string, Pick<InstalledRecipe, 'recipe'>>): Promise<QuotaRow[]> {
  const row = async (id: string, label: string, limit: number, left: Promise<number>): Promise<QuotaRow> =>
    ({ id, label, limit, used: Math.min(limit, Math.max(0, limit - (await left))) });
  const rows = [
    row('run', 'Cloud AI in runs, today', limits.userDailyCloud, quota.remaining('run')),
    row('build', 'Studio builder calls, today', limits.creatorDailyBuild, quota.remaining('build')),
  ];
  for (const [id, inst] of Object.entries(installed)) {
    const name = inst.recipe?.title ?? id;
    rows.push(row(`setup:${id}`, `Setup for ${name}`, limits.setupPerInstall, quota.remaining('setup', { installId: id })));
    rows.push(row(`heal:${id}`, `Repairs for ${name}, this week`, limits.healPerInstallWeek, quota.remaining('heal', { installId: id })));
  }
  return Promise.all(rows);
}

export const EXPORT_FORMAT = 'once-export';

/** Everything in chrome.storage.local, as one JSON document. Screenshots (IndexedDB) are not included. */
export async function exportData(now = Date.now): Promise<{ json: string; filename: string }> {
  const data = await chrome.storage.local.get(null);
  const at = new Date(now());
  const json = JSON.stringify({ format: EXPORT_FORMAT, exportedAt: at.toISOString(), data }, null, 2);
  return { json, filename: `once-data-${at.toISOString().slice(0, 10)}.json` };
}

/** Saves text as a file from the side panel page (no downloads permission needed for an anchor download). */
export function saveFile(text: string, filename: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Removes all local data: scheduled runs (alarms) first so nothing fires on half-deleted state, then storage and
 * screenshots. The service worker is told schedules changed. Store data (listings, reviews, orders) is untouched.
 */
export async function clearData(screens: ScreenBackend = idbScreenBackend()): Promise<void> {
  const alarms = await chrome.alarms.getAll();
  await Promise.all(alarms.filter((a) => a.name.startsWith('recipe:')).map((a) => chrome.alarms.clear(a.name)));
  await chrome.storage.local.clear();
  try {
    const ids = await screens.idsByUse();
    if (ids.length) await screens.delete(ids);
  } catch {
    // No IndexedDB in this context: nothing stored there.
  }
  await send('sw', { t: 'SCHEDULES_CHANGED' }, { timeoutMs: 2_000 });
}

export const installedRecipes = async (): Promise<Record<string, InstalledRecipe>> => (await local.get('installed')) ?? {};
