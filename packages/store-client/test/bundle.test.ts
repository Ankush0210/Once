// Regression: the App Check debug token from .env.local ended up in the hosted production bundle. Builds a tiny
// entry that calls optionsFromEnv() with a real Vite build (the one apps use) and greps the output for the token.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

interface BuildOutput { output: { type: string; code?: string }[] }
type Build = (config: Record<string, unknown>) => Promise<BuildOutput | BuildOutput[]>;

// vite is not a dependency of this package; use the copy vitest runs on.
const fromVitest = createRequire(createRequire(import.meta.url).resolve('vitest/package.json'));
const { build } = (await import(pathToFileURL(fromVitest.resolve('vite')).href)) as { build: Build };

const TOKEN = 'SENTINEL-debug-token-0000-1111-2222'; // invented test vector, check-secrets: allow
const KEY = 'AIza-SENTINEL-api-key';
const entry = fileURLToPath(new URL('./fixtures/bundle-entry.ts', import.meta.url));
const saved = { NODE_ENV: process.env.NODE_ENV };

async function bundle(mode: 'production' | 'development'): Promise<string> {
  // Vite reads VITE_* from process.env too, and derives DEV from NODE_ENV (vitest sets it to "test").
  process.env.NODE_ENV = mode;
  process.env.VITE_APPCHECK_DEBUG = TOKEN;
  process.env.VITE_FIREBASE_API_KEY = KEY;
  const out = await build({
    configFile: false,
    envDir: fileURLToPath(new URL('./fixtures/', import.meta.url)),
    mode,
    logLevel: 'silent',
    build: {
      write: false,
      minify: mode === 'production',
      lib: { entry, formats: ['es'], fileName: 'entry' },
      rollupOptions: { external: [/^firebase\//, /^@once\//] },
    },
  });
  return (Array.isArray(out) ? out : [out]).flatMap((o) => o.output).map((c) => c.code ?? '').join('\n');
}

describe('bundle: App Check debug token', () => {
  afterEach(() => {
    process.env.NODE_ENV = saved.NODE_ENV;
    delete process.env.VITE_APPCHECK_DEBUG;
    delete process.env.VITE_FIREBASE_API_KEY;
  });

  it('a production build does not contain the token (the public web config still does)', async () => {
    const code = await bundle('production');
    expect(code).toContain(KEY);
    expect(code).not.toContain(TOKEN);
  }, 30_000);

  it('a dev build still gets it, for hybrid testing', async () => {
    expect(await bundle('development')).toContain(TOKEN);
  }, 30_000);
});
