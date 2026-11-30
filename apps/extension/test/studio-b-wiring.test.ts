// Studio services without a Firebase handle: AI explains why it is unavailable (local demo- config) and the store
// is reported as not connected, instead of crashing.
import { describe, expect, it } from 'vitest';
import { createStudioServices } from '../src/sidepanel/state/studio-test-wiring';

describe('createStudioServices (local, no Firebase)', () => {
  it('reports cloud and device as unavailable with a reason, and no store', async () => {
    const s = await createStudioServices();
    expect(await s.cloud.available()).toBe(false);
    const r = await s.builderClient.generate({ text: 'x', userText: 'x', estTokens: 1 }, { type: 'string' });
    expect(r).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE' } });
    if (!r.ok) expect(r.error.message).toMatch(/demo-|API key/);
    expect(s.store).toBeUndefined();
    expect(s.storeReason).toMatch(/Not connected/);
    expect(s.layoutUrl?.('v2')).toBe('http://localhost:5174/demo/control?layout=v2');
    expect(s.publishMinPassRate).toBeGreaterThan(0);
  });
});
