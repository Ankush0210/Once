// The Once app's storage in the extension: deltas (merge.ts), the panel/offscreen cache (kv.ts) and the service
// worker as the one writer (HY_PUT), so two contexts changing the same install at once both keep their change.
import { afterEach, describe, expect, it } from 'vitest';
import { on } from '../src/shared/messages';
import { apply, diff, parseRows } from '../src/once/merge';
import { chromeKV } from '../src/once/kv';
import { onceHandlers } from '../src/sw/once';
import { chromeMock } from './chrome-mock';
import { changeEvents, flush } from './once-fixtures';

const INSTALLS = 'once.installs.v1';
const LEDGER = 'once.ledger.v1';
const a = { id: 'inst-a', paused: false, fields: { url: 'u', target: 30 }, state: {} };
const b = { id: 'inst-b', paused: false, fields: {}, state: {} };
const stored = (k: string) => parseRows(chromeMock().storage.local.data[k] as string);

describe('diff and apply', () => {
  it('sends new rows whole, changed rows as their changed fields, and removed ids', () => {
    const next = [{ ...a, paused: true }, { id: 'inst-c', x: 1 }];
    expect(diff([a, b], next)).toEqual({ put: [{ id: 'inst-a', patch: { paused: true } }, { id: 'inst-c', whole: { id: 'inst-c', x: 1 } }], del: ['inst-b'] });
    expect(diff([a], [a])).toEqual({ put: [], del: [] });
  });

  it('sends a row whole when a field was removed from it', () => {
    const { state: _s, ...noState } = a;
    expect(diff([a], [noState]).put).toEqual([{ id: 'inst-a', whole: noState }]);
  });

  it('applies patches over what is stored now, drops patches for rows removed meanwhile, sorts and caps', () => {
    const stored0 = [{ ...a, state: { last: 1 } }, b];
    expect(apply(stored0, { put: [{ id: 'inst-a', patch: { paused: true } }], del: [] })[0]).toEqual({ ...a, paused: true, state: { last: 1 } });
    expect(apply([b], { put: [{ id: 'inst-a', patch: { paused: true } }], del: [] })).toEqual([b]);
    const ledger = [{ id: 'run-1', at: 3 }, { id: 'run-2', at: 1 }];
    expect(apply(ledger, { put: [{ id: 'run-3', whole: { id: 'run-3', at: 2 } }], del: [] }, { sortBy: 'at', max: 2 }).map((r) => r.id)).toEqual(['run-3', 'run-1']);
  });

  it('a run\'s state holds only for the setup it ran on: a state patch for an older config revision is dropped', () => {
    const run = diff([{ ...a, configRev: 3 }], [{ ...a, configRev: 3, paused: true, state: { last: 'old page' } }]);
    expect(run.put).toEqual([{ id: 'inst-a', patch: { paused: true, state: { last: 'old page' } }, ifRev: 3 }]);
    const newSetup = { ...a, configRev: 4, state: { binding: 'new page' } };
    expect(apply([newSetup], run)[0]).toEqual({ ...newSetup, paused: true });
    expect(apply([{ ...a, configRev: 3 }], run)[0]!.state).toEqual({ last: 'old page' });
    // A setup writes its own revision, so it is never held back.
    expect(diff([a], [newSetup]).put[0]!.ifRev).toBeUndefined();
  });

  it('reads malformed or missing storage as empty and drops rows without an id', () => {
    expect(parseRows(null)).toEqual([]);
    expect(parseRows('{"not":"a list"}')).toEqual([]);
    expect(parseRows('[{"id":"x"},{"no":"id"},3]')).toEqual([{ id: 'x' }]);
    expect(parseRows('{')).toEqual([]);
  });
});

describe('chromeKV with the service worker as the writer', () => {
  const stops: (() => void)[] = [];
  afterEach(() => stops.splice(0).forEach((s) => s()));

  it('a panel edit and a background run on the same install both survive', async () => {
    changeEvents();
    stops.push(on('sw', onceHandlers));
    chromeMock().storage.local.data[INSTALLS] = JSON.stringify([a, b]);
    const panel = await chromeKV().load();
    const offscreen = await chromeKV().load();
    // Both read the same list, then change different fields of inst-a at the same time.
    panel.set(INSTALLS, JSON.stringify([{ ...a, paused: true }, b]));
    offscreen.set(INSTALLS, JSON.stringify([{ ...a, state: { last: { ok: true } } }, b]));
    await Promise.all([panel.flushed(), offscreen.flushed()]);
    expect(stored(INSTALLS)).toEqual([{ ...a, paused: true, state: { last: { ok: true } } }, b]);
    // The panel hears the merged value through storage.onChanged.
    expect(JSON.parse(panel.get(INSTALLS)!)).toEqual(stored(INSTALLS));
  });

  it('notifies subscribers of changes from this context and from others, never for an unchanged value', async () => {
    changeEvents();
    stops.push(on('sw', onceHandlers));
    const kv = await chromeKV().load();
    const seen: string[] = [];
    kv.subscribe((k) => seen.push(k));
    kv.set(INSTALLS, JSON.stringify([a]));
    kv.set(INSTALLS, JSON.stringify([a]));
    await kv.flushed();
    await flush();
    expect(seen).toEqual([INSTALLS]);
    await chrome.storage.local.set({ [INSTALLS]: JSON.stringify([a, b]) });
    expect(seen).toEqual([INSTALLS, INSTALLS]);
  });

  it('"Clear activity" removes every entry, and the ledger keeps the newest 300 in time order', async () => {
    stops.push(on('sw', onceHandlers));
    const kv = await chromeKV().load();
    const runs = Array.from({ length: 305 }, (_, i) => ({ id: `run-${i}`, at: 1000 - i }));
    kv.set(LEDGER, JSON.stringify(runs));
    await kv.flushed();
    const kept = stored(LEDGER);
    expect(kept).toHaveLength(300);
    expect(kept[0]).toEqual({ id: 'run-299', at: 701 });
    expect(kept.at(-1)).toEqual({ id: 'run-0', at: 1000 });
    kv.set(LEDGER, '[]');
    await kv.flushed();
    expect(stored(LEDGER)).toEqual([]);
  });

  it('the offscreen runner reads the newest stored value before each run', async () => {
    const kv = await chromeKV().load();
    chromeMock().storage.local.data[INSTALLS] = JSON.stringify([b]);
    expect(kv.get(INSTALLS)).toBeNull();
    await kv.refresh();
    expect(kv.get(INSTALLS)).toBe(JSON.stringify([b]));
  });

  it('keys it does not share stay in this context only', async () => {
    stops.push(on('sw', onceHandlers));
    const kv = await chromeKV().load();
    kv.set('once.other', 'x');
    await kv.flushed();
    expect(kv.get('once.other')).toBe('x');
    expect(chromeMock().storage.local.data['once.other']).toBeUndefined();
  });
});
