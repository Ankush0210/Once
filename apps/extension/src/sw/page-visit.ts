// page_visit triggers (PLAN §9.1, LLD §11.5): when a tab finishes loading a page that matches an enabled recipe's
// trigger.urlPatterns, and Chrome granted that site at install, the service worker starts a background run with
// the page URL ({{trigger.url}}) and the tab (code.read_page reads it). Act recipes need "unattended" on, as for
// schedules. Tabs a run opened itself never trigger anything, and a page that fires "complete" twice runs once.
import type { InstalledRecipe } from '../shared/keys';
import { grantedOnlyForReading } from '../shared/site-access';
import { local, session } from '../shared/storage';
import { toOffscreen } from './router';

/** The same load reported again within this window is one visit. */
export const REPEAT_MS = 3_000;

const esc = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/** Chrome-style URL pattern with `*` wildcards (`*://news.example/*`, `http://localhost:5174/demo-pages/article*`). */
export function urlMatchesPattern(url: string, pattern: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  const p = pattern.trim().replace(/^\*:\/\//, 'http*://');
  return new RegExp(`^${p.split('*').map(esc).join('.*')}$`, 'i').test(url);
}

/** Recipes that may run on their own for a visit to `url`. */
export function pageVisitRecipes(installed: Record<string, InstalledRecipe>, url: string): InstalledRecipe[] {
  return Object.values(installed).filter((i) => {
    const t = i.recipe.trigger;
    if (!i.enabled || t.type !== 'page_visit') return false;
    if (i.recipe.kind === 'act' && !(i.unattended && i.recipe.permissions.includes('act.unattended'))) return false;
    return t.urlPatterns.some((p) => urlMatchesPattern(url, p));
  });
}

/** Granted for recipes: a site the person allowed only for reading prices (site-access window) does not count. */
async function siteGranted(url: string): Promise<boolean> {
  try {
    const u = new URL(url);
    const origin = `${u.protocol}//${u.host}/*`;
    return await chrome.permissions.contains({ origins: [origin] }) && !(await grantedOnlyForReading(origin));
  } catch {
    return false;
  }
}

const recent = new Map<number, { url: string; at: number }>();

/** One loaded page. Returns the recipes it started. */
export async function onPageVisit(tabId: number, url: string, now = Date.now()): Promise<string[]> {
  const last = recent.get(tabId);
  if (last && last.url === url && now - last.at < REPEAT_MS) return [];
  recent.set(tabId, { url, at: now });
  const runTabs = (await session.get('runTabs')) ?? {};
  if (Object.values(runTabs).some((ids) => ids.includes(tabId))) return [];
  const matches = pageVisitRecipes((await local.get('installed')) ?? {}, url);
  if (!matches.length || !(await siteGranted(url))) return [];
  const started: string[] = [];
  for (const inst of matches) {
    const r = await toOffscreen({ t: 'RUN', recipeId: inst.recipe.id, mode: 'background', triggerUrl: url, tabId });
    if (r.ok) started.push(inst.recipe.id);
    else console.error(`[once] page visit run of ${inst.recipe.id} did not start: ${r.error.message}`);
  }
  return started;
}

export function initPageVisits(): void {
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status === 'complete' && tab.url) void onPageVisit(tabId, tab.url);
  });
  chrome.tabs.onRemoved.addListener((tabId) => { recent.delete(tabId); });
}
