// @vitest-environment happy-dom
// "Move to the Once extension": what is sent, how the page learns what the extension took, and that only that is paused.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExternalRuntime } from '../src/extension';
import { haveInstalls, importInstalls, MAX_SNAPSHOT_CHARS, toImport } from '../src/hybrid/platform/move-bridge';
import { MoveToExtension } from '../src/hybrid/platform/MoveToExtension';
import type { Install } from '../src/hybrid/storage';
import { install, PRODUCT_URL } from '../src/hybrid/testing';

const ID = 'lkpgfpjgdnmpkilgjebhdbkdmghladpg';

/** An extension that answers PING, takes imports, and reports `have` once the person said yes. */
function fakeExtension(o: { accept?: boolean; have?: string[]; refuse?: string } = {}) {
  const sent: Record<string, unknown>[] = [];
  let waiting = false;
  let taken: string[] = o.have ?? [];
  const rt: ExternalRuntime = {
    sendMessage(_id, msg, cb) {
      const m = msg as Record<string, unknown>;
      sent.push(m);
      queueMicrotask(() => {
        if (m.t === 'PING') cb({ ok: true, version: '0.1.0' });
        else if (m.t === 'IMPORT_INSTALLS') {
          if (o.refuse) { cb({ ok: false, error: o.refuse }); return; }
          waiting = true;
          cb({ ok: true });
        } else if (m.t === 'HAS_INSTALLS') {
          if (waiting) { waiting = false; if (o.accept) taken = (sent.find((s) => s.t === 'IMPORT_INSTALLS')!.installs as { id: string }[]).map((i) => i.id); cb({ ok: true, have: [], waiting: true }); return; }
          cb({ ok: true, have: taken, waiting: false });
        }
      });
    },
  };
  return { rt, sent };
}

const priceInst = (id: string, extra: Partial<Install> = {}) => ({ ...install('price-drop', { url: PRODUCT_URL, target: 30, every: 2 }), id, ...extra });

describe('move bridge', () => {
  it('toImport carries settings and saved rules only, and drops an oversized first look', () => {
    const inst = priceInst('inst-a', {
      configRev: 2,
      state: { binding: { url: PRODUCT_URL, sampleText: '$24.99', sampleNear: '', createdBy: 'L2', at: 1 }, belowNotified: true, snapshot: 'x'.repeat(MAX_SNAPSHOT_CHARS + 1) },
    });
    const out = toImport(inst);
    expect(out).toEqual({
      id: 'inst-a', catalogId: 'price-drop', title: inst.title, fields: inst.fields, allowCloud: false, paused: false, createdAt: 0, configRev: 2,
      state: { binding: inst.state.binding, belowNotified: true },
    });
    expect(toImport(priceInst('inst-b', { state: { snapshot: 'short' } })).state).toEqual({ snapshot: 'short' });
    const listing = { id: 'bill-due-date', version: '1.0.0', authorName: 'Demo Creator One', price: { amount: 0, currency: 'USD' as const } };
    expect(toImport(priceInst('inst-c', { listing })).listing).toEqual(listing);
  });

  it('reports a refusal and a missing extension as errors, and unknown answers as nothing held', async () => {
    expect(await importInstalls(ID, [], fakeExtension({ refuse: 'busy' }).rt)).toEqual({ ok: false, error: 'busy' });
    expect(await importInstalls(ID, [], undefined)).toEqual({ ok: false, error: 'This browser has no Once extension.' });
    const odd: ExternalRuntime = { sendMessage: (_i, _m, cb) => cb({ ok: true, have: ['inst-a', 'inst-zzz', 3] }) };
    expect(await haveInstalls(ID, ['inst-a'], odd)).toEqual({ have: ['inst-a'], waiting: false });
    const gone: ExternalRuntime = { sendMessage: (_i, _m, cb) => { gone.lastError = { message: 'no extension' }; cb(undefined); } };
    expect(await haveInstalls(ID, ['inst-a'], gone)).toEqual({ have: [], waiting: false });
  });
});

