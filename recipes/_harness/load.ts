// Loads one recipe folder: recipe.json, listing.json, README.md, tests/*.json, bindings/*.json and sources/.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import {
  RuleSchema, TestCaseSchema, validateRecipe, type ImageRef, type Issue, type Recipe, type Result, type Rule, type TestCase,
} from '@once/spec';
import { parseTargetSpots, TARGETS_SUFFIX, type TargetSpots } from './spots';

export interface RecipePackage {
  dir: string;
  /** recipe.json as validated with allowLocalhost (demo URLs are loopback). */
  validation: Result<Recipe, Issue[]>;
  recipe: Recipe;
  listing: unknown;
  readme: string | null;
  /** tests/*.json, sorted by file name. */
  cases: TestCase[];
  /** Test bindings for the L0 path: `bindings/<bindingId>.json` holds the Rule[] configure would make for v1. */
  bindings: Record<string, Rule[]>;
  /** Act recipes: `bindings/<bindingId>.targets.json` says where each target is on the v1 demo pages (act.ts). */
  targetSpots: Record<string, TargetSpots>;
  /** Files in sources/, relative to the recipe folder (e.g. "sources/bill-v1.html"). */
  sources: string[];
  text(path: string): string;
  image(path: string): ImageRef;
}

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
};

const jsonFiles = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : []);

/** Loads a recipe folder. Throws with the file name when a file is missing or malformed. */
export function loadRecipeDir(dir: string): RecipePackage {
  const inside = (rel: string): string => {
    const abs = normalize(join(dir, rel));
    if (!abs.startsWith(normalize(dir) + sep)) throw new Error(`${rel}: path leaves the recipe folder`);
    if (!existsSync(abs)) throw new Error(`${rel}: file not found in ${dir}`);
    return abs;
  };

  const raw = readJson(join(dir, 'recipe.json'));
  const validation = validateRecipe(raw, { allowLocalhost: true });
  if (!validation.ok) {
    throw new Error(`recipe.json is invalid:\n${validation.error.map((i) => `  rule ${i.rule} at ${i.path}: ${i.message}`).join('\n')}`);
  }
  const cases = jsonFiles(join(dir, 'tests')).map((f) => {
    const r = TestCaseSchema.safeParse(readJson(join(dir, 'tests', f)));
    if (!r.success) throw new Error(`tests/${f}: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return r.data;
  });
  const bindings: Record<string, Rule[]> = {};
  const targetSpots: Record<string, TargetSpots> = {};
  for (const f of jsonFiles(join(dir, 'bindings'))) {
    if (f.endsWith(TARGETS_SUFFIX)) {
      targetSpots[f.slice(0, -TARGETS_SUFFIX.length)] = parseTargetSpots(readJson(join(dir, 'bindings', f)), `bindings/${f}`);
      continue;
    }
    const r = RuleSchema.array().min(1).safeParse(readJson(join(dir, 'bindings', f)));
    if (!r.success) throw new Error(`bindings/${f}: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    bindings[f.replace(/\.json$/, '')] = r.data;
  }
  const srcDir = join(dir, 'sources');
  const readmePath = join(dir, 'README.md');
  return {
    dir,
    validation,
    recipe: validation.value,
    listing: existsSync(join(dir, 'listing.json')) ? readJson(join(dir, 'listing.json')) : null,
    readme: existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : null,
    cases,
    bindings,
    targetSpots,
    sources: existsSync(srcDir) ? readdirSync(srcDir).filter((f) => !f.startsWith('.')).sort().map((f) => `sources/${f}`) : [],
    text: (path) => readFileSync(inside(path), 'utf8'),
    image: (path) => {
      const mime = path.endsWith('.png') ? 'image/png' : /\.jpe?g$/.test(path) ? 'image/jpeg' : null;
      if (!mime) throw new Error(`${path}: images must be .png or .jpg`);
      return { mime, data: readFileSync(inside(path)).toString('base64') };
    },
  };
}
