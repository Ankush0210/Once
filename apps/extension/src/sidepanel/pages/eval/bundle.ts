/// <reference types="vite/client" />
// The recipe packages the eval page runs (LLD §12): recipes/<id>/recipe.json, tests/*.json, bindings/*.json and
// sources/*. Dev and test builds bundle them with import.meta.glob (lazy chunks, loaded only when the page asks);
// release builds get an empty map, so no recipe file ships in the release zip.
import {
  RuleSchema, TestCaseSchema, validateRecipe, type ImageRef, type Recipe, type Rule, type TestCase,
} from '@once/spec';

/** One recipe folder, parsed. */
export interface EvalPackage {
  id: string;
  recipe: Recipe;
  /** tests/*.json, sorted by file name. */
  cases: TestCase[];
  /** bindings/<bindingId>.json: the committed test rules for a fields binding (what configure makes on v1). */
  rules: Record<string, Rule[]>;
  /** Paths in the folder, e.g. "sources/bill-v1.html". */
  files: string[];
  text(path: string): string;
  image(path: string): ImageRef;
}

export interface BundleIssue { recipe: string; file: string; message: string }
export interface Bundle { packages: EvalPackage[]; issues: BundleIssue[] }

/**
 * Recipe files keyed by their path under recipes/ ("price-stock-alert/tests/t01.json"). Text files are strings;
 * images are data: URLs.
 */
export type RecipeFiles = Record<string, string>;

const IMAGE = /\.(png|jpe?g)$/i;

/** "data:image/png;base64,…" → ImageRef. */
export function imageFromDataUrl(url: string): ImageRef | null {
  const m = /^data:(image\/(?:png|jpeg));base64,(.*)$/s.exec(url);
  return m ? { mime: m[1] as ImageRef['mime'], data: m[2]! } : null;
}

const parseJson = (text: string): unknown => JSON.parse(text);
const zodMessage = (issues: { path: (string | number)[]; message: string }[]) => issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');

/** Parses every recipe folder in `files`. A broken file is reported and its recipe (or case) left out. */
export function parseBundle(files: RecipeFiles, opts: { allowLocalhost: boolean }): Bundle {
  const byRecipe = new Map<string, Map<string, string>>();
  for (const [path, content] of Object.entries(files)) {
    const [id, ...rest] = path.split('/');
    if (!id || rest.length === 0 || id.startsWith('_') || id === 'node_modules') continue;
    if (!byRecipe.has(id)) byRecipe.set(id, new Map());
    byRecipe.get(id)!.set(rest.join('/'), content);
  }
  const packages: EvalPackage[] = [];
  const issues: BundleIssue[] = [];
  for (const [id, folder] of [...byRecipe].sort(([a], [b]) => a.localeCompare(b))) {
    const issue = (file: string, message: string) => issues.push({ recipe: id, file, message });
    const raw = folder.get('recipe.json');
    if (raw === undefined) continue;                       // not a recipe folder
    let recipe: Recipe;
    try {
      const v = validateRecipe(parseJson(raw), { allowLocalhost: opts.allowLocalhost });
      if (!v.ok) { issue('recipe.json', v.error.map((i) => `rule ${i.rule} at ${i.path}: ${i.message}`).join('; ')); continue; }
      recipe = v.value;
    } catch (e) {
      issue('recipe.json', e instanceof Error ? e.message : String(e));
      continue;
    }
    const names = [...folder.keys()].sort();
    const cases: TestCase[] = [];
    const rules: Record<string, Rule[]> = {};
    for (const name of names) {
      try {
        if (/^tests\/[^/]+\.json$/.test(name)) {
          const r = TestCaseSchema.safeParse(parseJson(folder.get(name)!));
          if (r.success) cases.push(r.data);
          else issue(name, zodMessage(r.error.issues));
        } else if (/^bindings\/[^/]+\.json$/.test(name) && !name.endsWith('.targets.json')) {
          // *.targets.json say where targets sit in the fake-tab snapshots; the real eval configures targets instead.
          const r = RuleSchema.array().min(1).safeParse(parseJson(folder.get(name)!));
          if (r.success) rules[name.slice('bindings/'.length, -'.json'.length)] = r.data;
          else issue(name, zodMessage(r.error.issues));
        }
      } catch (e) {
        issue(name, e instanceof Error ? e.message : String(e));
      }
    }
    const get = (path: string): string => {
      const v = folder.get(path);
      if (v === undefined) throw new Error(`${id}: ${path} is not in the recipe folder`);
      return v;
    };
    packages.push({
      id, recipe, cases, rules, files: names,
      text: get,
      image(path) {
        if (!IMAGE.test(path)) throw new Error(`${id}: ${path}: images must be .png or .jpg`);
        const img = imageFromDataUrl(get(path));
        if (!img) throw new Error(`${id}: ${path} is not a base64 image`);
        return img;
      },
    });
  }
  return { packages, issues };
}

// ---- Bundled files (dev and test builds) ------------------------------------------------------------------

type Loader = () => Promise<unknown>;

// Six levels up is the repo root (pages/eval → pages → sidepanel → src → extension → apps → root). The release
// build replaces MODE with "production", so the branch with the globs is dropped together with its chunks.
const TEXT: Record<string, Loader> = import.meta.env.MODE === 'production' ? {} : import.meta.glob(
  ['../../../../../../recipes/*/recipe.json', '../../../../../../recipes/*/tests/*.json',
    '../../../../../../recipes/*/bindings/*.json', '../../../../../../recipes/*/sources/*.{html,htm,txt}'],
  { query: '?raw', import: 'default' },
);
const IMAGES: Record<string, Loader> = import.meta.env.MODE === 'production' ? {} : import.meta.glob(
  '../../../../../../recipes/*/sources/*.{png,jpg,jpeg}',
  { query: '?inline', import: 'default' },
);

const underRecipes = (key: string) => key.slice(key.indexOf('/recipes/') + '/recipes/'.length);

async function asDataUrl(v: string): Promise<string> {
  if (v.startsWith('data:')) return v;
  // A bundler that emitted the image as a file gives its URL instead.
  const blob = await (await fetch(v)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error(`could not read ${v}`));
    r.readAsDataURL(blob);
  });
}

/** Number of recipe files this build bundles (0 in release builds). */
export const bundledFileCount = (): number => Object.keys(TEXT).length + Object.keys(IMAGES).length;

/** Loads every bundled recipe file and parses the packages. */
export async function loadBundledRecipes(opts: { allowLocalhost: boolean }): Promise<Bundle> {
  const files: RecipeFiles = {};
  await Promise.all([
    ...Object.entries(TEXT).map(async ([k, load]) => { files[underRecipes(k)] = String(await load()); }),
    ...Object.entries(IMAGES).map(async ([k, load]) => { files[underRecipes(k)] = await asDataUrl(String(await load())); }),
  ]);
  return parseBundle(files, opts);
}
