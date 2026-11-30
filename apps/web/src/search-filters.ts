// Search state lives in the URL (?q=&kind=&category=&trigger=&price=&perm=&site=&nomodel=1). Kind and category
// go to the Firestore query; the rest are applied to the results here.
import { CATEGORIES, PERMISSION_IDS, type Category, type Permission, type Trigger } from '@once/spec';
import type { Listing, RecipeKind } from '@once/store-client';

export const KINDS = ['watch', 'transform', 'act'] as const satisfies readonly RecipeKind[];
export const TRIGGERS = ['manual', 'schedule', 'page_visit'] as const satisfies readonly Trigger['type'][];
export const PRICES = ['free', 'paid'] as const;
/** "Runs with no model most days": at least this share of measured runs at L0. */
export const NO_MODEL_MIN = 0.5;

export interface SearchState {
  q: string;
  kind?: RecipeKind;
  category?: Category;
  trigger?: Trigger['type'];
  price?: (typeof PRICES)[number];
  perm?: Permission;
  /** Part of a site the recipe acts on, e.g. "localhost:5174" or "shop" (PLAN §8.1 "sites used"). */
  site?: string;
  noModel: boolean;
}

const pick = <T extends string>(all: readonly T[], v: string | null): T | undefined =>
  v !== null && (all as readonly string[]).includes(v) ? (v as T) : undefined;

export function readSearch(p: URLSearchParams): SearchState {
  const s: SearchState = { q: p.get('q') ?? '', noModel: p.get('nomodel') === '1' };
  const kind = pick(KINDS, p.get('kind'));
  const category = pick(CATEGORIES, p.get('category'));
  const trigger = pick(TRIGGERS, p.get('trigger'));
  const price = pick(PRICES, p.get('price'));
  const perm = pick(PERMISSION_IDS, p.get('perm'));
  const site = p.get('site')?.trim();
  return {
    ...s, ...(kind && { kind }), ...(category && { category }), ...(trigger && { trigger }), ...(price && { price }),
    ...(perm && { perm }), ...(site && { site }),
  };
}

export function writeSearch(s: SearchState): URLSearchParams {
  const p = new URLSearchParams();
  if (s.q) p.set('q', s.q);
  for (const k of ['kind', 'category', 'trigger', 'price', 'perm', 'site'] as const) if (s[k]) p.set(k, s[k]);
  if (s.noModel) p.set('nomodel', '1');
  return p;
}

/** Share of measured runs that needed no model. levelShare may hold fractions or counts. */
export function noModelShare(l: Pick<Listing, 'badge'>): number {
  const s = l.badge?.levelShare;
  const total = s ? s.L0 + s.L1 + s.L2 : 0;
  return s && total > 0 ? s.L0 / total : 0;
}

export function applyFilters(list: Listing[], s: SearchState): Listing[] {
  const site = s.site?.toLowerCase();
  return list.filter((l) =>
    (!s.kind || l.kind === s.kind)
    && (!s.category || l.category === s.category)
    && (!s.trigger || l.trigger.type === s.trigger)
    && (!s.price || (s.price === 'free') === (l.price.amount === 0))
    && (!s.perm || l.permissions.includes(s.perm))
    && (!site || l.sites.some((x) => x.toLowerCase().includes(site)))
    && (!s.noModel || noModelShare(l) >= NO_MODEL_MIN));
}
