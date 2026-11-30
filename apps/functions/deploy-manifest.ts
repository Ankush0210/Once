// Writes dist/package.json, a deploy manifest for when dist/ becomes the deploy unit
// (firebase.json functions.source = apps/functions/dist; not switched yet, see the fixer notes).
// Cloud Build runs `npm install` on the uploaded package.json, and npm rejects pnpm's "workspace:"
// protocol (EUNSUPPORTEDPROTOCOL). tsup bundles every @once/* package into dist/index.js, so the deploy
// manifest lists only the external runtime dependencies. Called from tsup's onSuccess.
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface Manifest {
  name: string;
  version: string;
  engines?: Record<string, string>;
  dependencies?: Record<string, string>;
}

/** package.json for dist/: the bundle as main, no workspace packages. */
export function deployManifest(pkg: Manifest): Record<string, unknown> {
  const dependencies = Object.fromEntries(Object.entries(pkg.dependencies ?? {}).filter(([, spec]) => !spec.startsWith('workspace:')));
  return { name: pkg.name, version: pkg.version, private: true, type: 'module', main: 'index.js', engines: pkg.engines, dependencies };
}

/** Functions env files are read from the source folder, so they go next to the bundle. */
const isEnvFile = (name: string): boolean => name.startsWith('.env') || name === '.secret.local';

export function writeDeployDir(root: string, outDir = join(root, 'dist')): void {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Manifest;
  writeFileSync(join(outDir, 'package.json'), `${JSON.stringify(deployManifest(pkg), null, 2)}\n`);
  for (const f of readdirSync(root).filter(isEnvFile)) copyFileSync(join(root, f), join(outDir, f));
  // Never put a symlink (e.g. node_modules) in dist/: tsup's `clean` follows it and deletes the targets.
}
