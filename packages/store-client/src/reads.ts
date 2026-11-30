// Firestore reads (LLD §14.1, §14.4). Rules allow reads only; every query below matches a rule and an index
// in firestore.indexes.json. Docs are converted (Timestamp → epoch ms) and parsed; a malformed doc in a list
// is skipped rather than breaking a whole shelf.
import {
  collection, doc, documentId, getDoc, getDocs, limit, orderBy, query, where,
  type Query, type QueryConstraint,
} from 'firebase/firestore';
import { getDownloadURL, ref } from 'firebase/storage';
import { err, ok, type Category, type Result } from '@once/spec';
import type { z } from 'zod';
import { storeError, toStoreError } from './errors';
import type { OnceFirebase } from './firebase';
import { queryTokens, rerank } from './tokenize';
import {
  DailySchema, dayKey, DemoPageStateSchema, entitlementId, iconPath, ListingSchema, OrderSchema, ReportSchema, ReviewSchema,
  runMarkId, RunMarkSchema, UserProfileSchema, VersionSchema,
  type Daily, type DemoPageState, type Listing, type Order, type RecipeKind, type Report, type Review, type RunMark,
  type StoreError, type UserProfile, type Version,
} from './types';

export type StoreCtx = Pick<OnceFirebase, 'db' | 'auth'>;
type R<T> = Promise<Result<T, StoreError>>;

/** Firestore Timestamps (anything with toMillis) become epoch ms, recursively. */
export function toPlain(v: unknown): unknown {
  if (v && typeof v === 'object') {
    if (typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as { toMillis(): number }).toMillis();
    if (Array.isArray(v)) return v.map(toPlain);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toPlain(x)]));
  }
  return v;
}

function parse<S extends z.ZodTypeAny>(schema: S, idKey: string | undefined, id: string, data: unknown): Result<z.infer<S>, StoreError> {
  const r = schema.safeParse({ ...(toPlain(data) as object), ...(idKey ? { [idKey]: id } : {}) });
  return r.success ? ok(r.data) : err(storeError('INTERNAL', `Malformed store document ${id}`, r.error.issues));
}

async function getOne<S extends z.ZodTypeAny>(ctx: StoreCtx, path: string, schema: S, idKey?: string): R<z.infer<S>> {
  try {
    const snap = await getDoc(doc(ctx.db, path));
    if (!snap.exists()) return err(storeError('NOT_FOUND', `${path} not found`));
    return parse(schema, idKey, snap.id, snap.data());
  } catch (e) {
    return err(toStoreError(e));
  }
}

async function getMany<S extends z.ZodTypeAny>(q: Query, schema: S, idKey: string): R<z.infer<S>[]> {
  try {
    const snap = await getDocs(q);
    const out: z.infer<S>[] = [];
    for (const d of snap.docs) {
      const r = parse(schema, idKey, d.id, d.data());
      if (r.ok) out.push(r.value);
      else console.warn(`[once] skipped ${r.error.message}`);
    }
    return ok(out);
  } catch (e) {
    return err(toStoreError(e));
  }
}

function requireUid(ctx: StoreCtx): Result<string, StoreError> {
  const uid = ctx.auth.currentUser?.uid;
  return uid ? ok(uid) : err(storeError('UNAUTHENTICATED', 'Sign in first.'));
}

// ---- Listings ---------------------------------------------------------------
export interface ListOptions { category?: Category; kind?: RecipeKind; limit?: number }

const published = (ctx: StoreCtx, ...cs: (QueryConstraint | false | undefined)[]): Query =>
  query(collection(ctx.db, 'listings'), where('status', '==', 'published'), ...cs.filter((c): c is QueryConstraint => !!c));

/** Rules can't tell "missing" from "not published" for other users, so both are NOT_FOUND. */
export async function getListing(ctx: StoreCtx, id: string): R<Listing> {
  const r = await getOne(ctx, `listings/${id}`, ListingSchema, 'id');
  return !r.ok && r.error.code === 'PERMISSION_DENIED' ? err(storeError('NOT_FOUND', `Listing ${id} is not available`)) : r;
}

export const listTop = (ctx: StoreCtx, o: ListOptions = {}): R<Listing[]> =>
  getMany(published(ctx, o.category && where('category', '==', o.category), o.kind && where('kind', '==', o.kind),
    orderBy('rankScore', 'desc'), limit(o.limit ?? 24)), ListingSchema, 'id');

