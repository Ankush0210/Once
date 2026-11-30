import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';
import { writeDeployDir } from './deploy-manifest';

// One ESM bundle for the Functions runtime. Workspace packages are bundled (they export TypeScript
// sources); the SDKs stay external. dist/ is the deploy unit: onSuccess writes its package.json
// without the workspace:* packages (see deploy-manifest.ts).
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: [/^@once\//],
  external: ['firebase-admin', 'firebase-functions', '@google/genai', 'zod'],
  onSuccess: async () => writeDeployDir(fileURLToPath(new URL('.', import.meta.url))),
});
