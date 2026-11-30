// @vitest-environment happy-dom
// The screenshot fixture (hybrid.html?fixture=1) is dev-only: production ignores ?fixture, and main.tsx only
// imports the fixture module behind import.meta.env.DEV. In dev it seeds a believable state.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDeps } from '../src/hybrid/app-deps';
import { fixtureRequested } from '../src/hybrid/fixture-gate';
import { prepareFixture } from '../src/hybrid/fixture';
import { loadInstalls, loadLedger } from '../src/hybrid/storage';
import { demoWorld, memoryStorage } from '../src/hybrid/testing';

beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('fixture gate', () => {
  it('production ignores ?fixture', () => {
    expect(fixtureRequested(false, '?fixture=1')).toBe(false);
  });

  it('dev uses it only when asked for exactly', () => {
    expect(fixtureRequested(true, '?fixture=1')).toBe(true);
    expect(fixtureRequested(true, '')).toBe(false);
    expect(fixtureRequested(true, '?fixture=0')).toBe(false);
  });

  it('main.tsx imports the fixture only behind import.meta.env.DEV', () => {
    const main = readFileSync(resolve(import.meta.dirname, '../src/hybrid/main.tsx'), 'utf8');
    expect(main).not.toMatch(/^import .*['"]\.\/fixture['"]/m);
    const at = main.indexOf("import('./fixture')");
    expect(at).toBeGreaterThan(0);
    const guard = main.lastIndexOf('if (import.meta.env.DEV && fixtureRequested(', at);
    expect(guard).toBeGreaterThan(0);
    expect(main.slice(guard, at)).not.toMatch(/^\s*}\s*$/m); // still inside the guarded block
  });
});

describe('fixture data', () => {
  it('seeds installs that have run and a ledger with every level and one failure', async () => {
    const w = demoWorld();
    const base: AppDeps = {
      ...w.deps,
      nano: { status: async () => ({ state: 'unavailable' }), prepare: async () => {} },
      cloudStatus: async () => ({ ok: false }),
      demo: { get: async () => ({ ...w.state }), set: async () => ({ ...w.state }) },
      log: () => {},
    };
    const deps = await prepareFixture(base, 1_800_000_000_000);
    expect(deps.log).toBeUndefined();
    expect(await deps.nano.status()).toEqual({ state: 'available' });
    expect(await deps.cloudStatus()).toEqual({ ok: true });

    const installs = loadInstalls();
    expect(installs.map((i) => i.catalogId)).toEqual(['price-drop', 'results-watch', 'bill-reminder']);
    expect(installs[0]!.state.binding).toBeDefined();
    expect(installs[0]!.state.last?.level).toBe('L1');
    expect(installs[1]!.state.last?.level).toBe('L0');

    const ledger = loadLedger();
    expect(new Set(ledger.map((e) => e.level))).toEqual(new Set(['L0', 'L1', 'L2']));
    expect(ledger.some((e) => !e.ok)).toBe(true);
    expect(ledger.find((e) => e.step === 'setup')?.sent).toContain('$24.99');
    // No model runs in the fixture: every row that names a model call says it is simulated, and no other row does.
    const usedModel = (e: (typeof ledger)[number]) => e.calls.L1 + e.calls.L2 > 0;
    expect(ledger.filter(usedModel).length).toBeGreaterThan(0);
    expect(ledger.filter(usedModel).every((e) => e.simulated)).toBe(true);
    expect(ledger.some((e) => !usedModel(e) && e.simulated)).toBe(false);
    expect(deps.simulated).toBe(true);
    expect(localStorage.getItem('once.hybrid.recipe')).toContain('My bill reminder');
  });
});
