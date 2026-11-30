import { describe, expect, it, vi } from 'vitest';
import { decideConsent, LEDGER_PREVIEW_CHARS, ledgerPreview, memoryConsentStore, type ConsentRequest } from '../src/index';

const req: ConsentRequest = { purpose: 'run', recipeId: 'mail-to-ticket', stepId: 'ticket', preview: 'Hi team, the printer…', reason: 'device unavailable' };

describe('consent', () => {
  it('defaults to ask, per recipe and purpose', async () => {
    const store = memoryConsentStore({ 'mail-to-ticket': { heal: 'always' } });
    expect(await store.get('mail-to-ticket', 'run')).toBe('ask');
    expect(await store.get('mail-to-ticket', 'heal')).toBe('always');
    expect(await store.get('other', 'heal')).toBe('ask');
  });

  it("'always' and 'never' answer without a dialog", async () => {
    const ask = vi.fn();
    const store = memoryConsentStore({ 'mail-to-ticket': { run: 'always', configure: 'never' } });
    expect(await decideConsent(req, { store, background: true, ask })).toBe(true);
    expect(await decideConsent({ ...req, purpose: 'configure' }, { store, background: false, ask })).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it("'ask' in the background never prompts and declines (the caller queues to the inbox)", async () => {
    const ask = vi.fn();
    expect(await decideConsent(req, { store: memoryConsentStore(), background: true, ask })).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it("'ask' in the foreground shows the request and stores a remembered answer", async () => {
    const store = memoryConsentStore();
    const ask = vi.fn(async () => ({ ok: true, remember: 'always' as const }));
    expect(await decideConsent(req, { store, background: false, ask })).toBe(true);
    expect(ask).toHaveBeenCalledWith(req);
    expect(store.state).toEqual({ 'mail-to-ticket': { run: 'always' } });
    expect(await decideConsent(req, { store, background: true, ask })).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('a one-off yes is not remembered; remember never always declines', async () => {
    const store = memoryConsentStore();
    expect(await decideConsent(req, { store, background: false, ask: async () => ({ ok: true }) })).toBe(true);
    expect(await store.get(req.recipeId, 'run')).toBe('ask');
    expect(await decideConsent(req, { store, background: false, ask: async () => ({ ok: true, remember: 'never' }) })).toBe(false);
    expect(await store.get(req.recipeId, 'run')).toBe('never');
  });

  it('does not share state with the initial object', async () => {
    const initial = { r: { run: 'always' as const } };
    const store = memoryConsentStore(initial);
    await store.set('r', 'run', 'never');
    expect(initial.r.run).toBe('always');
  });
});

describe('ledgerPreview', () => {
  it('keeps short text as is', () => {
    expect(ledgerPreview('Hi team')).toBe('Hi team');
    expect(ledgerPreview('x'.repeat(LEDGER_PREVIEW_CHARS))).toBe('x'.repeat(LEDGER_PREVIEW_CHARS));
  });

  it('cuts long text to the first 500 chars and labels it as truncated', () => {
    const text = 'a'.repeat(LEDGER_PREVIEW_CHARS) + 'b'.repeat(700);
    const out = ledgerPreview(text);
    expect(out.startsWith('a'.repeat(LEDGER_PREVIEW_CHARS))).toBe(true);
    expect(out).not.toContain('b');
    expect(out).toContain(`[truncated: first ${LEDGER_PREVIEW_CHARS} of 1200 chars]`);
  });
});
