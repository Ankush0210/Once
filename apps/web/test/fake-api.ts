// In-memory StoreApi for page tests. Mirrors the rules that matter to pages: paid versions need an
// entitlement, unpublished listings are hidden, buying needs a Google-linked user, admin needs the role.
import { err, ok } from '@once/spec';
import { queryTokens, storeError, type Listing, type Report, type Review, type UserProfile, type Version } from '@once/store-client';
import type { ListingDetail, StoreApi, WebUser } from '../src/api';
import { LISTINGS, MAKER, priceRecipe, REVIEWS, shopRecipe, versionOf } from './fixtures';

export interface FakeApi extends StoreApi {
  listings: Listing[];
  owned: Set<string>;
  calls: { name: string; arg: unknown }[];
  setUser(u: WebUser | null): void;
}

export function fakeApi(opts: { user?: WebUser | null; local?: boolean; emulators?: boolean } = {}): FakeApi {
  const listings = LISTINGS.map((l) => ({ ...l }));
  const versions: Record<string, Version> = {
    'shop-reorder': versionOf(shopRecipe),
    'price-stock-alert': versionOf(priceRecipe),
    'portal-statement': versionOf({ ...priceRecipe, id: 'portal-statement' }),
  };
  const reviews: Record<string, Review[]> = { 'shop-reorder': REVIEWS };
  /** Versions newer than `versions[id]`, newest first (version history). */
  const history: Record<string, Version[]> = {
    'shop-reorder': [{ ...versionOf(shopRecipe), version: '1.1.0', changelog: 'Handles the new checkout page', createdAt: Date.UTC(2026, 10, 20) }],
  };
  const users: Record<string, UserProfile> = { 'u-maker': MAKER };
  const reports: Report[] = [
    { id: 'r1', recipeId: 'price-stock-alert', uid: 'u-9', reason: 'broken', text: 'Stopped working', createdAt: 0, status: 'open' },
  ];
  const owned = new Set<string>();
  const calls: FakeApi['calls'] = [];
  let user: WebUser | null = opts.user ?? null;
  const listeners = new Set<(u: WebUser | null) => void>();
  const visible = () => listings.filter((l) => l.status === 'published');
  const log = (name: string, arg: unknown) => calls.push({ name, arg });

  const api: FakeApi = {
    listings, owned, calls,
    local: opts.local ?? true,
    emulators: opts.emulators ?? opts.local ?? true,
    setUser(u) { user = u; listeners.forEach((cb) => cb(u)); },
    async home() {
      const v = visible();
      const by = (k: 'rankScore' | 'trending7d' | 'firstPublishedAt') => [...v].sort((a, b) => b[k] - a[k]);
      return ok({ featured: v.filter((l) => l.id === 'shop-reorder'), top: by('rankScore'), trending: by('trending7d'), newest: by('firstPublishedAt') });
    },
    async search(text, o = {}) {
      log('search', { text, ...o });
      const tokens = queryTokens(text);
      return ok(visible().filter((l) =>
        (!o.kind || l.kind === o.kind) && (!o.category || l.category === o.category)
        && (tokens.length === 0 || tokens.some((t) => `${l.title} ${l.description} ${l.tags.join(' ')}`.toLowerCase().includes(t)))));
    },
    async listing(id) {
      const listing = visible().find((l) => l.id === id);
      if (!listing) return err(storeError('NOT_FOUND', `Listing ${id} is not available`));
      const paid = listing.price.amount > 0;
      const isOwned = paid && (owned.has(id) || listing.ownerUid === user?.uid);
      const v = versions[id];
      const readable = !paid || isOwned;
      const detail: ListingDetail = {
        listing,
        version: !readable ? err(storeError('NOT_ENTITLED', 'Buy this recipe to read it.')) : v ? ok(v) : err(storeError('NOT_FOUND', 'no version')),
        versions: readable ? [...(history[id] ?? []), ...(v ? [v] : [])] : [],
        reviews: reviews[id] ?? [],
        owned: isOwned,
      };
      return ok(detail);
    },
    icon: async () => null,
    async profile(uid) {
      const u = users[uid];
      return u ? ok({ user: u, listings: visible().filter((l) => l.ownerUid === uid) }) : err(storeError('NOT_FOUND', 'no user'));
    },
    async reports() {
      return user?.admin ? ok(reports.filter((r) => r.status === 'open')) : err(storeError('PERMISSION_DENIED', 'Admins only.'));
    },
    async buy(recipeId) {
      log('buy', recipeId);
      if (!user?.google) return err(storeError('GOOGLE_REQUIRED', 'Sign in with Google to buy.'));
      const created = !owned.has(recipeId);
      owned.add(recipeId);
      return ok({ orderId: `o-${recipeId}`, created });
    },
    async report(req) {
      log('report', req);
      return ok({ reportId: 'r-new' });
    },
    async admin(req) {
      log('admin', req);
      if (!user?.admin) return err(storeError('PERMISSION_DENIED', 'Admins only.'));
      const l = listings.find((x) => x.id === req.target);
      if (l && req.action === 'unpublish') l.status = 'removed';
      if (l && req.action === 'restore') l.status = 'published';
      const rep = reports.find((r) => r.id === req.target);
      if (rep && req.action === 'resolveReport') rep.status = 'resolved';
      return ok({ ok: true as const });
    },
    user: () => user,
    onUser(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    async signIn(email, name) {
      log('signIn', { email, name });
      if (!email) return err(storeError('INVALID_ARGUMENT', 'Enter an email.'));
      api.setUser({ uid: 'u-buyer', name: name ?? email, google: true, admin: false });
      return ok(user!);
    },
    async signOut() { api.setUser(null); },
  };
  return api;
}

export const GOOGLE_USER: WebUser = { uid: 'u-buyer', name: 'Buyer', google: true, admin: false };
export const ADMIN_USER: WebUser = { uid: 'u-admin', name: 'Admin', google: true, admin: true };
