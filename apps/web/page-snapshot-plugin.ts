// Dev server only (apply: 'serve'): the hybrid page POSTs a copy of a page where it found no price, and this writes
// it to .build/page-snapshots/<host>-<time>-<mode>.html plus a .json with url, mode and reason (git-ignored), so a
// reader failure on a real shop can be fixed from what Once actually saw. Production builds have no such endpoint.
// A broken automation misses every few minutes, so the same page is kept once and each host keeps only its newest
// MAX_SNAPSHOTS_PER_HOST (the dev disk is small).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

export const MAX_SNAPSHOT_BYTES = 3 * 1024 * 1024;
export const MAX_SNAPSHOTS_PER_HOST = 20;
export interface Snapshot { url: string; mode: 'fetch' | 'render'; reason: string; html: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The snapshot in a request body, or undefined for anything else. */
export function parseSnapshot(v: unknown): Snapshot | undefined {
  if (!isObj(v)) return undefined;
  const { url, mode, reason, html } = v;
  if (typeof url !== 'string' || url.length > 2048 || typeof reason !== 'string' || reason.length > 2000 || typeof html !== 'string') return undefined;
  if (mode !== 'fetch' && mode !== 'render') return undefined;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
  } catch {
    return undefined;
  }
  return { url, mode, reason, html };
}

const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-(?:fetch|render)\.(?:html|json)$/;

/** Deletes this host's oldest snapshots beyond `keep` (both files of each). */
function prune(dir: string, host: string, keep: number): void {
  const bases = [...new Set(fs.readdirSync(dir)
    .filter((f) => f.startsWith(`${host}-`) && STAMP.test(f.slice(host.length + 1)))
    .map((f) => f.replace(/\.(?:html|json)$/, '')))].sort();
  for (const b of bases.slice(0, Math.max(0, bases.length - keep))) {
    for (const ext of ['.html', '.json']) fs.rmSync(path.join(dir, b + ext), { force: true });
  }
}

/**
 * Writes the two files and drops the host's oldest beyond `keep`; the name has only the host's safe characters, so
 * it stays inside `dir`. Returns the base path.
 */
export function writeSnapshot(dir: string, s: Snapshot, at = new Date(), keep = MAX_SNAPSHOTS_PER_HOST): string {
  const host = new URL(s.url).hostname.toLowerCase().replace(/[^a-z0-9.-]/g, '_').replace(/^\.+/, '') || 'page';
  const base = path.join(dir, `${host}-${at.toISOString().replace(/[:.]/g, '-')}-${s.mode}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${base}.html`, s.html);
  fs.writeFileSync(`${base}.json`, JSON.stringify({ at: at.toISOString(), url: s.url, mode: s.mode, reason: s.reason }, null, 2));
  prune(dir, host, keep);
  return base;
}

export function handleSnapshot(dir: string) {
  // The last page kept for each url and mode: the same page again is not written again.
  const last = new Map<string, string>();
  return (req: IncomingMessage, res: ServerResponse) => {
    const end = (code: number) => { res.statusCode = code; res.end(); };
    if (req.method !== 'POST') return end(405);
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return end(415);
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_SNAPSHOT_BYTES) { over = true; return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (over) return end(413);
      let s: Snapshot | undefined;
      try { s = parseSnapshot(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { s = undefined; }
      if (!s) return end(400);
      const key = `${s.mode} ${s.url}`;
      const hash = createHash('sha256').update(s.html).digest('hex');
      if (last.get(key) === hash) return end(204);
      try { writeSnapshot(dir, s); } catch { return end(500); }
      last.set(key, hash);
      end(204);
    });
  };
}

export function pageSnapshot(dir: string): Plugin {
  return {
    name: 'once-page-snapshot',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__page-snapshot', handleSnapshot(dir));
    },
  };
}
