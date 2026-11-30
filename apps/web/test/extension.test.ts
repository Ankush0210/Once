import { describe, expect, it, vi } from 'vitest';
import { detectExtension, openInstallInExtension, type ExternalRuntime } from '../src/extension';

function runtime(reply: (msg: unknown) => unknown, error?: string): ExternalRuntime & { sent: unknown[] } {
  const sent: unknown[] = [];
  const rt: ExternalRuntime & { sent: unknown[] } = {
    sent,
    lastError: undefined,
    sendMessage(_id, msg, cb) {
      sent.push(msg);
      queueMicrotask(() => {
        rt.lastError = error ? { message: error } : undefined;
        cb(error ? undefined : reply(msg));
        rt.lastError = undefined;
      });
    },
  };
  return rt;
}

describe('detectExtension', () => {
  it('is unavailable without an extension id or chrome.runtime', async () => {
    expect(await detectExtension(undefined, runtime(() => ({ ok: true })))).toEqual({ available: false, reason: 'No extension id is configured for this site.' });
    expect(await detectExtension('abc', undefined)).toEqual({ available: false, reason: 'This browser has no Once extension.' });
  });

  it('pings the extension and reads its version', async () => {
    const rt = runtime(() => ({ ok: true, version: '0.1.0' }));
    expect(await detectExtension('abc', rt)).toEqual({ available: true, version: '0.1.0' });
    expect(rt.sent).toEqual([{ t: 'PING' }]);
  });

  it('is unavailable when the extension is missing or answers badly', async () => {
    expect((await detectExtension('abc', runtime(() => undefined, 'Could not establish connection.'))).available).toBe(false);
    expect((await detectExtension('abc', runtime(() => ({ nope: 1 })))).available).toBe(false);
  });

  it('times out when nothing answers', async () => {
    vi.useFakeTimers();
    const silent: ExternalRuntime = { sendMessage: () => undefined };
    const p = detectExtension('abc', silent, 500);
    await vi.advanceTimersByTimeAsync(600);
    expect(await p).toEqual({ available: false, reason: 'The Once extension did not answer.' });
    vi.useRealTimers();
  });
});

describe('openInstallInExtension', () => {
  it('asks the extension to open the install flow', async () => {
    const rt = runtime(() => ({ ok: true }));
    expect(await openInstallInExtension('abc', 'shop-reorder', rt)).toEqual({ ok: true, value: undefined });
    expect(rt.sent).toEqual([{ t: 'OPEN_INSTALL', recipeId: 'shop-reorder' }]);
  });

  it('reports a refusal', async () => {
    const r = await openInstallInExtension('abc', 'shop-reorder', runtime(() => ({ ok: false, error: 'Side panel blocked' })));
    expect(r).toEqual({ ok: false, error: 'Side panel blocked' });
  });
});
