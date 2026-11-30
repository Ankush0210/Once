// Recipes from recipes/<id>/recipe.json, for specs that install one directly or install a test variant.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from './paths';

export interface RecipeJson {
  id: string; version: string; title: string; kind: string; permissions: string[];
  inputs: { key: string; default?: unknown; scope: string; [k: string]: unknown }[];
  steps: Record<string, unknown>[];
  targets?: Record<string, Record<string, unknown>>;
  [k: string]: unknown;
}

export function recipe(id: string): RecipeJson {
  return JSON.parse(readFileSync(resolve(ROOT, 'recipes', id, 'recipe.json'), 'utf8')) as RecipeJson;
}
