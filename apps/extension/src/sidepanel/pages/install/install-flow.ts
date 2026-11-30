// Install and update flow logic (E6, HLD §5.3): new install vs update, the inputs form values, saving the installed
// record and bindings, and turning it on. The page (Install.tsx) walks: permissions (or, for an update, what
// changed) → inputs → configure → dry run → enable → done. LLD names this state/install.ts; it lives next to the
// page because this unit owns pages/install only.
import type { Binding, InputDef, Json, Recipe, Result, Trigger } from '@once/spec';
import type { InstalledRecipe } from '../../../shared/keys';
import { local } from '../../../shared/storage';
import { saveBindings, schedulesChanged } from '../library/installed';

export type InstallMode = 'new' | 'update' | 'same' | 'newer_installed';

/** Plain semver order on major.minor.patch (pre-release tags sort before the release). */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => { const [core = '', pre] = v.split('-', 2); return { n: core.split('.').map((x) => Number(x) || 0), pre }; };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) - (y.n[i] ?? 0);
  if (x.pre === y.pre) return 0;
  return x.pre === undefined ? 1 : y.pre === undefined ? -1 : x.pre < y.pre ? -1 : 1;
}

export function installMode(prev: Pick<InstalledRecipe, 'version'> | undefined, version: string): InstallMode {
  if (!prev) return 'new';
  const c = compareSemver(version, prev.version);
  return c > 0 ? 'update' : c === 0 ? 'same' : 'newer_installed';
}

// ---- Inputs form ------------------------------------------------------------------------------------

/** Raw form values (strings; lists are one item per line). */
export type RawInputs = Record<string, string>;

export const inputDefs = (recipe: Pick<Recipe, 'inputs'>, scope: InputDef['scope']): InputDef[] => recipe.inputs.filter((d) => d.scope === scope);

const toRaw = (v: Json | undefined): string =>
  v === undefined || v === null ? '' : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n') : typeof v === 'string' ? v : String(v);

/** Starting values: the saved inputs (updates, Library), else each input's default. */
export function initialValues(defs: InputDef[], saved: Record<string, Json> = {}): RawInputs {
  return Object.fromEntries(defs.map((d) => [d.key, toRaw(saved[d.key] ?? d.default)]));
}

const isWebUrl = (s: string) => { try { return ['http:', 'https:'].includes(new URL(s).protocol); } catch { return false; } };

/** Typed inputs, or a message per field. Empty optional fields are left out. */
export function parseInputs(defs: InputDef[], raw: RawInputs): Result<Record<string, Json>, Record<string, string>> {
  const values: Record<string, Json> = {};
  const errors: Record<string, string> = {};
  for (const d of defs) {
    const text = (raw[d.key] ?? '').trim();
    if (d.kind === 'list') {
      const items = text.split('\n').map((x) => x.trim()).filter(Boolean);
      if (items.length) values[d.key] = items;
      else if (d.required) errors[d.key] = 'Add at least one item, one per line.';
      continue;
    }
    if (!text) { if (d.required) errors[d.key] = 'This is required.'; continue; }
    if (d.kind === 'number') {
      const n = Number(text);
      if (Number.isFinite(n)) values[d.key] = n; else errors[d.key] = 'Enter a number.';
    } else if (d.kind === 'url') {
      if (isWebUrl(text)) values[d.key] = text; else errors[d.key] = 'Enter a web address starting with http:// or https://.';
    } else if (d.kind === 'select') {
      if (d.options?.includes(text)) values[d.key] = text; else errors[d.key] = 'Pick one of the options.';
    } else {
      values[d.key] = d.kind === 'longtext' ? (raw[d.key] ?? '') : text;
    }
  }
  return Object.keys(errors).length ? { ok: false, error: errors } : { ok: true, value: values };
}

// ---- Saving -----------------------------------------------------------------------------------------

export interface SaveInstall {
  recipe: Recipe;
  hash: string;
  inputs: Record<string, Json>;
  bindings: Record<string, Binding>;
  now?: number;
}

/**
 * Writes the installed record and its bindings after configure, so the dry run can run it. A new install stays off
 * until the enable step; an update keeps its on/off, unattended and driver choices and its install time.
 */
export async function saveInstalled(o: SaveInstall): Promise<InstalledRecipe> {
  let rec: InstalledRecipe | undefined;
  await local.update('installed', (all = {}) => {
    const prev = all[o.recipe.id];
    rec = {
      recipe: o.recipe, hash: o.hash, version: o.recipe.version, inputs: o.inputs,
      installedAt: prev?.installedAt ?? o.now ?? Date.now(), enabled: prev?.enabled ?? false,
      unattended: (prev?.unattended ?? false) && canUnattended(o.recipe), driver: prev?.driver ?? 'dom',
    };
    return { ...all, [o.recipe.id]: rec };
  });
  await saveBindings(o.recipe.id, o.bindings);
  if (rec!.enabled) schedulesChanged();
  return rec!;
}

/** The enable step: on/off and unattended. Tells the service worker so the alarm is set. */
export async function finishInstall(recipeId: string, o: { enabled: boolean; unattended: boolean }): Promise<InstalledRecipe | undefined> {
  let rec: InstalledRecipe | undefined;
  await local.update('installed', (all = {}) => {
    const cur = all[recipeId];
    if (!cur) return all;
    rec = { ...cur, enabled: o.enabled, unattended: o.unattended && canUnattended(cur.recipe) };
    return { ...all, [recipeId]: rec };
  });
  schedulesChanged();
  return rec;
}

/** Only scheduled act recipes that declare act.unattended may run while the person is away (PLAN §10). */
export const canUnattended = (r: Pick<Recipe, 'kind' | 'permissions' | 'trigger'>): boolean =>
  r.kind === 'act' && r.permissions.includes('act.unattended') && r.trigger.type === 'schedule';

const pad = (n: number) => String(n).padStart(2, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** When it runs, in plain words. */
export function scheduleText(t: Trigger): string {
  if (t.type === 'manual') return 'When you start it';
  if (t.type === 'page_visit') return `When you open ${t.urlPatterns.join(', ')}`;
  if (t.every) return t.every.minutes % 60 === 0 && t.every.minutes >= 120 ? `Every ${t.every.minutes / 60} hours` : t.every.minutes === 60 ? 'Every hour' : `Every ${t.every.minutes} minutes`;
  if (t.dailyAt) return `Every day at ${t.dailyAt}`;
  if (t.weekly) return `Every ${DAYS[t.weekly.day]} at ${t.weekly.at}`;
  if (t.monthly) return `On day ${t.monthly.day} of each month at ${t.monthly.at}`;
  return 'On a schedule';
}

/** A short local date and time. */
export function when(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
