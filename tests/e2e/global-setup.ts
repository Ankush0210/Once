// E2E global setup (T1): builds the test extension against the local emulator config, makes the copy the browser
// loads, rebuilds the functions bundle and starts the Firebase emulators (auth, firestore, functions, storage) unless
// they already run, seeds the store with the 13 recipes plus their activity (daily docs and ranking fields, see
// seed-activity.ts), and returns the teardown that stops what it started.
//
// The test build always uses the local demo-once config, even when .env.local holds a real project: fake AI makes
// real AI Logic pointless here, and Remote Config from a real project would make runs depend on console values.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EMULATORS, EXT_BUILD, EXT_DIR, LOG_DIR, PROJECT, ROOT, STATE_FILE } from './fixtures/paths';

const HUB = 'http://127.0.0.1:4400/emulators';
const NEEDED = ['auth', 'firestore', 'functions', 'storage'] as const;

/** Local config for the e2e build: process env beats .env files in Vite's loadEnv. */
export const LOCAL_BUILD_ENV: Record<string, string> = {
  VITE_FIREBASE_API_KEY: '', VITE_FIREBASE_AUTH_DOMAIN: '', VITE_FIREBASE_PROJECT_ID: 'demo-once', VITE_FIREBASE_APP_ID: '',
  VITE_FIREBASE_STORAGE_BUCKET: '', VITE_FIREBASE_MESSAGING_SENDER_ID: '', VITE_APPCHECK_DEBUG: '', VITE_RECAPTCHA_ENTERPRISE_KEY: '',
  VITE_OAUTH_CLIENT_ID: '', VITE_USE_EMULATORS: '1', VITE_DEMO_BASE_URL: 'http://localhost:5174',
};

/** Chrome's permission prompts can't be clicked from Playwright, so the copy grants the optional APIs up front. */
export const PREGRANTED = ['tabs', 'downloads', 'clipboardWrite', 'debugger'];

function run(cmd: string, args: string[], env: Record<string, string> = {}, log?: string): void {
  const out = log ? openSync(resolve(LOG_DIR, log), 'w') : 'inherit';
  const r = spawnSync(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', out, out] });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status})${log ? `; see ${resolve(LOG_DIR, log)}` : ''}`);
}

/** What the functions emulator loads (apps/functions package.json `main`). */
export const FUNCTIONS_BUNDLE = resolve(ROOT, 'apps/functions/dist/index.js');

/**
 * Whether to rebuild the functions bundle before starting the emulators: always (tsup takes seconds, and a bundle
 * older than apps/functions/src or the bundled @once/* packages would serve code that no longer exists), except
 * with E2E_SKIP_BUILD=1 when a bundle is already there, the same switch that reuses the extension build.
 */
export function buildFunctionsFirst(env: Record<string, string | undefined>, bundleExists: boolean): boolean {
  return env.E2E_SKIP_BUILD !== '1' || !bundleExists;
}

function prepareExtension(): void {
  if (process.env.E2E_SKIP_BUILD !== '1') run('pnpm', ['--filter', '@once/extension', 'build:test'], LOCAL_BUILD_ENV, 'build-extension.log');
  if (!existsSync(resolve(EXT_BUILD, 'manifest.json'))) throw new Error(`no extension build at ${EXT_BUILD}: run pnpm build:ext:test`);
  rmSync(EXT_DIR, { recursive: true, force: true });
  cpSync(EXT_BUILD, EXT_DIR, { recursive: true });
  const file = resolve(EXT_DIR, 'manifest.json');
  const m = JSON.parse(readFileSync(file, 'utf8')) as { permissions: string[]; optional_permissions?: string[] };
  m.permissions = [...new Set([...m.permissions, ...PREGRANTED])];
  m.optional_permissions = (m.optional_permissions ?? []).filter((p) => !PREGRANTED.includes(p));
  writeFileSync(file, JSON.stringify(m, null, 2));
}

async function up(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}

/** Every port answers and the functions are loaded (the port opens before the functions are). */
async function emulatorsUp(): Promise<boolean> {
  const all = await Promise.all(NEEDED.map((k) => up(EMULATORS[k])));
  if (!all.every(Boolean)) return false;
  try {
    const r = await fetch(`${EMULATORS.functions}/${PROJECT}/us-central1/publishRecipe`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"data":{}}', signal: AbortSignal.timeout(5000),
    });
    return r.status !== 404;
  } catch {
    return false;
  }
}

/** The functions emulator passes its whole env to the functions: tests must use the local moderation fallback. */
export function withoutGeminiKey(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { GEMINI_API_KEY: _key, ...rest } = env;
  return rest;
}

async function startEmulators(): Promise<ChildProcess | undefined> {
  if (await up(HUB)) {                                             // reuse a running set (pnpm emulators)
    // Emulators started elsewhere keep their own env; a GEMINI_API_KEY there makes publishes call Gemini.
    if (process.env.GEMINI_API_KEY) console.warn('[e2e] reusing running emulators: if they were started with GEMINI_API_KEY, publishes call real Gemini');
    const end = Date.now() + 60_000;
    while (!(await emulatorsUp())) {
      if (Date.now() > end) throw new Error('running emulators found, but auth/firestore/functions/storage are not all ready');
      await new Promise((r) => setTimeout(r, 1000));
    }
    return undefined;
  }
  if (buildFunctionsFirst(process.env, existsSync(FUNCTIONS_BUNDLE))) run('pnpm', ['build:functions'], {}, 'build-functions.log');
  const log = openSync(resolve(LOG_DIR, 'emulators.log'), 'w');
  const child = spawn('pnpm', ['exec', 'firebase', 'emulators:start', '--project', 'demo-once', '--only', NEEDED.join(',')], {
    cwd: ROOT, detached: true, stdio: ['ignore', log, log], env: withoutGeminiKey(process.env),
  });
  const end = Date.now() + 180_000;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`the emulators exited (${child.exitCode}); see ${resolve(LOG_DIR, 'emulators.log')}`);
    if ((await up(HUB)) && (await emulatorsUp())) return child;
    await new Promise((r) => setTimeout(r, 1000));
  }
  stop(child);
  throw new Error(`the emulators did not start in 180 s; see ${resolve(LOG_DIR, 'emulators.log')}`);
}

function stop(child: ChildProcess | undefined): void {
  if (!child?.pid) return;
  try { process.kill(-child.pid, 'SIGINT'); } catch { /* already gone */ }
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  mkdirSync(LOG_DIR, { recursive: true });
  prepareExtension();
  let child: ChildProcess | undefined;
  let store = false;
  if (process.env.E2E_NO_EMULATORS !== '1') {
    child = await startEmulators();
    try {
      // The seed is idempotent: one retry covers an emulator connection dropped mid-seed (seen locally as ECONNRESET).
      try {
        run('pnpm', ['seed'], {}, 'seed.log');
      } catch {
        await new Promise((r) => setTimeout(r, 3000));
        run('pnpm', ['seed'], {}, 'seed-retry.log');
      }
      run('pnpm', ['exec', 'tsx', 'tests/e2e/seed-activity.ts'], {}, 'seed-activity.log');
    } catch (e) {
      stop(child);
      throw e;
    }
    store = true;
  }
  writeFileSync(STATE_FILE, JSON.stringify({ store, startedEmulators: !!child }));
  return async () => {
    stop(child);
    if (child) await new Promise((r) => setTimeout(r, 2000));
  };
}
