// Static HTML snapshots of the demo apps and demo pages (v1/v2), exported by apps/demo-apps
// (`UPDATE_DOM_SNAPSHOTS=1 pnpm --filter @once/demo-apps test`). Test-only: reads files with node:fs.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type SnapshotLayout = 'v1' | 'v2';

export interface DomSnapshot {
  name: string; // `<app>-<page>-<layout>`, e.g. "shop-product-v2"
  app: 'shop' | 'mail' | 'portal' | 'pages';
  page: string;
  layout: SnapshotLayout;
  url: string; // where the live page is served by `pnpm demo:serve`
  html: string;
}

export const DEMO_ORIGIN = 'http://localhost:5174';

// Paths, not URL objects: under happy-dom the global URL is not Node's, and fs rejects it.
const dir = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(join(dir, file), 'utf8');
const manifest = JSON.parse(read('manifest.json')) as Omit<DomSnapshot, 'html'>[];

export const DOM_SNAPSHOTS: Readonly<Record<string, DomSnapshot>> = Object.freeze(
  Object.fromEntries(manifest.map((m) => [m.name, { ...m, html: read(`${m.name}.html`) }])),
);

export const SNAPSHOT_NAMES: readonly string[] = manifest.map((m) => m.name);

export function snapshotHtml(name: string): string {
  const s = DOM_SNAPSHOTS[name];
  if (!s) throw new Error(`Unknown DOM snapshot "${name}"`);
  return s.html;
}

// Finds the snapshot for a URL in a layout. Matches origin + pathname; the query string is ignored
// (e.g. any /demo/shop/search?q=… maps to the "kettle" results snapshot).
export function snapshotForUrl(url: string, layout: SnapshotLayout): DomSnapshot | undefined {
  let target: URL;
  try {
    target = new URL(url, DEMO_ORIGIN);
  } catch {
    return undefined;
  }
  return Object.values(DOM_SNAPSHOTS).find((s) => {
    const u = new URL(s.url);
    return s.layout === layout && u.origin === target.origin && u.pathname === target.pathname.replace(/(.)\/$/, '$1');
  });
}
