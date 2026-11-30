// Emulator test harness: users from the auth emulator, callables over HTTP (the callable protocol),
// and an Admin Firestore pointed at the emulator for seeding and assertions. Local only, no network.
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';

export const PROJECT_ID = 'demo-once';
const host = (env: string | undefined, fallback: string) => `http://${env ?? fallback}`;
const AUTH = host(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
const FIRESTORE = host(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
// ONCE_FUNCTIONS_EMULATOR_HOST: only when the emulators run on non-default ports.
const FUNCTIONS = `${host(process.env.ONCE_FUNCTIONS_EMULATOR_HOST, '127.0.0.1:5001')}/${PROJECT_ID}/us-central1`;

/** emulators:exec sets these; without them the suites skip. */
export const emulatorsUp = Boolean(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST);

export function adminDb(): Firestore {
  const app = getApps()[0] ?? initializeApp({ projectId: PROJECT_ID });
  return getFirestore(app);
}

export async function clearFirestore(): Promise<void> {
  await fetch(`${FIRESTORE}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
}

export interface TestUser { uid: string; idToken: string }

async function identity(path: string, body: object): Promise<TestUser> {
  const res = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/${path}?key=demo-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnSecureToken: true, ...body }),
  });
  const json = (await res.json()) as { localId?: string; idToken?: string; error?: unknown };
  if (!json.localId || !json.idToken) throw new Error(`auth emulator: ${JSON.stringify(json.error ?? json)}`);
  return { uid: json.localId, idToken: json.idToken };
}

let seq = 0;

export const anonymousUser = (): Promise<TestUser> => identity('accounts:signUp', {});

/** A google.com account. The auth emulator accepts an unsigned JSON id_token. */
export function googleUser(name = 'Demo creator'): Promise<TestUser> {
  const email = `creator-${Date.now()}-${seq++}@example.com`;
  const idToken = JSON.stringify({ sub: email.replace(/\W/g, '-'), email, email_verified: true, name });
  return identity('accounts:signInWithIdp', {
    postBody: `id_token=${encodeURIComponent(idToken)}&providerId=google.com`,
    requestUri: 'http://localhost',
    returnIdpCredential: true,
  });
}

const b64url = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
/** The functions emulator decodes App Check tokens without verifying them (skipTokenVerification). */
export const FAKE_APP_CHECK = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ sub: '1:000000000000:web:demo', aud: [`projects/${PROJECT_ID}`] })}.sig`;

export type CallResult =
  | { ok: true; result: unknown }
  | { ok: false; status: string; code?: string; message: string; detail?: unknown };

/** Calls a callable like the client SDK does. `appCheck` defaults to true. */
export async function call(name: string, data: unknown, opts: { user?: TestUser; appCheck?: boolean } = {}): Promise<CallResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.user) headers.Authorization = `Bearer ${opts.user.idToken}`;
  if (opts.appCheck !== false) headers['X-Firebase-AppCheck'] = FAKE_APP_CHECK;
  const res = await fetch(`${FUNCTIONS}/${name}`, { method: 'POST', headers, body: JSON.stringify({ data }) });
  const body = (await res.json()) as { result?: unknown; error?: { status: string; message: string; details?: { code?: string; detail?: unknown } } };
  if (body.error) {
    return { ok: false, status: body.error.status, code: body.error.details?.code, message: body.error.message, detail: body.error.details?.detail };
  }
  return { ok: true, result: body.result };
}

/** Firestore Timestamps → epoch ms, so docs can be parsed with the store-client read schemas. */
export function plain(v: unknown): unknown {
  if (v instanceof Timestamp) return v.toMillis();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}
