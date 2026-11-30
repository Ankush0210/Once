// "Move to the Once extension": the page hands its automations to the extension (IMPORT_INSTALLS), which asks the
// person in its own side panel, then saves and schedules them there. HAS_INSTALLS says which ids it now has, so the
// page pauses its own copies and each alert comes once. Only settings and saved rules move: never page copies the
// person did not keep, never secrets (installs hold none).
import { pageRuntime, type ExternalRuntime } from '../../extension';
import type { Install } from '../storage';

export interface ImportedInstall {
  id: string; catalogId: string; title: string; fields: Record<string, string | number>;
  allowCloud: boolean; paused: boolean; createdAt: number; configRev?: number; recipe?: unknown;
  /** The store listing it came from, so the extension keeps its tag and its run receipts. */
  listing?: Install['listing'];
  state: {
    binding?: unknown; snapshot?: string; belowNotified?: boolean;
    last?: { at: number; ok: boolean; level: 'L0' | 'L1' | 'L2'; result: string };
    data?: Record<string, unknown>;
  };
}

/** The extension refuses longer first-look copies; without one the next check simply takes a new first look. */
export const MAX_SNAPSHOT_CHARS = 100_000;

export function toImport(inst: Install): ImportedInstall {
  const s = inst.state;
  return {
    id: inst.id, catalogId: inst.catalogId, title: inst.title, fields: { ...inst.fields }, allowCloud: inst.allowCloud,
    paused: inst.paused, createdAt: inst.createdAt,
    ...(inst.configRev !== undefined && { configRev: inst.configRev }),
    ...(inst.recipe && { recipe: inst.recipe }),
    ...(inst.listing && { listing: inst.listing }),
    state: {
      ...(s.binding && { binding: s.binding }),
      ...(s.snapshot !== undefined && s.snapshot.length <= MAX_SNAPSHOT_CHARS && { snapshot: s.snapshot }),
      ...(s.belowNotified !== undefined && { belowNotified: s.belowNotified }),
      ...(s.last && { last: s.last }),
      ...(s.data && { data: s.data }),
    },
  };
}

function send(extensionId: string, msg: unknown, timeoutMs: number, rt: ExternalRuntime | undefined): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if (!rt) { reject(new Error('This browser has no Once extension.')); return; }
    const timer = setTimeout(() => reject(new Error('The Once extension did not answer.')), timeoutMs);
    try {
      rt.sendMessage(extensionId, msg, (res) => {
        clearTimeout(timer);
        if (rt.lastError) reject(new Error(rt.lastError.message ?? 'The Once extension did not answer.'));
        else if (!res || typeof res !== 'object') reject(new Error('The Once extension gave an unexpected answer.'));
        else resolve(res as Record<string, unknown>);
      });
    } catch (e) {
      clearTimeout(timer);
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function importInstalls(
  extensionId: string, installs: ImportedInstall[], rt = pageRuntime(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const r = await send(extensionId, { t: 'IMPORT_INSTALLS', installs }, 5000, rt);
    return r.ok === true ? { ok: true } : { ok: false, error: typeof r.error === 'string' ? r.error : 'The Once extension refused them.' };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/** Which of `ids` the extension holds, and whether the person is still being asked. Unknown means none. */
export async function haveInstalls(extensionId: string, ids: string[], rt = pageRuntime()): Promise<{ have: string[]; waiting: boolean }> {
  try {
    const r = await send(extensionId, { t: 'HAS_INSTALLS', ids }, 3000, rt);
    const have = Array.isArray(r.have) ? r.have.filter((x): x is string => typeof x === 'string' && ids.includes(x)) : [];
    return { have, waiting: r.waiting === true };
  } catch {
    return { have: [], waiting: false };
  }
}