describe('MoveToExtension', () => {
  let root: ReturnType<typeof createRoot> | undefined;
  afterEach(() => { act(() => root?.unmount()); root = undefined; });

  async function mount(installs: Install[], rt: ExternalRuntime | undefined, extensionId = ID, recheckMs = 60_000) {
    const patch = vi.fn();
    const toast = vi.fn();
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => {
      root!.render(<MoveToExtension installs={installs} patch={patch} toast={toast} runNow={() => {}} extensionId={extensionId} rt={rt} pollMs={1} recheckMs={recheckMs} />);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    return { el, patch, toast, button: () => el.querySelector('button') };
  }

  it('is hidden without the extension, or with nothing running', async () => {
    expect((await mount([priceInst('inst-a')], undefined)).button()).toBeNull();
    expect((await mount([priceInst('inst-a')], fakeExtension().rt, '')).button()).toBeNull();
    expect((await mount([priceInst('inst-a', { paused: true })], fakeExtension().rt)).button()).toBeNull();
  });

  it('moves the running ones and pauses only what the extension took', async () => {
    const ext = fakeExtension({ accept: true });
    const m = await mount([priceInst('inst-a'), priceInst('inst-b', { paused: true })], ext.rt);
    expect(m.button()!.textContent).toBe('Move to the Once extension');
    await act(async () => { m.button()!.click(); await new Promise((r) => setTimeout(r, 20)); });
    const imp = ext.sent.find((s) => s.t === 'IMPORT_INSTALLS')!;
    expect((imp.installs as { id: string }[]).map((i) => i.id)).toEqual(['inst-a']);
    expect(m.patch.mock.calls).toEqual([['inst-a', { paused: true }]]);
    expect(m.toast).toHaveBeenLastCalledWith('success', 'Moved 1 automation to the Once extension. They are paused here, so each alert comes once.');
  });

  it('keeps everything running here when the person cancels in the extension', async () => {
    const m = await mount([priceInst('inst-a')], fakeExtension({ accept: false }).rt);
    await act(async () => { m.button()!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(m.patch).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenLastCalledWith('info', 'Not moved. Your automations keep running here.');
  });

  it('says why when the extension refuses', async () => {
    const m = await mount([priceInst('inst-a')], fakeExtension({ refuse: 'Once is already asking about other automations.' }).rt);
    await act(async () => { m.button()!.click(); await new Promise((r) => setTimeout(r, 5)); });
    expect(m.toast).toHaveBeenLastCalledWith('warn', 'Not moved: Once is already asking about other automations. Your automations keep running here.');
  });

  it('keeps saying which ones run in the extension, and pauses one resumed here (or accepted late) again', async () => {
    const ext = fakeExtension({ have: ['inst-a'] });
    const m = await mount([priceInst('inst-a', { paused: true })], ext.rt, ID, 20);
    expect(m.el.textContent).toContain('1 automation runs in the Once extension');
    expect(m.button()).toBeNull(); // nothing left to move
    act(() => root!.render(<MoveToExtension installs={[priceInst('inst-a')]} patch={m.patch} toast={m.toast} runNow={() => {}} extensionId={ID} rt={ext.rt} pollMs={1} recheckMs={20} />));
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(m.patch).toHaveBeenCalledWith('inst-a', { paused: true });
    expect(m.toast).toHaveBeenCalledWith('info', '1 automation runs in the Once extension, so it is paused here.');
  });

  it('on load, pauses what the extension already has (a move whose tab closed)', async () => {
    const m = await mount([priceInst('inst-a'), priceInst('inst-b')], fakeExtension({ have: ['inst-b'] }).rt);
    expect(m.patch.mock.calls).toEqual([['inst-b', { paused: true }]]);
    expect(m.toast).toHaveBeenCalledWith('info', '1 automation runs in the Once extension, so it is paused here.');
  });
});
