// `recipes/<id>/listing.json`: the store listing for a shipped recipe. Same shape as the publishRecipe
// callable's `listing` (store-client ListingInputSchema) without the icon, so the seed script can pass it on.
// Checked by hand because @once/recipes has no zod dependency.
import { CATEGORIES, isPlainObject, type Category } from '@once/spec';

export interface ListingFile {
  title: string;              // ≤ 60
  description: string;        // ≤ 400
  category: Category;
  tags: string[];             // ≤ 5, each ≤ 30
  /** Minor units (cents); 0 = free. */
  price: { amount: number; currency: 'USD' };
  changelog: string;          // ≤ 1,000
}

const KEYS = ['title', 'description', 'category', 'tags', 'price', 'changelog'];
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

/** Problems with a listing file, empty when it is valid. */
export function listingProblems(x: unknown): string[] {
  if (!isPlainObject(x)) return ['listing must be an object'];
  const out: string[] = [];
  for (const k of Object.keys(x)) if (!KEYS.includes(k)) out.push(`unknown key "${k}"`);
  if (!text(x.title, 60)) out.push('title must be 1..60 chars');
  if (!text(x.description, 400)) out.push('description must be 1..400 chars');
  if (!(CATEGORIES as readonly unknown[]).includes(x.category)) out.push(`category must be one of ${CATEGORIES.join(', ')}`);
  if (!Array.isArray(x.tags) || x.tags.length > 5 || !x.tags.every((t) => text(t, 30))) out.push('tags must be ≤ 5 strings of 1..30 chars');
  const p = x.price;
  if (!isPlainObject(p) || Object.keys(p).length !== 2 || p.currency !== 'USD' || typeof p.amount !== 'number'
    || !Number.isInteger(p.amount) || p.amount < 0 || p.amount > 100_000) {
    out.push('price must be { amount: whole cents 0..100000, currency: "USD" }');
  }
  if (typeof x.changelog !== 'string' || x.changelog.length > 1000) out.push('changelog must be ≤ 1000 chars');
  return out;
}
