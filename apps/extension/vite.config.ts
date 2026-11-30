// Plain Vite multi-entry build (crxjs isn't used): side panel and offscreen as HTML pages, the
// service worker as an ES module at dist/sw.js, and the content script as a self-contained IIFE at
// dist/content.js (a second build, since injected scripts can't import). dist/ loads unpacked. once.html is the side
// panel's home: the web page's Once app (apps/web/src/hybrid, through the @hybrid alias), so both run the same code.
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build, defineConfig, loadEnv, type Plugin } from 'vite';
import { buildFlags, manifest } from './manifest.config';
import { LOCAL_ONCE_PAGE, storeOriginsFor } from './src/shared/store-origins';

const root = fileURLToPath(new URL('.', import.meta.url));
const envDir = resolve(root, '../..');             // .env.local lives at the repo root
const outDir = resolve(root, 'dist');
const alias = { '@hybrid': resolve(root, '../web/src/hybrid') };
const REQUIRED = ['manifest.json', 'sw.js', 'once.html', 'sidepanel.html', 'offscreen.html', 'site-access.html', 'content.js'];

function defines(mode: string, env: Record<string, string>) {
  const flags = buildFlags(mode, env);
  if (mode === 'production' && (env.VITE_FAKE_AI === '1' || env.VITE_ALLOW_LOCALHOST === '1')) {
    console.warn('[once] VITE_FAKE_AI / VITE_ALLOW_LOCALHOST are ignored in release builds');
  }
  return {
    'import.meta.env.VITE_FAKE_AI': JSON.stringify(flags.VITE_FAKE_AI),
    'import.meta.env.VITE_ALLOW_LOCALHOST': JSON.stringify(flags.VITE_ALLOW_LOCALHOST),
    // Where the Once page's demo pages live (apps/web/src/hybrid/demo-origin.ts). Never local in a release build.
    'import.meta.env.VITE_ONCE_PAGE_ORIGIN': JSON.stringify(flags.VITE_ALLOW_LOCALHOST
      ? LOCAL_ONCE_PAGE.origin
      : storeOriginsFor(env.VITE_FIREBASE_PROJECT_ID, false)[0] ?? 'https://once.invalid'),
  };
}

/**
 * Empties dist/ once, emits manifest.json, builds content.js, then checks every file the manifest
 * needs exists. dist/ is emptied here, not by Vite, because Vite would empty it again on every watch
 * rebuild and delete content.js, which the main build doesn't produce.
 */
function extension(mode: string, env: Record<string, string>): Plugin {
  let watching = false;
  let contentStarted = false;
  let cleaned = false;
  return {
    name: 'once-extension',
    apply: 'build',
    buildStart() {
      if (cleaned) return;
      cleaned = true;
      rmSync(outDir, { recursive: true, force: true });
    },
    generateBundle() {
      watching = this.meta.watchMode;
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(manifest(mode, env), null, 2) });
    },
    async closeBundle() {
      if (contentStarted && watching) return;        // the content build watches on its own
      contentStarted = true;
      await build({
        configFile: false,
        root,
        mode,
        envDir,
        publicDir: false,
        logLevel: 'warn',
        define: { ...defines(mode, env), 'process.env.NODE_ENV': JSON.stringify(mode === 'production' ? 'production' : 'development') },
        build: {
          outDir,
          emptyOutDir: false,
          sourcemap: mode === 'production' ? false : 'inline',
          watch: watching ? {} : null,
          lib: { entry: resolve(root, 'src/content/index.ts'), formats: ['iife'], name: 'onceContent', fileName: () => 'content.js' },
          rollupOptions: { output: { inlineDynamicImports: true } },
        },
      });
      if (!watching) {
        const missing = REQUIRED.filter((f) => !existsSync(resolve(outDir, f)));
        if (missing.length) throw new Error(`extension build is missing ${missing.join(', ')}`);
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, 'VITE_');
  return {
    root,
    envDir,
    plugins: [react(), extension(mode, env)],
    resolve: { alias },
    define: defines(mode, env),
    publicDir: false,
    build: {
      outDir,
      emptyOutDir: false,                            // the plugin empties it once (see above)
      sourcemap: mode !== 'production',
      modulePreload: { polyfill: false },
      rollupOptions: {
        input: {
          once: resolve(root, 'once.html'),
          sidepanel: resolve(root, 'sidepanel.html'),
          offscreen: resolve(root, 'offscreen.html'),
          // ASK_SITE's "Allow Once to read <host>?" window (src/site-access).
          siteaccess: resolve(root, 'site-access.html'),
          sw: resolve(root, 'src/sw/index.ts'),
        },
        output: { entryFileNames: (c) => (c.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') },
      },
    },
  };
});
