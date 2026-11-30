// Shared setup for the emulator suites. `pnpm --filter @once/store-client test:emu` starts the emulators;
// emulators:exec sets the *_EMULATOR_HOST variables checked here.
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, setLogLevel, Timestamp, type DocumentData, type Firestore } from 'firebase/firestore';

export const PROJECT_ID = 'demo-once';
const HOSTS = ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST'] as const;

/** Fails loudly instead of skipping, so a run without emulators can't pass by running nothing. */
export function requireEmulators(): void {
  const missing = HOSTS.filter((v) => !process.env[v]);
  if (missing.length) {
    throw new Error(`Emulators are not running (${missing.join(', ')} unset). Run: pnpm --filter @once/store-client test:emu`);
  }
}

/** Rules test environment loaded with the repo's firestore.rules. */
export function rulesEnv(): Promise<RulesTestEnvironment> {
  setLogLevel('silent');
  return initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(new URL('../../../../firestore.rules', import.meta.url), 'utf8') },
  });
}

/** helpers.ts uses { toMillis } stand-ins; the emulator needs real Timestamps. */
export function ts(v: unknown): unknown {
  if (v && typeof v === 'object') {
    if ('toMillis' in v) return Timestamp.fromMillis((v as { toMillis(): number }).toMillis());
    if (Array.isArray(v)) return v.map(ts);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ts(x)]));
  }
  return v;
}
export const at = (ms: number) => ({ toMillis: () => ms });

/** Writes docs with the rules off. */
export const seed = (env: RulesTestEnvironment, docs: Record<string, unknown>) =>
  env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore() as unknown as Firestore;
    for (const [path, data] of Object.entries(docs)) await setDoc(doc(db, path), ts(data) as DocumentData);
  });

/** Reads a doc with the rules off (what the functions wrote). */
export async function read(env: RulesTestEnvironment, path: string): Promise<DocumentData | undefined> {
  let data: DocumentData | undefined;
  await env.withSecurityRulesDisabled(async (c) => {
    data = (await getDoc(doc(c.firestore() as unknown as Firestore, path))).data();
  });
  return data;
}
