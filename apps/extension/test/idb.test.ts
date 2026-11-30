import { describe, expect, it } from 'vitest';
import { createScreenStore, memoryScreenBackend, SCREENS_MAX } from '../src/shared/idb';

const img = { mime: 'image/png' as const, data: 'iVBORw0KGgo=' };

describe('screenshot store (LRU)', () => {
  it('stores and reads screenshots by id', async () => {
    const s = createScreenStore(memoryScreenBackend());
    const id = await s.put(img);
    expect(await s.get(id)).toEqual({ ...img, id });
    expect(await s.put({ ...img, id: 'fixed' })).toBe('fixed');
    expect(await s.get('missing')).toBeUndefined();
  });

  it('keeps at most 200 and evicts the least recently used', async () => {
    expect(SCREENS_MAX).toBe(200);
    let t = 0;
    const backend = memoryScreenBackend();
    const s = createScreenStore(backend, { now: () => ++t });
    for (let i = 0; i < 200; i++) await s.put({ ...img, id: `s${i}` });
    await s.get('s0');                               // s0 is now the most recently used
    await s.put({ ...img, id: 'new' });
    expect(await backend.idsByUse()).toHaveLength(200);
    expect(await s.get('s0')).toBeDefined();
    expect(await s.get('s1')).toBeUndefined();
    expect(await s.get('new')).toBeDefined();
  });

  it('honours a smaller limit', async () => {
    let t = 0;
    const s = createScreenStore(memoryScreenBackend(), { max: 2, now: () => ++t });
    await s.put({ ...img, id: 'a' });
    await s.put({ ...img, id: 'b' });
    await s.put({ ...img, id: 'c' });
    expect(await s.get('a')).toBeUndefined();
    expect((await s.get('c'))?.id).toBe('c');
  });

  it('removes screenshots', async () => {
    const s = createScreenStore(memoryScreenBackend());
    const id = await s.put(img);
    await s.remove([id]);
    expect(await s.get(id)).toBeUndefined();
  });
});
