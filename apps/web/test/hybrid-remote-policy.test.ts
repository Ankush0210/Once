// The web Once page reads Remote Config like the extension, so a store recipe the team turns off stops here too.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REMOTE_DEFAULTS } from '@once/store-client';
import { createDemoRouter } from '../src/hybrid/engine';
import { remotePolicy } from '../src/hybrid/platform/remote-policy';
import { demoWorld } from '../src/hybrid/testing';

const fb = { app: {}, local: false } as never;

describe('remotePolicy', () => {
  it('starts on the defaults, then takes the fetched values, the kill switch included', async () => {
    const rc = remotePolicy(fb, async () => ({ values: { ...REMOTE_DEFAULTS, kill_switch_recipes: ['bad-recipe'] }, source: 'remote' }));
    expect(rc.policy().killSwitch).toEqual([]);
    await rc.ready;
    expect(rc.policy().killSwitch).toEqual(['bad-recipe']);
  });

  it('keeps the defaults when the loader throws', async () => {
    const rc = remotePolicy(fb, async () => { throw new Error('offline'); });
    await rc.ready;
    expect(rc.policy().killSwitch).toEqual([]);
  });

  it('a store recipe on the kill switch is refused before any model is asked', async () => {
    const rc = remotePolicy(fb, async () => ({ values: { ...REMOTE_DEFAULTS, kill_switch_recipes: ['bad-recipe'] }, source: 'remote' }));
    await rc.ready;
    const w = demoWorld();
    w.device.setScript([{ json: { text: 'never asked' } }]);
    const deps = { ...w.deps, get policy() { return rc.policy(); } };
    const router = createDemoRouter({ ...deps }, 'bad-recipe', true);
    const step = {
      id: 's', kind: 'ai.rewrite', instruction: 'Rewrite politely.', input: 'x', route: 'local_first',
      output: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    } as never;
    const out = await router.runStep(step, 'x', {
      runId: 'r', mode: 'foreground', recipe: { id: 'bad-recipe', permissions: [], cloud: 'never' } as never, bindings: {}, resolve: (t) => t,
    });
    expect(out).toMatchObject({ ok: false, error: { code: 'DISABLED' } });
    expect(out.calls).toEqual({ L1: 0, L2: 0 });
  });

  it('the web platform builds its deps on it, never on the bare defaults', () => {
    const web = readFileSync(resolve(import.meta.dirname, '../src/hybrid/platform/web.ts'), 'utf8');
    expect(web).toMatch(/remotePolicy\(fb\)/);
    expect(web).toMatch(/get policy\(\) \{ return policy\(\); \}/);
    expect(web).not.toMatch(/policyFrom\(\)/);
  });
});
