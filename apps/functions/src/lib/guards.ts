// v2 callable wrapper (card C3): App Check, auth, Google-linked check, Zod input parsing, rate limit and
// typed errors, in that order. Every store callable goes through `callable`.
import { logger } from 'firebase-functions';
import { HttpsError, onCall, type CallableFunction, type CallableOptions, type CallableRequest } from 'firebase-functions/v2/https';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { z } from 'zod';
import { db, isEmulator, REGION, type Firestore } from './admin';
import { fail, storeHttpsError } from './errors';
import { hitRateLimit, RATE_LIMITS, type RateLimit } from './ratelimit';

export interface Caller {
  uid: string;
  token: DecodedIdToken;
  /** Signed in with (or linked to) a Google account, not only anonymous. */
  google: boolean;
}

export interface GuardedRequest<T> {
  data: T;
  caller: Caller;
  raw: CallableRequest<unknown>;
}

export interface CallableSpec<S extends z.ZodTypeAny> {
  name: string;
  schema: S;
  /** 'google' rejects anonymous accounts with GOOGLE_REQUIRED. Default 'user'. */
  auth?: 'user' | 'google';
  /**
   * 'required' (default) enforces App Check in production; the local emulator lets requests without a
   * token through, because local clients run without reCAPTCHA. 'always' enforces it in the emulator too.
   */
  appCheck?: 'required' | 'always';
  /** Default RATE_LIMITS[name]; null for none. */
  rateLimit?: RateLimit | null;
  secrets?: CallableOptions['secrets'];
}

export function isGoogleLinked(token: DecodedIdToken): boolean {
  const fb = token.firebase as { sign_in_provider?: string; identities?: Record<string, unknown[]> } | undefined;
  return fb?.sign_in_provider === 'google.com' || (fb?.identities?.['google.com']?.length ?? 0) > 0;
}

/** Runs every guard and returns the parsed request. Exported for unit tests. */
export async function guard<S extends z.ZodTypeAny>(spec: CallableSpec<S>, req: CallableRequest<unknown>): Promise<GuardedRequest<z.infer<S>>> {
  if (!req.app && (spec.appCheck === 'always' || !isEmulator())) {
    fail('APP_CHECK', 'This request needs a valid App Check token.');
  }
  if (!req.auth) fail('UNAUTHENTICATED', 'Sign in first.');
  const caller: Caller = { uid: req.auth.uid, token: req.auth.token, google: isGoogleLinked(req.auth.token) };
  if (spec.auth === 'google' && !caller.google) fail('GOOGLE_REQUIRED', 'Sign in with Google to do this.');

  const parsed = spec.schema.safeParse(req.data);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    fail('INVALID_ARGUMENT', `Invalid ${spec.name} request${first ? `: ${first.path.join('.')} ${first.message}` : ''}`, parsed.error.issues);
  }

  const limit = spec.rateLimit === undefined ? RATE_LIMITS[spec.name] : spec.rateLimit;
  if (limit) await hitRateLimit(db(), caller.uid, spec.name, limit);
  return { data: parsed.data, caller, raw: req };
}

export function callable<S extends z.ZodTypeAny, R>(
  spec: CallableSpec<S>,
  handler: (req: GuardedRequest<z.infer<S>>) => Promise<R>,
): CallableFunction<unknown, Promise<R>> {
  // App Check is checked in `guard` (not enforceAppCheck) so the client gets the typed APP_CHECK code.
  return onCall({ region: REGION, enforceAppCheck: false, secrets: spec.secrets ?? [] }, async (req) => {
    try {
      return await handler(await guard(spec, req));
    } catch (e) {
      if (e instanceof HttpsError) throw e;
      logger.error(`${spec.name} failed`, e);
      throw storeHttpsError('INTERNAL', 'Something went wrong on our side. Try again.');
    }
  });
}

/** Banned accounts can't publish, review, report or buy. */
export async function assertNotBanned(store: Firestore, uid: string): Promise<void> {
  const user = await store.collection('users').doc(uid).get();
  if (user.get('banned') === true) fail('BANNED', 'This account is banned.');
}
