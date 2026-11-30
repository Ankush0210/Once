import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { demoPagesPlugin } from '../demo-apps/server/plugin';
import { pageSnapshot } from './page-snapshot-plugin';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');

// Dev server only: the hybrid demo POSTs each build/run result here; appended to .build/hybrid-runs.json (git-ignored).
function hybridLog(): Plugin {
  const file = path.join(repoRoot, '.build', 'hybrid-runs.json');
  return {
    name: 'once-hybrid-log',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__hybrid-log', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
        let body = '';
        req.on('data', (c) => { body += c; if (body.length > 2_000_000) req.destroy(); });
        req.on('end', () => {
          try {
            const entry: unknown = JSON.parse(body);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            const all: unknown[] = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as unknown[]) : [];
            all.push(entry);
            fs.writeFileSync(file, JSON.stringify(all, null, 2));
            res.statusCode = 204;
          } catch {
            res.statusCode = 400;
          }
          res.end();
        });
      });
    },
  };
}

// The web store is a static SPA (LLD §15). Hosting serves dist/ with the demo apps copied to dist/demo.
// .env.local lives at the repo root, shared with the extension.
export default defineConfig({
  envDir: repoRoot,
  // demoPagesPlugin serves /demo-pages/* same-origin, so the Once page can fetch them without CORS.
  plugins: [react(), hybridLog(), pageSnapshot(path.join(repoRoot, '.build', 'page-snapshots')), demoPagesPlugin()],
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
  build: {
    rollupOptions: {
      input: { main: path.join(here, 'index.html'), hybrid: path.join(here, 'hybrid.html') },
    },
  },
});
