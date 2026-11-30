import { describe, expect, it } from 'vitest';
import { storeError, toStoreError } from '../src/errors';

const e = (code: string, message = 'm', details?: unknown) => Object.assign(new Error(message), { code, details });

describe('toStoreError', () => {
  it.each([
    ['permission-denied', 'PERMISSION_DENIED'], // firestore
    ['functions/permission-denied', 'PERMISSION_DENIED'],
    ['functions/not-found', 'NOT_FOUND'],
    ['functions/resource-exhausted', 'RATE_LIMITED'],
    ['functions/invalid-argument', 'INVALID_ARGUMENT'],
    ['functions/unauthenticated', 'UNAUTHENTICATED'],
    ['functions/already-exists', 'DUPLICATE'],
    ['functions/failed-precondition', 'FAILED_PRECONDITION'],
    ['unavailable', 'UNAVAILABLE'],
    ['functions/deadline-exceeded', 'UNAVAILABLE'],
    ['storage/object-not-found', 'NOT_FOUND'],
    ['storage/unauthorized', 'PERMISSION_DENIED'],
    ['auth/network-request-failed', 'UNAUTHENTICATED'],
    ['functions/internal', 'INTERNAL'],
  ])('%s → %s', (code, expected) => {
    expect(toStoreError(e(code)).code).toBe(expected);
  });

  it('prefers typed details from functions', () => {
    expect(toStoreError(e('functions/permission-denied', 'Buy first', { code: 'NOT_ENTITLED', detail: { price: 5 } })))
      .toEqual({ code: 'NOT_ENTITLED', message: 'Buy first', detail: { price: 5 } });
  });

  it('ignores unknown detail codes and non-errors', () => {
    expect(toStoreError(e('functions/not-found', 'x', { code: 'WHATEVER' })).code).toBe('NOT_FOUND');
    expect(toStoreError(undefined)).toEqual({ code: 'INTERNAL', message: 'Store request failed' });
    expect(toStoreError('boom').code).toBe('INTERNAL');
  });

  it('storeError omits an undefined detail', () => {
    expect(storeError('NOT_FOUND', 'x')).toEqual({ code: 'NOT_FOUND', message: 'x' });
  });
});