export const listByCategory = (ctx: StoreCtx, category: Category, o: Omit<ListOptions, 'category'> = {}): R<Listing[]> =>
  listTop(ctx, { ...o, category });

export const listTrending = (ctx: StoreCtx, n = 12): R<Listing[]> =>
  getMany(published(ctx, orderBy('trending7d', 'desc'), limit(n)), ListingSchema, 'id');

export const listNew = (ctx: StoreCtx, n = 12): R<Listing[]> =>
  getMany(published(ctx, orderBy('firstPublishedAt', 'desc'), limit(n)), ListingSchema, 'id');

export const listByOwner = (ctx: StoreCtx, ownerUid: string, n = 50): R<Listing[]> =>
  getMany(published(ctx, where('ownerUid', '==', ownerUid), orderBy('rankScore', 'desc'), limit(n)), ListingSchema, 'id');

/** The signed-in creator's listings in every status, last updated first. */
export async function listMyListings(ctx: StoreCtx): R<Listing[]> {
  const uid = requireUid(ctx);
  if (!uid.ok) return uid;
  // The owner filter alone satisfies the rules; sorted here so the query needs no composite index.
  const r = await getMany(query(collection(ctx.db, 'listings'), where('ownerUid', '==', uid.value)), ListingSchema, 'id');
  return r.ok ? ok(r.value.sort((a, b) => b.updatedAt - a.updatedAt)) : r;
}

/** Listings by id in the given order; missing or hidden ones are left out. */
export async function getListings(ctx: StoreCtx, ids: string[]): R<Listing[]> {
  const rs = await Promise.all(ids.map((id) => getListing(ctx, id)));
  return ok(rs.flatMap((r) => (r.ok && r.value.status === 'published' ? [r.value] : [])));
}

export interface HomeShelves { featured: Listing[]; top: Listing[]; trending: Listing[]; newest: Listing[] }

/** `featured` comes from Remote Config `featured_recipes`. */
export async function homeShelves(ctx: StoreCtx, featured: string[], n = 12): R<HomeShelves> {
  const [f, top, trending, newest] = await Promise.all([
    getListings(ctx, featured), listTop(ctx, { limit: n }), listTrending(ctx, n), listNew(ctx, n),
  ]);
  for (const r of [f, top, trending, newest]) if (!r.ok) return r;
  return ok({ featured: f.ok ? f.value : [], top: top.ok ? top.value : [], trending: trending.ok ? trending.value : [], newest: newest.ok ? newest.value : [] });
}

/** Token query (≤ 10 tokens, array-contains-any) ordered by rankScore, then re-ranked by token hits. */
export async function searchListings(ctx: StoreCtx, text: string, o: ListOptions = {}): R<Listing[]> {
  const tokens = queryTokens(text);
  if (tokens.length === 0) return listTop(ctx, o);
  const r = await getMany(published(ctx, o.category && where('category', '==', o.category), o.kind && where('kind', '==', o.kind),
    where('searchTokens', 'array-contains-any', tokens), orderBy('rankScore', 'desc'), limit(o.limit ?? 50)), ListingSchema, 'id');
  return r.ok ? ok(rerank(r.value, tokens)) : r;
}

// ---- Versions and entitlements --------------------------------------------
/** A version's recipe. Paid listings without an entitlement fail with NOT_ENTITLED. */
export async function getVersion(ctx: StoreCtx, recipeId: string, version?: string): R<Version> {
  const l = version ? undefined : await getListing(ctx, recipeId);
  if (l && !l.ok) return l;
  const r = await getOne(ctx, `listings/${recipeId}/versions/${version ?? l?.value.latestVersion}`, VersionSchema, 'version');
  if (r.ok || r.error.code !== 'PERMISSION_DENIED') return r;
  const listing = l ?? (await getListing(ctx, recipeId));
  if (listing.ok && listing.value.price.amount > 0) {
    return err(storeError('NOT_ENTITLED', 'This automation is paid. Buy it to install it.', {
      recipeId, price: listing.value.price, signedIn: !!ctx.auth.currentUser,
    }));
  }
  return r;
}

/**
 * Version history, newest first (version, changelog, date, report). The same rule as getVersion: a paid
 * listing's versions need the entitlement (NOT_ENTITLED), the owner or an admin.
 */
