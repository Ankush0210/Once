// Maps Firestore and callable errors to StoreError. Duck-typed on `.code`/`.details` so it needs no SDK import.
import { StoreErrorDetailsSchema, type StoreError, type StoreErrorCode } from './types';

export const storeError = (code: StoreErrorCode, message: string, detail?: unknown): StoreError =>
  detail === undefined ? { code, message } : { code, message, detail };

const BY_SDK_CODE: Record<string, StoreErrorCode> = {
  'invalid-argument': 'INVALID_ARGUMENT',
  'out-of-range': 'INVALID_ARGUMENT',
  unauthenticated: 'UNAUTHENTICATED',
  'permission-denied': 'PERMISSION_DENIED',
  'not-found': 'NOT_FOUND',
  'object-not-found': 'NOT_FOUND', // storage/
  unauthorized: 'PERMISSION_DENIED', // storage/
  'already-exists': 'DUPLICATE',
  'resource-exhausted': 'RATE_LIMITED',
  'failed-precondition': 'FAILED_PRECONDITION',
  unavailable: 'UNAVAILABLE',
  'deadline-exceeded': 'UNAVAILABLE',
};

export function toStoreError(e: unknown): StoreError {
  const { code, message, details } = (e ?? {}) as { code?: unknown; message?: unknown; details?: unknown };
  const msg = typeof message === 'string' && message ? message : 'Store request failed';
  const typed = StoreErrorDetailsSchema.safeParse(details);
  if (typed.success) return storeError(typed.data.code, msg, typed.data.detail);
  if (typeof code === 'string' && code.startsWith('auth/')) return storeError('UNAUTHENTICATED', msg, { authCode: code });
  const sdk = typeof code === 'string' ? code.replace(/^(functions|firestore|storage)\//, '') : '';
  return storeError(BY_SDK_CODE[sdk] ?? 'INTERNAL', msg);
}
