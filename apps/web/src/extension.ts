// Web store → extension bridge over `externally_connectable` (LLD §15) [VERIFY]. The extension's service
// worker answers `{ t: 'PING' }` with `{ ok: true, version }` and `{ t: 'OPEN_INSTALL', recipeId }` by opening
// its side panel at #/install/:id. The page sends OPEN_INSTALL from a click, because sidePanel.open needs a
// user gesture [VERIFY that the gesture carries over to onMessageExternal].
import { err, ok, type Result } from '@once/spec';

export interface ExternalRuntime {
  sendMessage(extensionId: string, message: unknown, callback: (response: unknown) => void): void;
  lastError?: { message?: string };
}

export type ExtensionStatus = { available: true; version?: string } | { available: false; reason: string };

export const pageRuntime = (): ExternalRuntime | undefined =>
  (globalThis as { chrome?: { runtime?: Partial<ExternalRuntime> } }).chrome?.runtime?.sendMessage
    ? ((globalThis as unknown as { chrome: { runtime: ExternalRuntime } }).chrome.runtime)
    : undefined;

type Reply = { ok: true; version?: string } | { ok: false; error: string };

function send(rt: ExternalRuntime, id: string, msg: unknown, timeoutMs: number): Promise<Result<Reply, string>> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(err('The Once extension did not answer.')), timeoutMs);
    try {
      rt.sendMessage(id, msg, (res) => {
        clearTimeout(timer);
        if (rt.lastError) return resolve(err(rt.lastError.message ?? 'The Once extension is not installed.'));
        const r = res as Partial<Reply> | undefined;
        if (r?.ok === true) return resolve(ok({ ok: true, ...(typeof r.version === 'string' ? { version: r.version } : {}) }));
        if (r?.ok === false) return resolve(ok({ ok: false, error: typeof r.error === 'string' ? r.error : 'Refused' }));
        resolve(err('The Once extension gave an unexpected answer.'));
      });
    } catch (e) {
      clearTimeout(timer);
      resolve(err(e instanceof Error ? e.message : 'The Once extension is not installed.'));
    }
  });
}

export async function detectExtension(id: string | undefined, rt = pageRuntime(), timeoutMs = 800): Promise<ExtensionStatus> {
  if (!id) return { available: false, reason: 'No extension id is configured for this site.' };
  if (!rt) return { available: false, reason: 'This browser has no Once extension.' };
  const r = await send(rt, id, { t: 'PING' }, timeoutMs);
  if (!r.ok) return { available: false, reason: r.error };
  return r.value.ok ? { available: true, ...(r.value.version ? { version: r.value.version } : {}) } : { available: false, reason: r.value.error };
}

export async function openInstallInExtension(id: string, recipeId: string, rt = pageRuntime(), timeoutMs = 3000): Promise<Result<void, string>> {
  if (!rt) return err('This browser has no Once extension.');
  const r = await send(rt, id, { t: 'OPEN_INSTALL', recipeId }, timeoutMs);
  if (!r.ok) return r;
  return r.value.ok ? ok(undefined) : err(r.value.error);
}
