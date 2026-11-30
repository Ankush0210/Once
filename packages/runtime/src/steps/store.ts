import type { Json } from '@once/spec';
import type { StepHandler } from '../context';
import { done, fail, text } from './util';

const MAX_KEY = 200;

/** Recipe-scoped storage key (LLD §11.4): a recipe can only see its own keys. */
export const storeKey = (prefix: 'store' | 'snap', recipeId: string, key: string): string => `${prefix}:${recipeId}:${key}`;

const keyOf = (p: Record<string, Json>): string | null => {
  const k = text(p, 'key');
  return k && k.length <= MAX_KEY ? k : null;
};

/** code.store_get: `{ value }`, null when nothing is stored. */
export const storeGet: StepHandler = async (p, { ctx }) => {
  const key = keyOf(p);
  if (!key) return fail('store key must be 1..200 chars');
  return done({ value: (await ctx.host.store.get(storeKey('store', ctx.recipe.id, key))) ?? null });
};

/** code.store_set. */
export const storeSet: StepHandler = async (p, { ctx }) => {
  const key = keyOf(p);
  if (!key) return fail('store key must be 1..200 chars');
  await ctx.host.store.set(storeKey('store', ctx.recipe.id, key), p.value ?? null);
  return done();
};
