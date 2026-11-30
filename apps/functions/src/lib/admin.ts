// Admin SDK init (LLD §14). Lazy so unit tests can import modules without touching Firebase.
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export { FieldValue, Timestamp } from 'firebase-admin/firestore';
export type { Firestore, Transaction } from 'firebase-admin/firestore';

export const REGION = 'us-central1';

/** True inside the local Functions emulator (set by firebase-tools, also during function discovery). */
export const isEmulator = (): boolean => process.env.FUNCTIONS_EMULATOR === 'true';

export const adminApp = (): App => getApps()[0] ?? initializeApp();

let firestore: Firestore | undefined;

export function db(): Firestore {
  if (!firestore) {
    firestore = getFirestore(adminApp());
    // Parsed Zod output can carry `undefined` for absent optional fields.
    firestore.settings({ ignoreUndefinedProperties: true });
  }
  return firestore;
}
