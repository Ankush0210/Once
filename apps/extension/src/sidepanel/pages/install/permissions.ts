// Chrome permissions for an installed recipe (E6, LLD §3.2, §11.1): which optional APIs and host origins it needs,
// asking for them, the diff between two versions (updates), and giving back what nothing else uses (uninstall).
import { describePermission, fetchOrigins, PERMISSIONS, type Json, type Permission, type Recipe } from '@once/spec';
import { approvedByInstall } from '../../../shared/site-access';

/** The manifest's optional_permissions that a recipe may ask for at install. `debugger` is asked for only when
 *  the person picks the cdp driver in the Library. */
export const OPTIONAL_APIS = ['tabs', 'downloads', 'clipboardWrite'] as const;

export interface PermissionAsk { permissions: string[]; origins: string[] }

/** `https://shop.example/a/*` → `https://shop.example/*` (Chrome grants hosts, not paths). */
export function originPattern(urlOrPattern: string): string | undefined {
  const m = /^(https?|\*):\/\/([^/?#\s]+)/i.exec(urlOrPattern.trim());
  return m ? `${m[1]!.toLowerCase()}://${m[2]!.toLowerCase()}/*` : undefined;
}

const uniq = (xs: (string | undefined)[]): string[] => [...new Set(xs.filter((x): x is string => !!x))].sort();

/** Values of the recipe's URL inputs. */
export function urlInputs(recipe: Pick<Recipe, 'inputs'>, inputs: Record<string, Json>): string[] {
  return recipe.inputs.filter((d) => d.kind === 'url').map((d) => inputs[d.key]).filter((v): v is string => typeof v === 'string' && v !== '');
}

type PermRecipe = Pick<Recipe, 'permissions' | 'sites' | 'inputs' | 'trigger' | 'steps'>;

/** Hosts the recipe's fetch steps reach (literal fetch URLs and url inputs), for "Check these sites: …". */
export const fetchHosts = (recipe: Pick<Recipe, 'steps' | 'inputs'>, inputs: Record<string, Json> = {}): string[] =>
  fetchOrigins(recipe, inputs).map((o) => new URL(o).host);

/** Host origins the recipe needs, from `sites` (act.sites), URL inputs and fetch hosts (net.fetch) and page_visit patterns. */
export function originsFor(recipe: PermRecipe, inputs: Record<string, Json> = {}): string[] {
  const out: (string | undefined)[] = [];
  for (const p of recipe.permissions) {
    const hosts = PERMISSIONS[p].hosts;
    if (hosts === 'sites') out.push(...(recipe.sites ?? []).map(originPattern));
    if (hosts === 'url_inputs') out.push(...[...urlInputs(recipe, inputs), ...fetchOrigins(recipe, inputs)].map(originPattern));
    if (hosts === 'page_visit' && recipe.trigger.type === 'page_visit') out.push(...recipe.trigger.urlPatterns.map(originPattern));
  }
  return uniq(out);
}

/** Optional Chrome APIs the recipe's permissions map to. */
export function apisFor(recipe: Pick<Recipe, 'permissions'>): string[] {
  const optional = new Set<string>(OPTIONAL_APIS);
  return uniq(recipe.permissions.flatMap((p) => PERMISSIONS[p].chrome.filter((c) => optional.has(c))));
}

export function askFor(recipe: PermRecipe, inputs: Record<string, Json> = {}): PermissionAsk {
  return { permissions: apisFor(recipe), origins: originsFor(recipe, inputs) };
}

const shape = (a: PermissionAsk) => ({
  ...(a.permissions.length ? { permissions: a.permissions } : {}), ...(a.origins.length ? { origins: a.origins } : {}),
});

/**
 * Asks Chrome for what is not granted yet. Must run from a click (Chrome needs a user gesture), so callers call it
 * before any other await. True when everything is granted.
 */
export async function requestPermissions(a: PermissionAsk): Promise<boolean> {
  if (!a.permissions.length && !a.origins.length) return true;
  try {
    const ok = await chrome.permissions.request(shape(a));
    // This install approved these sites too, so a page_visit recipe may use a site first allowed only for reading.
    if (ok && a.origins.length) await approvedByInstall(a.origins).catch(() => {});
    return ok;
  } catch (e) {
    console.warn('[once] permission request failed', e);
    return false;
  }
}

export interface PermissionDiff {
  added: Permission[];
  removed: Permission[];
  addedSites: string[];
  removedSites: string[];
  /** True when the new version needs anything the person has not approved yet. */
  needsApproval: boolean;
}

/** What an update changes (E2E-32). */
export function permissionDiff(prev: Pick<Recipe, 'permissions' | 'sites'>, next: Pick<Recipe, 'permissions' | 'sites'>): PermissionDiff {
  const minus = <T>(a: T[], b: T[]) => a.filter((x) => !b.includes(x));
  const added = minus(next.permissions, prev.permissions);
  const addedSites = minus(next.sites ?? [], prev.sites ?? []);
  return {
    added, removed: minus(prev.permissions, next.permissions), addedSites, removedSites: minus(prev.sites ?? [], next.sites ?? []),
    needsApproval: added.length > 0 || addedSites.length > 0,
  };
}

/** Plain words for one changed permission. */
export const permissionText = (p: Permission, recipe: Pick<Recipe, 'sites' | 'steps' | 'inputs'>): string =>
  describePermission(p, PERMISSIONS[p].hosts === 'sites' ? recipe.sites ?? [] : PERMISSIONS[p].hosts === 'url_inputs' ? fetchHosts(recipe) : []);

/**
 * Uninstall: gives back the optional APIs and origins that only this recipe used. Origins the manifest requires
 * (dev hosts) can't be removed; Chrome refuses those and they are skipped.
 */
export async function releasePermissions(mine: PermissionAsk, others: PermissionAsk[]): Promise<PermissionAsk> {
  const kept = { permissions: new Set(others.flatMap((o) => o.permissions)), origins: new Set(others.flatMap((o) => o.origins)) };
  const removed: PermissionAsk = { permissions: [], origins: [] };
  const tryRemove = async (p: chrome.permissions.Permissions): Promise<boolean> => {
    try { return await chrome.permissions.remove(p); } catch { return false; }
  };
  for (const p of mine.permissions) if (!kept.permissions.has(p) && (await tryRemove({ permissions: [p] }))) removed.permissions.push(p);
  for (const o of mine.origins) if (!kept.origins.has(o) && (await tryRemove({ origins: [o] }))) removed.origins.push(o);
  return removed;
}
