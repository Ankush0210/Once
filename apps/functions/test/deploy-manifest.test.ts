// Regression: Cloud Build's npm rejects "workspace:" specifiers, so the deployed package.json (dist/) must
// list only external runtime packages, and the bundle must import nothing else.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { deployManifest, writeDeployDir } from '../deploy-manifest';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Parameters<typeof deployManifest>[0];

describe('deployManifest', () => {
  it('drops workspace packages and points main at the bundle', () => {
    const m = deployManifest(pkg) as { main: string; type: string; dependencies: Record<string, string> };
    expect(JSON.stringify(m)).not.toContain('workspace:');
    expect(Object.keys(m.dependencies).some((d) => d.startsWith('@once/'))).toBe(false);
    expect(m.dependencies).toMatchObject({ 'firebase-admin': expect.any(String), 'firebase-functions': expect.any(String) });
    expect(m).toMatchObject({ main: 'index.js', type: 'module', engines: pkg.engines });
  });

  it('writes package.json and env files into the deploy folder, and no symlinks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'once-fn-'));
    const out = join(dir, 'dist');
    mkdirSync(out);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { zod: '^3', '@once/spec': 'workspace:*' } }));
    writeFileSync(join(dir, '.env.demo-once'), 'ONCE_DEMO_KEY=local\n');
    writeDeployDir(dir, out);
    expect(JSON.parse(readFileSync(join(out, 'package.json'), 'utf8')).dependencies).toEqual({ zod: '^3' });
    expect(readFileSync(join(out, '.env.demo-once'), 'utf8')).toBe('ONCE_DEMO_KEY=local\n');
    expect(readdirSync(out).filter((f) => lstatSync(join(out, f)).isSymbolicLink())).toEqual([]);
    writeDeployDir(dir, out); // idempotent
  });

  it.skipIf(!existsSync(join(root, 'dist/index.js')))('the built bundle imports only deploy dependencies and Node built-ins', () => {
    const deps = Object.keys((deployManifest(pkg) as { dependencies: Record<string, string> }).dependencies);
    const code = readFileSync(join(root, 'dist/index.js'), 'utf8');
    const bare = [...code.matchAll(/from ["']([^"'./][^"']*)["']/g)].map((m) => m[1]!);
    const pkgName = (s: string) => (s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0]!);
    const unknown = bare.filter((s) => !builtinModules.includes(s.replace(/^node:/, '')) && !deps.includes(pkgName(s)));
    expect(unknown).toEqual([]);
  });
});
