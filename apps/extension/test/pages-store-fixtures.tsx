// An in-memory store "world" for the store, profile, settings and admin page tests: listings with versions,
// entitlements, reviews, run marks, reports and a fake auth user, behind the StoreApi the pages use. It follows the
// rules the pages rely on (published-only search, NOT_ENTITLED for unpaid paid versions, admin-only actions).
import type { User } from 'firebase/auth';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { err, ok, RecipeSchema, type Recipe } from '@once/spec';
import { ListingSchema, storeError, type Listing, type Report, type Review, type Version } from '@once/store-client';
import { AppRoutes } from '../src/sidepanel/routes';
import { AppServicesProvider, type AppServices, type StoreApi } from '../src/sidepanel/state/services';
import { fakeAppServices, fakeStore } from './shell-fixtures';
import { actRecipe, dataRecipe, flush, mount, type Mounted } from './studio-b-fixtures';

export const HASH = 'ab12cd34ef56'.padEnd(64, '0');
const DAY = 86_400_000;
export const T0 = Date.UTC(2026, 10, 1);

export function listing(id: string, over: Record<string, unknown> = {}): Listing {
  return ListingSchema.parse({
    id, ownerUid: 'creator1', authorName: 'Ada Creator', title: id, description: `About ${id}.`, kind: 'watch', category: 'shopping',
    tags: [], trigger: { type: 'manual' }, permissions: ['net.fetch'], sites: [], price: { amount: 0, currency: 'USD' },
    status: 'published', latestVersion: '1.0.0', firstPublishedAt: T0, updatedAt: T0 + DAY, firstHash: HASH, latestHash: HASH, structureHash: HASH,
    ...over,
  });
}

export function version(recipe: Recipe, over: Partial<Version> = {}): Version {
  return {
    version: recipe.version, recipe, contentHash: HASH, changelog: 'First release.', permissions: recipe.permissions, createdAt: T0,
    testReport: { contentHash: HASH, n: 10, pass: 9, passRate: 0.9, levels: { L0: 8, L1: 2, L2: 0 } }, ...over,
  };
}

const withId = (r: Recipe, id: string, over: Partial<Recipe> = {}): Recipe => RecipeSchema.parse({ ...r, id, ...over });

/** The seeded store: shop-reorder (act, free, remix of shop-basic), price-stock-alert (watch, free, mostly no model),
 *  mail-to-ticket (transform, free, mostly cloud) and portal-statement (paid). */
export function seed(): { listings: Listing[]; versions: Record<string, Version> } {
  const levelShare = (L0: number, L1: number, L2: number) => ({ levelShare: { L0, L1, L2 }, passRate: 0.9, measuredAt: T0 + 2 * DAY, model: 'gemini-nano', n: 10 });
  const listings = [
    listing('shop-reorder', {
      title: 'Shop reorder', description: 'Reorders your usual items on the demo shop and asks before placing the order.', kind: 'act',
      permissions: ['act.sites', 'cloud.ai'], sites: ['http://localhost:5174/demo/shop/*'], parent: { id: 'shop-basic', version: '1.2.0' },
      badge: { ...levelShare(7, 2, 1), stale: true }, setupCost: { L2Calls: 2 }, stats: { installs: 42, activeUsers7d: 10, runs7d: 50, success7d: 45, L0_7d: 40, L1_7d: 5, L2_7d: 5, reports: 0 },
      rating: { count: 2, sum: 9 }, latestVersion: '1.0.0',
    }),
    listing('price-stock-alert', {
      title: 'Price and stock alert', description: 'Tells you when the price drops or the item is back in stock.',
      trigger: { type: 'schedule', every: { minutes: 60 } }, badge: levelShare(9, 1, 0), permissions: ['net.fetch', 'notify'],
    }),
    listing('mail-to-ticket', { title: 'Mail to ticket', description: 'Turns an email into a support ticket.', kind: 'transform', category: 'work', badge: levelShare(1, 2, 7) }),
    listing('portal-statement', {
      title: 'Portal statement', description: 'Downloads your monthly statement.', kind: 'act', category: 'money', price: { amount: 300, currency: 'USD' },
      permissions: ['act.sites', 'download'], sites: ['http://localhost:5174/demo/portal/*'],
    }),
  ];
  const versions: Record<string, Version> = {
    'shop-reorder': version(withId(actRecipe(), 'shop-reorder'), { changelog: 'Handles the new checkout button.' }),
    'price-stock-alert': version(withId(dataRecipe(), 'price-stock-alert')),
    'mail-to-ticket': version(withId(dataRecipe(), 'mail-to-ticket', { kind: 'transform' })),
    'portal-statement': version(withId(actRecipe(), 'portal-statement')),
  };
  return { listings, versions };
}

