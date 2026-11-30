// Zips the built extension into dist-release/once-extension-<version>.zip (store-only zip, no deps).
// Fails if the bundle still carries test-build flags (fake AI, localhost allowed) or the App Check debug token.
// Usage: tsx scripts/build-release.ts [distDir] [outDir]
//        tsx scripts/build-release.ts --check <dir>   (scan only, e.g. apps/web/dist before a deploy)
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface ZipEntry {
  name: string;
  data: Buffer;
}

// Test-build markers that must never ship.
const MARKERS: { what: string; re: RegExp }[] = [
  { what: 'VITE_FAKE_AI', re: /VITE_FAKE_AI/ },
  { what: 'VITE_ALLOW_LOCALHOST', re: /VITE_ALLOW_LOCALHOST/ },
  { what: 'allowLocalhost enabled', re: /allowLocalhost["']?\s*:\s*(?:true|!0|1)\b/ },
];

const TEXT_EXT = /\.(js|mjs|cjs|html|json|css|txt|svg)$/i;

let crcTable: Uint32Array | undefined;

export function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of buf) crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Fixed timestamp (2026-01-01 00:00) so the same dist gives the same zip.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

// Minimal PKZIP writer: method 0 (stored), UTF-8 names, no zip64 (fine for an extension bundle).
export function zipStore(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    // extra, comment, disk, internal attrs = 0
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** `secrets` are literal values that must never ship (the App Check debug token); reported by name only. */
export function findMarkers(entries: ZipEntry[], secrets: string[] = []): string[] {
  const found: string[] = [];
  for (const { name, data } of entries) {
    if (!TEXT_EXT.test(name)) continue;
    const text = data.toString('utf8');
    for (const { what, re } of MARKERS) if (re.test(text)) found.push(`${name}: ${what}`);
    if (secrets.some((v) => text.includes(v))) found.push(`${name}: the App Check debug token`);
  }
  return found;
}

/** The debug token's value from the environment and the root .env files (values short enough to be a flag are ignored). */
export function debugTokens(root: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const out = new Set<string>();
  const add = (v: string | undefined) => { const t = v?.trim().replace(/^["']|["']$/g, ''); if (t && t.length >= 16) out.add(t); };
  add(env.VITE_APPCHECK_DEBUG);
  for (const f of ['.env', '.env.local', '.env.development', '.env.development.local']) {
    const path = join(root, f);
    if (!existsSync(path)) continue;
    for (const m of readFileSync(path, 'utf8').matchAll(/^[ \t]*VITE_APPCHECK_DEBUG[ \t]*=(.*)$/gm)) add(m[1]?.replace(/#.*$/, ''));
  }
  return [...out];
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

// Source maps are left out of the release zip.
export function collectEntries(distDir: string): ZipEntry[] {
  return walk(distDir)
    .filter((p) => !p.endsWith('.map'))
    .sort()
    .map((p) => ({ name: relative(distDir, p).split(sep).join('/'), data: readFileSync(p) }));
}

function readVersion(distDir: string, root: string): string {
  const manifest = join(distDir, 'manifest.json');
  const source = existsSync(manifest) ? manifest : join(root, 'apps/extension/package.json');
  const { version } = JSON.parse(readFileSync(source, 'utf8')) as { version?: string };
  if (!version) throw new Error(`no version in ${source}`);
  return version;
}

function fail(message: string): never {
  console.error(`build-release: ${message}`);
  process.exit(1);
}

function main(): void {
  const root = fileURLToPath(new URL('..', import.meta.url));
  if (process.argv[2] === '--check') {
    const dir = resolve(process.argv[3] ?? '');
    if (!existsSync(dir)) fail(`${dir} not found.`);
    const found = findMarkers(collectEntries(dir), debugTokens(root));
    for (const m of found) console.error(`  ${m}`);
    if (found.length) fail(`test-build markers or the debug token found in ${dir}.`);
    console.log(`build-release: ${dir} is clean.`);
    return;
  }
  const distDir = resolve(process.argv[2] ?? join(root, 'apps/extension/dist'));
  const outDir = resolve(process.argv[3] ?? join(root, 'dist-release'));

  for (const flag of ['VITE_FAKE_AI', 'VITE_ALLOW_LOCALHOST']) {
    if (process.env[flag]) fail(`${flag} is set in the environment; release builds need it off.`);
  }
  if (!existsSync(join(distDir, 'manifest.json'))) fail(`${distDir}/manifest.json not found. Run pnpm build:ext first.`);

  const entries = collectEntries(distDir);
  const markers = findMarkers(entries, debugTokens(root));
  if (markers.length > 0) {
    for (const m of markers) console.error(`  ${m}`);
    fail('test-build markers found in the bundle. Rebuild with pnpm build:ext (release flags off).');
  }

  const out = join(outDir, `once-extension-${readVersion(distDir, root)}.zip`);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(out, zipStore(entries));
  console.log(`build-release: wrote ${out} (${entries.length} files).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