export async function listVersions(ctx: StoreCtx, recipeId: string, n = 20): R<Version[]> {
  const q = query(collection(ctx.db, `listings/${recipeId}/versions`), orderBy('createdAt', 'desc'), limit(n));
  const r = await getMany(q, VersionSchema, 'version');
  if (r.ok || r.error.code !== 'PERMISSION_DENIED') return r;
  const listing = await getListing(ctx, recipeId);
  if (listing.ok && listing.value.price.amount > 0) {
    return err(storeError('NOT_ENTITLED', 'This automation is paid. Buy it to see its versions.', {
      recipeId, price: listing.value.price, signedIn: !!ctx.auth.currentUser,
    }));
  }
  return r;
}

export async function hasEntitlement(ctx: StoreCtx, recipeId: string): R<boolean> {
  const uid = requireUid(ctx);
  if (!uid.ok) return uid;
  try {
    return ok((await getDoc(doc(ctx.db, `entitlements/${entitlementId(uid.value, recipeId)}`))).exists());
  } catch (e) {
    const se = toStoreError(e);
    // A missing entitlement doc has no `uid` field for the rule to match, so it reads as denied.
    return se.code === 'PERMISSION_DENIED' ? ok(false) : err(se);
  }
}

// ---- Reviews, run marks, stats ---------------------------------------------
export const listReviews = (ctx: StoreCtx, recipeId: string, n = 20): R<Review[]> =>
  getMany(query(collection(ctx.db, `listings/${recipeId}/reviews`), orderBy('updatedAt', 'desc'), limit(n)), ReviewSchema, 'uid');

export const getReview = (ctx: StoreCtx, recipeId: string, uid: string): R<Review> =>
  getOne(ctx, `listings/${recipeId}/reviews/${uid}`, ReviewSchema, 'uid');

/** The verified-run marker that gates reviews; NOT_FOUND means no counted run yet. */
export async function getRunMark(ctx: StoreCtx, recipeId: string): R<RunMark> {
  const uid = requireUid(ctx);
  if (!uid.ok) return uid;
  return getOne(ctx, `runMarks/${runMarkId(uid.value, recipeId)}`, RunMarkSchema);
}

/** Owner only: daily counters for the last `days` days (UTC), newest first. */
export async function listDaily(ctx: StoreCtx, recipeId: string, days = 30, now = Date.now()): R<Daily[]> {
  // Key-range scan ascending, reversed here: the emulator rejects descending key scans.
  const from = dayKey(now - (days - 1) * 86_400_000);
  const r = await getMany(query(collection(ctx.db, `listings/${recipeId}/daily`), where(documentId(), '>=', from)), DailySchema, 'date');
  return r.ok ? ok(r.value.sort((a, b) => b.date.localeCompare(a.date))) : r;
}

export const getUserProfile = (ctx: StoreCtx, uid: string): R<UserProfile> => getOne(ctx, `users/${uid}`, UserProfileSchema, 'uid');

// ---- Orders, reports, demo -------------------------------------------------
/** The signed-in user's test-mode orders as buyer or seller, newest first. */
export async function listMyOrders(ctx: StoreCtx, as: 'buyer' | 'seller' = 'buyer'): R<Order[]> {
  const uid = requireUid(ctx);
  if (!uid.ok) return uid;
  // Sorted here: an orderBy would need a composite index for a list that stays small.
  const r = await getMany(query(collection(ctx.db, 'orders'), where(as === 'buyer' ? 'buyerUid' : 'sellerUid', '==', uid.value)), OrderSchema, 'id');
  return r.ok ? ok(r.value.sort((a, b) => b.createdAt - a.createdAt)) : r;
}

/** Admin only. */
export const listReports = (ctx: StoreCtx, status: Report['status'] = 'open', n = 50): R<Report[]> =>
  getMany(query(collection(ctx.db, 'reports'), where('status', '==', status), orderBy('createdAt', 'desc'), limit(n)), ReportSchema, 'id');

export const getDemoState = (ctx: StoreCtx): R<DemoPageState> => getOne(ctx, 'demo/state', DemoPageStateSchema);

/** Public icon URL, or NOT_FOUND when the listing has no icon. */
export async function iconUrl(fb: Pick<OnceFirebase, 'storage'>, recipeId: string): R<string> {
  try {
    return ok(await getDownloadURL(ref(fb.storage, iconPath(recipeId))));
  } catch (e) {
    return err(toStoreError(e));
  }
}
