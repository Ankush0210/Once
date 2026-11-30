// Seeding and rules helpers for the C7–C12 emulator suites. All data is invented.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc as clientGetDoc, type Firestore as ClientFirestore } from 'firebase/firestore';
import { EMPTY_STATS, runMarkId } from '@once/store-client/types';
import { adminDb, PROJECT_ID } from './env';

export interface SeedListing {
  owner: string;
  price?: number;
  status?: string;
  kind?: string;
  extra?: Record<string, unknown>;
  version?: Record<string, unknown>;
}

export async function seedListing(id: string, { owner, price = 0, status = 'published', kind = 'watch', extra = {}, version = {} }: SeedListing): Promise<void> {
  const db = adminDb();
  await db.doc(`listings/${id}`).set({
    ownerUid: owner, authorName: 'Demo creator', title: `Listing ${id}`, description: 'An invented listing.', kind,
    category: 'shopping', tags: [], status, price: { amount: price, currency: 'USD' }, latestVersion: '1.0.0',
    stats: EMPTY_STATS, rating: { count: 0, sum: 0 }, rankScore: 0, trending7d: 0, ...extra,
  });
  await db.doc(`listings/${id}/versions/1.0.0`).set({ contentHash: 'c'.repeat(64), changelog: 'First.', ...version });
}

export const seedRunMark = (uid: string, recipeId: string, count = 1, lastAt = new Date()) =>
  adminDb().doc(`runMarks/${runMarkId(uid, recipeId)}`).set({ uid, recipeId, count, lastAt });

export const seedUser = (uid: string, data: Record<string, unknown> = {}) =>
  adminDb().doc(`users/${uid}`).set({
    displayName: 'User', createdAt: new Date(), roles: [], trusted: false, sellerEligible: false,
    stats: { listings: 0, installs: 0, ratingAvg: 0 }, ...data,
  });

export const getDoc = async (path: string) => (await adminDb().doc(path).get()).data();

/** Client contexts that read through the repo's real firestore.rules (C8/C9 rules checks). */
export function rulesEnv(): Promise<RulesTestEnvironment> {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  const rules = readFileSync(fileURLToPath(new URL('../../../../firestore.rules', import.meta.url)), 'utf8');
  return initializeTestEnvironment({ projectId: PROJECT_ID, firestore: { rules, host, port: Number(port) } });
}

/** A client read through the rules, as `uid` (or signed out when uid is undefined). */
export function clientRead(env: RulesTestEnvironment, path: string, uid?: string) {
  const ctx = uid ? env.authenticatedContext(uid) : env.unauthenticatedContext();
  return clientGetDoc(doc(ctx.firestore() as unknown as ClientFirestore, path));
}

/** Polls until `check` returns a value (for triggers). */
export async function eventually<T>(check: () => Promise<T | undefined>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('timed out waiting for the trigger');
    await new Promise((r) => setTimeout(r, 200));
  }
}
