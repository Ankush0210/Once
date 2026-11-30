// demoPage and demoControl (card C12, LLD §13). The Hosting rewrite /demo-pages/** lands on demoPage,
// which renders the same pages as the local Vite middleware (apps/demo-apps/server/pages.ts, bundled
// by tsup) from Firestore `demo/state`. demoControl changes that state: admin or the demo key only.
import { createHash, timingSafeEqual } from 'node:crypto';
import { onRequest } from 'firebase-functions/v2/https';
import { CALLABLES, type DemoControlResponse } from '@once/store-client/types';
import {
  DEFAULT_DEMO_PAGE_STATE, isDemoPageName, mergeDemoPageState, render, type DemoPageState,
} from '../../demo-apps/server/pages';
import { isAdmin } from './admin-actions';
import { db, FieldValue, isEmulator, REGION } from './lib/admin';
import { fail } from './lib/errors';
import { callable } from './lib/guards';

export const DEMO_STATE_DOC = 'demo/state';
/** Emulator-only key so local tests and the local control page work without configuration. */
export const LOCAL_DEMO_KEY = 'local-demo-key';
const STATE_KEYS = ['layout', 'resultsPosted', 'price', 'inStock', 'newPosts'] as const;

/** The stored state merged over the defaults; a missing or malformed doc renders the defaults. */
export function storedDemoState(data: Record<string, unknown> | undefined): DemoPageState {
  const known = Object.fromEntries(STATE_KEYS.filter((k) => data?.[k] !== undefined).map((k) => [k, data?.[k]]));
  const merged = mergeDemoPageState(DEFAULT_DEMO_PAGE_STATE, known);
  return merged.ok ? merged.state : { ...DEFAULT_DEMO_PAGE_STATE };
}

export interface DemoPageResponse { status: number; contentType: string; body: string }

/** `path` is "/demo-pages/<page>" behind Hosting or "/<page>" on the function URL. */
export function demoPageResponse(method: string, path: string, state: DemoPageState): DemoPageResponse {
  const name = path.replace(/^\/demo-pages(?=\/|$)/, '').replace(/^\/+|\/+$/g, '');
  if (method !== 'GET' && method !== 'HEAD') return { status: 405, contentType: 'text/plain; charset=utf-8', body: 'Use GET.' };
  if (!isDemoPageName(name)) return { status: 404, contentType: 'text/plain; charset=utf-8', body: 'Unknown demo page' };
  return { status: 200, contentType: 'text/html; charset=utf-8', body: render(name, state) };
}

export const demoPage = onRequest({ region: REGION }, async (req, res) => {
  const snap = await db().doc(DEMO_STATE_DOC).get();
  const r = demoPageResponse(req.method, req.path, storedDemoState(snap.data()));
  // Recipes watch these pages for changes, so no cache may hide a state switch.
  res.status(r.status).set('Content-Type', r.contentType).set('Cache-Control', 'no-store').send(r.body);
});

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Constant-time key check. No configured key (and not the emulator) means the key path is closed. */
export function demoKeyMatches(given: string | undefined, expected = process.env.ONCE_DEMO_KEY ?? (isEmulator() ? LOCAL_DEMO_KEY : undefined)): boolean {
  if (!given || !expected) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

export const demoControl = callable(
  { name: 'demoControl', schema: CALLABLES.demoControl.request },
  async ({ data, caller }): Promise<DemoControlResponse> => {
    const store = db();
    if (!demoKeyMatches(data.key) && !(await isAdmin(store, caller))) {
      fail('PERMISSION_DENIED', 'Changing the demo pages needs an admin account or the demo key.');
    }
    const { key: _key, reset, ...patch } = data;
    const ref = store.doc(DEMO_STATE_DOC);
    const state = await store.runTransaction(async (tx) => {
      const base = reset ? { ...DEFAULT_DEMO_PAGE_STATE } : storedDemoState((await tx.get(ref)).data());
      const merged = mergeDemoPageState(base, patch);
      if (!merged.ok) fail('INVALID_ARGUMENT', merged.error);
      tx.set(ref, { ...merged.state, updatedAt: FieldValue.serverTimestamp() });
      return merged.state;
    });
    return { state };
  },
);
