// Typed callable errors: the client maps `details.code` back to a StoreError (store-client errors.ts).
import { HttpsError } from 'firebase-functions/v2/https';
import { httpsCodeFor, type StoreErrorCode } from '@once/store-client/types';

export function storeHttpsError(code: StoreErrorCode, message: string, detail?: unknown): HttpsError {
  return new HttpsError(httpsCodeFor(code), message, detail === undefined ? { code } : { code, detail });
}

/** Throws a typed HttpsError. */
export function fail(code: StoreErrorCode, message: string, detail?: unknown): never {
  throw storeHttpsError(code, message, detail);
}

/** The StoreErrorCode carried by an error thrown with `fail`, if any. */
export function storeCodeOf(e: unknown): StoreErrorCode | undefined {
  return e instanceof HttpsError ? (e.details as { code?: StoreErrorCode } | undefined)?.code : undefined;
}