export interface FakeUser { uid: string; displayName: string | null; isAnonymous: boolean; email: string | null; providerData: { providerId: string }[] }
export const anonUser = (uid = 'me'): FakeUser => ({ uid, displayName: null, isAnonymous: true, email: null, providerData: [] });
export const googleUser = (uid = 'me', name = 'Mia Buyer'): FakeUser => ({ uid, displayName: name, isAnonymous: false, email: 'mia@example.com', providerData: [{ providerId: 'google.com' }] });

export interface World {
  store: StoreApi;
  listings: Map<string, Listing>;
  versions: Record<string, Version>;
  /** Versions newer than `versions[id]`, newest first (version history). */
  history: Record<string, Version[]>;
  entitlements: Set<string>;
  reviews: Map<string, Review[]>;
  runMarks: Map<string, number>;
  reports: Report[];
  admins: Set<string>;
  calls: { name: string; args: unknown[] }[];
  user(): FakeUser | null;
  setUser(u: FakeUser | null): void;
}

export function storeWorld(opts: { user?: FakeUser | null; listings?: Listing[]; versions?: Record<string, Version>; featured?: string[] } = {}): World {
  const s = seed();
  const listings = new Map((opts.listings ?? s.listings).map((l) => [l.id, l]));
  const versions = opts.versions ?? s.versions;
  const history: Record<string, Version[]> = {};
  const entitlements = new Set<string>();
  const reviews = new Map<string, Review[]>();
  const runMarks = new Map<string, number>();
  const reports: Report[] = [];
  const admins = new Set<string>();
  const banned = new Set<string>();
  const calls: World['calls'] = [];
  let user: FakeUser | null = opts.user === undefined ? anonUser() : opts.user;
  const subs = new Set<(u: User | null) => void>();
  const setUser = (u: FakeUser | null) => { user = u; subs.forEach((f) => f(u as unknown as User | null)); };
  const log = (name: string, ...args: unknown[]) => { calls.push({ name, args }); };
  const published = () => [...listings.values()].filter((l) => l.status === 'published');
  const uid = () => user?.uid ?? null;
  const owns = (l: Listing) => l.price.amount === 0 || l.ownerUid === uid() || entitlements.has(`${uid()}_${l.id}`);
  const needGoogle = () => (user?.providerData.some((p) => p.providerId === 'google.com') ? null : err(storeError('GOOGLE_REQUIRED', 'Sign in with Google first.')));
  const needAdmin = () => (user && admins.has(user.uid) ? null : err(storeError('PERMISSION_DENIED', 'Admins only.')));

  const store = fakeStore({
    local: true,
    onUserChanged: (cb) => { subs.add(cb); cb(user as unknown as User | null); return () => { subs.delete(cb); }; },
    currentUid: () => uid(),
    ensureSignedIn: async () => { if (!user) setUser(anonUser()); return ok(user as unknown as User); },
    signInLocalGoogle: async (email, name) => {
      log('signInLocalGoogle', email, name);
      user = { ...googleUser(user?.uid ?? 'me', name ?? email), email };
      return ok(user as unknown as User);
    },
    signOut: async () => { log('signOut'); setUser(null); },
    loadRemoteConfig: async () => ({ values: { featured_recipes: opts.featured ?? ['shop-reorder', 'price-stock-alert'] }, source: 'defaults' }) as never,
    getUserProfile: async (id) => {
      const mine = [...listings.values()].filter((l) => l.ownerUid === id);
      if (id !== 'creator1' && !admins.has(id) && id !== uid()) return err(storeError('NOT_FOUND', 'No such user.'));
      return ok({
        uid: id, displayName: id === 'creator1' ? 'Ada Creator' : 'Someone', createdAt: T0, roles: admins.has(id) ? ['admin'] : [],
        trusted: id === 'creator1', sellerEligible: true, stats: { listings: mine.length, installs: mine.reduce((n, l) => n + l.stats.installs, 0), ratingAvg: 4.5 },
        ...(banned.has(id) ? { banned: true } : {}),
      });
    },
    homeShelves: async (featured) => {
      log('homeShelves', featured);
      const all = published();
      return ok({ featured: all.filter((l) => featured.includes(l.id)), top: all, trending: all.slice(0, 2), newest: [...all].reverse() });
    },
    searchListings: async (text, o = {}) => {
      log('searchListings', text, o);
      const words = text.toLowerCase().split(/\s+/).filter(Boolean);
      return ok(published().filter((l) => (!o.kind || l.kind === o.kind) && (!o.category || l.category === o.category)
        && (words.length === 0 || words.some((w) => `${l.title} ${l.description}`.toLowerCase().includes(w)))));
    },
    getListing: async (id) => {
      const l = listings.get(id);
      return l && (l.status === 'published' || l.ownerUid === uid() || admins.has(uid() ?? '')) ? ok(l) : err(storeError('NOT_FOUND', `No listing ${id}.`));
    },
    getVersion: async (id) => {
      const l = listings.get(id);
      const v = versions[id];
      if (!l || !v) return err(storeError('NOT_FOUND', 'No version.'));
      return owns(l) ? ok(v) : err(storeError('NOT_ENTITLED', 'Buy it first.'));
    },
    listVersions: async (id) => {
      const l = listings.get(id);
      const v = versions[id];
      if (!l) return err(storeError('NOT_FOUND', 'No listing.'));
      return owns(l) ? ok([...(history[id] ?? []), ...(v ? [v] : [])]) : err(storeError('NOT_ENTITLED', 'Buy it first.'));
    },
    hasEntitlement: async (id) => (uid() ? ok(entitlements.has(`${uid()}_${id}`)) : err(storeError('UNAUTHENTICATED', 'Not signed in.'))),
    iconUrl: async () => err(storeError('NOT_FOUND', 'No icon.')),
    listReviews: async (id) => ok(reviews.get(id) ?? []),
    getRunMark: async (id) => {
      const n = runMarks.get(`${uid()}_${id}`);
      return n ? ok({ count: n, lastAt: T0 }) : err(storeError('NOT_FOUND', 'No verified run.'));
    },
    listByOwner: async (owner) => ok(published().filter((l) => l.ownerUid === owner)),
    listReports: async (status = 'open') => (needAdmin() ?? ok(reports.filter((r) => r.status === status))),
    createTestOrder: async (req) => {
      log('createTestOrder', req);
      const g = needGoogle();
      if (g) return g;
      entitlements.add(`${uid()}_${req.recipeId}`);
      return ok({ orderId: 'o1', created: true });
    },
    submitReview: async (req) => {
      log('submitReview', req);
      const g = needGoogle();
      if (g) return g;
      if (!runMarks.get(`${uid()}_${req.recipeId}`)) return err(storeError('NO_VERIFIED_RUN', 'Run it once first.'));
      const rest = (reviews.get(req.recipeId) ?? []).filter((r) => r.uid !== uid());
      reviews.set(req.recipeId, [...rest, { uid: uid()!, rating: req.rating, text: req.text, createdAt: T0, updatedAt: T0 + DAY, verifiedRuns: runMarks.get(`${uid()}_${req.recipeId}`)! }]);
      return ok({ ok: true as const });
    },
    replyReview: async (req) => {
      log('replyReview', req);
      const list = reviews.get(req.recipeId) ?? [];
      reviews.set(req.recipeId, list.map((r) => (r.uid === req.reviewerUid ? { ...r, reply: { text: req.text, at: T0 } } : r)));
      return ok({ ok: true as const });
    },
    reportListing: async (req) => {
      log('reportListing', req);
      reports.push({ id: `rep${reports.length + 1}`, recipeId: req.recipeId, uid: uid()!, reason: req.reason, text: req.text, createdAt: T0, status: 'open' });
      return ok({ reportId: `rep${reports.length}` });
    },
    adminAction: async (req) => {
      log('adminAction', req);
      const a = needAdmin();
      if (a) return a;
      const l = listings.get(req.target);
      if (req.action === 'unpublish' && l) listings.set(l.id, { ...l, status: 'removed' });
      if (req.action === 'restore' && l) listings.set(l.id, { ...l, status: 'published' });
      if (req.action === 'ban') banned.add(req.target);
      if (req.action === 'unban') banned.delete(req.target);
      if (req.action === 'resolveReport') for (const r of reports) if (r.id === req.target) r.status = 'resolved';
      return ok({ ok: true as const });
    },
  });
  return { store, listings, versions, history, entitlements, reviews, runMarks, reports, admins, calls, user: () => user, setUser };
}

/** Mounts the side panel routes (no shell chrome) with a probe that shows the current location. */
export async function renderPage(path: string, services: Partial<AppServices>): Promise<Mounted & { services: AppServices }> {
  const s = fakeAppServices(services);
  function Probe() {
    const loc = useLocation();
    return <output data-testid="loc">{loc.pathname + loc.search}</output>;
  }
  const view = await mount(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AppServicesProvider value={s}>
        <main><AppRoutes /></main>
        <Probe />
      </AppServicesProvider>
    </MemoryRouter>,
  );
  await flush(8);
  return { ...view, services: s };
}

export const loc = () => document.querySelector('[data-testid="loc"]')?.textContent;
export const main = () => document.querySelector('main')!;
export const h1 = () => document.querySelector('main h1')?.textContent;
