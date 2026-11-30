// The seeded store in the Firestore emulator, for store specs (E2E-17..24): reads and test-only writes through the
// emulator's REST API with the owner token (`Bearer owner` bypasses the rules), and the panel's local Google sign-in
// (Settings → "Sign in with Google" against the Auth emulator).
import { expect, type Page } from '@playwright/test';
import type { Ext } from './extension';
import { EMULATORS, PROJECT } from './paths';

const DOCS = `${EMULATORS.firestore}/v1/projects/${PROJECT}/databases/(default)/documents`;
const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };

/** A Firestore REST value. */
export type FsValue =
  | { nullValue: null } | { booleanValue: boolean } | { integerValue: string } | { doubleValue: number } | { stringValue: string }
  | { timestampValue: string } | { arrayValue: { values?: FsValue[] } } | { mapValue: { fields?: Record<string, FsValue> } };

export function toFs(v: unknown): FsValue {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, toFs(x)])) } };
}

export function fromFs(v: FsValue): unknown {
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(fromFs);
  return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, fromFs(x)]));
}

/** A document as plain JSON (timestamps as ms), or undefined when it does not exist. */
export async function getDoc<T = Record<string, unknown>>(path: string): Promise<T | undefined> {
  const r = await fetch(`${DOCS}/${path}`, { headers: OWNER });
  if (r.status === 404) return undefined;
  if (!r.ok) throw new Error(`GET ${path}: HTTP ${r.status} ${await r.text()}`);
  return fromFs({ mapValue: (await r.json()) as { fields?: Record<string, FsValue> } }) as T;
}

/** The raw REST fields of a document (to copy one with a few fields changed). */
export async function rawDoc(path: string): Promise<Record<string, FsValue>> {
  const r = await fetch(`${DOCS}/${path}`, { headers: OWNER });
  if (!r.ok) throw new Error(`GET ${path}: HTTP ${r.status}`);
  return ((await r.json()) as { fields: Record<string, FsValue> }).fields;
}

/** Creates or merges a document (test setup only: clients never write Firestore directly). */
export async function setDoc(path: string, data: Record<string, unknown>, raw: Record<string, FsValue> = {}): Promise<void> {
  const fields = { ...raw, ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toFs(v)])) };
  const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(`\`${k}\``)}`).join('&');
  const r = await fetch(`${DOCS}/${path}?${mask}`, { method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error(`PATCH ${path}: HTTP ${r.status} ${await r.text()}`);
}

export async function deleteDoc(path: string): Promise<void> {
  const r = await fetch(`${DOCS}/${path}`, { method: 'DELETE', headers: OWNER });
  if (!r.ok && r.status !== 404) throw new Error(`DELETE ${path}: HTTP ${r.status}`);
}

/** Ids of the documents in a collection. */
export async function listIds(collection: string): Promise<string[]> {
  const r = await fetch(`${DOCS}/${collection}?pageSize=300`, { headers: OWNER });
  if (!r.ok) throw new Error(`LIST ${collection}: HTTP ${r.status}`);
  const j = (await r.json()) as { documents?: { name: string }[] };
  return (j.documents ?? []).map((d) => d.name.split('/').at(-1)!);
}

export interface ListingDoc {
  title: string; status: string; ownerUid: string; latestVersion: string; latestHash: string; authorName: string;
  price: { amount: number }; parent?: { id: string; version: string }; badge?: { passRate: number; n: number };
  stats: { installs: number; activeUsers7d: number; reports: number }; firstPublishedAt: number;
}
export const listing = (id: string): Promise<ListingDoc | undefined> => getDoc<ListingDoc>(`listings/${id}`);

/** A unique id suffix per run, so specs that create store data never collide with an earlier run's. */
export const runTag = (): string => Date.now().toString(36);

/**
 * Signs the panel in with a local test Google account (Auth emulator) from Settings and returns its uid. The same
 * email always gives the same uid.
 */
export async function signIn(ext: Ext, panel: Page, email: string, name = 'E2E person'): Promise<string> {
  await panel.goto(ext.url('/settings'));
  const account = panel.getByRole('region', { name: 'Account' }).or(panel.locator('section, article').filter({ has: panel.getByRole('heading', { name: 'Account' }) }).first());
  await expect(account.getByText(/Account id/)).toBeVisible();
  await panel.getByLabel('Email').fill(email);
  await panel.getByLabel('Display name (optional)').fill(name);
  await panel.getByRole('button', { name: 'Sign in with Google' }).click();
  await expect(panel.getByText('Google account', { exact: true })).toBeVisible();
  const uid = (await panel.locator('code').first().textContent())?.trim();
  expect(uid, 'signed-in uid').toBeTruthy();
  return uid!;
}

/** Gives a user the admin role (users/{uid}.roles), as an operator would in the console. */
export async function makeAdmin(uid: string): Promise<void> {
  // A profile is created by the user's first publish; an account that never published gets a minimal one.
  if (!(await getDoc(`users/${uid}`))) {
    await setDoc(`users/${uid}`, { displayName: 'E2E admin', createdAt: new Date(), trusted: false, sellerEligible: false, stats: { listings: 0, installs: 0, ratingAvg: 0 } });
  }
  await setDoc(`users/${uid}`, { roles: ['admin'] });
}

/** yyyymmdd (UTC) for `daysAgo` days before now: the daily doc id. */
export function dayKey(daysAgo = 0, now = Date.now()): string {
  return new Date(now - daysAgo * 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
}
