// The dev server's /__page-snapshot endpoint: validates the JSON body and writes two files into its folder only.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleSnapshot, MAX_SNAPSHOT_BYTES, MAX_SNAPSHOTS_PER_HOST, pageSnapshot, parseSnapshot, writeSnapshot } from '../page-snapshot-plugin';

const GOOD = { url: 'https://shop.example/p/1', mode: 'render' as const, reason: 'no prices were found', html: '<html><body>₹1</body></html>' };
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'once-snap-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function post(body: string | Buffer, opts: { method?: string; type?: string; handler?: ReturnType<typeof handleSnapshot> } = {}): Promise<number> {
  const req = Object.assign(new EventEmitter(), { method: opts.method ?? 'POST', headers: { 'content-type': opts.type ?? 'application/json' } });
  return new Promise((resolve) => {
    const res = { statusCode: 200, end: () => resolve(res.statusCode) };
    (opts.handler ?? handleSnapshot(dir))(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
    for (let i = 0; i < buf.length; i += 1 << 20) req.emit('data', buf.subarray(i, i + (1 << 20)));
    req.emit('end');
  });
}

describe('page snapshot endpoint', () => {
  it('runs on the dev server only', () => {
    expect(pageSnapshot(dir).apply).toBe('serve');
  });

  it('accepts exactly url, mode, reason and html of the right types', () => {
    expect(parseSnapshot(GOOD)).toEqual(GOOD);
    expect(parseSnapshot({ ...GOOD, mode: 'fetch', extra: 1 })).toEqual({ ...GOOD, mode: 'fetch' });
    for (const bad of [null, [], 'x', { ...GOOD, mode: 'eval' }, { ...GOOD, html: 5 }, { ...GOOD, reason: undefined }, { ...GOOD, url: 'file:///etc/passwd' },
      { ...GOOD, url: 'not a url' }, { ...GOOD, url: `https://shop.example/${'a'.repeat(2100)}` }, { ...GOOD, reason: 'r'.repeat(2001) }]) {
      expect(parseSnapshot(bad), JSON.stringify(bad)?.slice(0, 80)).toBeUndefined();
    }
  });

  it('writes <host>-<time>-<mode>.html and a .json with url, mode and reason', async () => {
    expect(await post(JSON.stringify(GOOD))).toBe(204);
    const files = fs.readdirSync(dir).sort();
    expect(files).toHaveLength(2);
    expect(files[0]).toMatch(/^shop\.example-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-render\.html$/);
    expect(fs.readFileSync(path.join(dir, files[0]!), 'utf8')).toBe(GOOD.html);
    expect(JSON.parse(fs.readFileSync(path.join(dir, files[1]!), 'utf8'))).toMatchObject({ url: GOOD.url, mode: 'render', reason: GOOD.reason });
  });

  it('keeps every file inside its folder', () => {
    const base = writeSnapshot(dir, { ...GOOD, url: 'https://xn--80ak6aa92e.example/../../p' }, new Date(0));
    expect(path.dirname(base)).toBe(dir);
    expect(path.basename(base)).toBe('xn--80ak6aa92e.example-1970-01-01T00-00-00-000Z-render');
  });

  it('refuses other methods, other content types, bad JSON, bad shapes and bodies over 3 MB', async () => {
    expect(await post(JSON.stringify(GOOD), { method: 'GET' })).toBe(405);
    expect(await post(JSON.stringify(GOOD), { type: 'text/plain' })).toBe(415);
    expect(await post('{not json')).toBe(400);
    expect(await post(JSON.stringify({ ...GOOD, mode: 'other' }))).toBe(400);
    expect(await post(JSON.stringify({ ...GOOD, html: 'x'.repeat(MAX_SNAPSHOT_BYTES) }))).toBe(413);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('writes the same page for the same url and mode once, and a changed one again', async () => {
    const handler = handleSnapshot(dir);
    let t = 0;
    const at = (body: object) => { vi.setSystemTime(++t * 1000); return post(JSON.stringify(body), { handler }); };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (let i = 0; i < 5; i++) expect(await at(GOOD)).toBe(204);
      expect(fs.readdirSync(dir)).toHaveLength(2);
      expect(await at({ ...GOOD, mode: 'fetch' })).toBe(204);
      expect(await at({ ...GOOD, html: '<html><body>₹2</body></html>' })).toBe(204);
      expect(fs.readdirSync(dir)).toHaveLength(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it(`keeps only each host's newest ${MAX_SNAPSHOTS_PER_HOST}, and leaves other hosts' alone`, () => {
    writeSnapshot(dir, { ...GOOD, url: 'https://other.example/p' }, new Date(0));
    for (let i = 0; i < MAX_SNAPSHOTS_PER_HOST + 5; i++) writeSnapshot(dir, { ...GOOD, html: `<p>${i}</p>` }, new Date(1000 * (i + 1)));
    const files = fs.readdirSync(dir);
    const mine = files.filter((f) => f.startsWith('shop.example-')).sort();
    expect(mine).toHaveLength(2 * MAX_SNAPSHOTS_PER_HOST);
    expect(fs.readFileSync(path.join(dir, mine.find((f) => f.endsWith('.html'))!), 'utf8')).toBe('<p>5</p>'); // the oldest 5 went
    expect(files.filter((f) => f.startsWith('other.example-'))).toHaveLength(2);
  });
});
