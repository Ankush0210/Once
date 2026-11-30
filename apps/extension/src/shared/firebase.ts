// Firebase in each extension context (B10, LLD §11.6). Order: initializeApp → App Check (debug token in dev) →
// emulators → anonymous auth → Remote Config → AI clients (getAI inside @once/ai/firebase-client). Once per context.
//
// Modes:
// - Local (no real config in .env.local): demo-once project, everything on the emulators; cloud AI (L2) reports
//   unavailable with a reason. On-device AI needs the Prompt API in Chrome.
// - Hybrid (real web config + VITE_USE_EMULATORS=1): Firebase AI Logic (Gemini Developer API free tier, on-device
//   and cloud) and App Check use the real project; Firestore, Auth, Functions and Storage stay on the emulators.
// - Test builds (VITE_FAKE_AI=1): FakeAIClient for both levels, scripted from chrome.storage.local.__fakeAiScript.
import { fakeClientsFromJson, type AIClient, type Policy } from '@once/ai';
import { createFirebaseClients } from '@once/ai/firebase-client';
import { err, ok, onceError, type Result } from '@once/spec';
import { initOnce, optionsFromEnv, type OnceFirebase } from '@once/store-client';
import { startAuth } from './auth';
import { FAKE_AI } from './env';
import { logStoreFailure, routeFirebaseLogs } from './log';
import { loadRc, policy as rcPolicy } from './rc';
import { local } from './storage';

export interface FirebaseHandle { fb?: OnceFirebase; reason?: string }

type Env = Record<string, string | boolean | undefined>;
let handle: FirebaseHandle | undefined;
let started: Promise<FirebaseHandle> | undefined;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** initializeApp + App Check + emulators, once per context. Never throws: a failure comes back as `reason`. */
export function connectFirebase(env?: Env): FirebaseHandle {
  if (handle) return handle;
  try {
    routeFirebaseLogs();
    // No env: optionsFromEnv reads each variable literally, so the bundle never holds the whole env.
    handle = { fb: initOnce(optionsFromEnv(env)) };
  } catch (e) {
    handle = { reason: `Firebase could not start: ${message(e)}` };
  }
  return handle;
}

/** The full init order (connect → anonymous auth → Remote Config). Safe to call more than once. */
export function startFirebase(env?: Env): Promise<FirebaseHandle> {
  started ??= (async () => {
    const h = connectFirebase(env);
    if (!h.fb) return h;
    const user = await startAuth(h.fb);
    if (!user.ok) logStoreFailure('anonymous sign-in failed', user.error);
    await loadRc(h.fb);
    return h;
  })();
  return started;
}

/** An AI client that is never available, with the reason (shown in Settings and in ledger reasons). */
export function downClient(level: 'L1' | 'L2', reason: string): AIClient & { reason: string } {
  return {
    level, reason,
    available: async () => false,
    generate: async () => err(onceError(level === 'L1' ? 'DEVICE_UNAVAILABLE' : 'CLOUD_UNAVAILABLE', reason)),
  };
}

export interface AIClients { device: AIClient; cloud: AIClient; builder: AIClient; fake: boolean }

export interface AIClientOpts { fb?: OnceFirebase; reason?: string; policy?: () => Policy; fakeAi?: boolean }

/**
 * The run's AI clients. Test builds read the fake script on every call, so a test can change it between runs.
 * With a Firebase app (local or real), FirebaseAIClient decides availability itself: L2 is unavailable on a
 * demo- project, L1 when Chrome has no Prompt API.
 */
export async function aiClients(o: AIClientOpts = {}): Promise<Result<AIClients>> {
  if (o.fakeAi ?? FAKE_AI) {
    const f = fakeClientsFromJson((await local.get('__fakeAiScript')) ?? {});
    if (!f.ok) return err(onceError('INTERNAL', `bad __fakeAiScript: ${f.error.message}`));
    const cloud = recorded(f.value.cloud);
    return ok({ device: recorded(f.value.device), cloud, builder: cloud, fake: true });
  }
  if (o.fb) {
    const c = createFirebaseClients(o.fb.app, o.policy ?? rcPolicy);
    return ok({ device: c.device, cloud: c.cloud, builder: c.builder, fake: false });
  }
  const reason = o.reason ?? 'Firebase is not initialized in this context';
  return ok({ device: downClient('L1', reason), cloud: downClient('L2', reason), builder: downClient('L2', reason), fake: false });
}

/** Test builds: keeps the last 200 prompts the fakes received in storage (__fakeAiCalls) for E2E assertions. */
function recorded(c: AIClient): AIClient {
  return {
    level: c.level,
    available: () => c.available(),
    async generate(p, schema, opts) {
      await local.update('__fakeAiCalls', (xs = []) => [...xs, { level: c.level, text: p.text, userText: p.userText, at: Date.now() }].slice(-200));
      return c.generate(p, schema, opts);
    },
  };
}

/** Tests. */
export function resetFirebase(): void {
  handle = undefined;
  started = undefined;
}
