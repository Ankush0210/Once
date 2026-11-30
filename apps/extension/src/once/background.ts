// One scheduled run of a Once app install with nobody watching (an alarm, in the offscreen document or an open panel).
// No model or Gemini Nano only: the cloud is never available here, so nothing is counted, spent or sent. A run that
// needed the cloud (and the person turned cloud help on) pauses its install and asks: a notification and a "Needs
// your OK" entry, which shows exactly what would be sent before anything is. Act automations never run here.
import { catalogItem } from '@hybrid/catalog';
import type { RunDeps } from '@hybrid/configure-price';
import { runRecorded, withRunState } from '@hybrid/platform/run-core';
import { needsSetup } from '@hybrid/runs';
import { appendLedger, loadInstalls, loadLedger, saveInstalls, saveLedger, type Install } from '@hybrid/storage';
import { unattendedCloud, watchedDevice } from './gates';
import { addPending, loadPending, removePending } from './pending';

export const NANO_REASON = 'Gemini Nano is not available to background runs here; it runs when the Once panel is open';

export interface UnattendedEnv {
  ctx: 'panel' | 'offscreen';
  deps: RunDeps & { log?(entry: unknown): void };
  kv: { refresh(): Promise<void>; flushed(): Promise<void> };
  lock(id: string): Promise<boolean>;
  unlock(id: string): Promise<void>;
  now?: () => number;
}

/** Whether an install may run with nobody watching: scheduled, set up, and never one that acts on a site. */
export function runsUnattended(inst: Install): boolean {
  const item = catalogItem(inst.catalogId);
  if (!item?.scheduled || needsSetup(inst)) return false;
  const recipe = inst.recipe ?? item.recipe;
  return item.kind !== 'act' && recipe.kind !== 'act' && !recipe.steps.some((s) => s.kind.startsWith('act.'));
}

export async function runUnattended(id: string, env: UnattendedEnv): Promise<'ran' | 'skipped'> {
  if (!await env.lock(id)) return 'skipped';
  try {
    await env.kv.refresh();
    const inst = loadInstalls().find((i) => i.id === id);
    if (!inst || inst.paused || !runsUnattended(inst)) return 'skipped';
    // Waiting for a cloud OK but running again: the person resumed it, so it no longer waits.
    if (loadPending().some((p) => p.id === id && p.kind === 'cloud')) removePending(id);

    const cloud = unattendedCloud();
    const device = watchedDevice(env.deps.device);
    // No confirmCloud: nobody is there to answer.
    const { confirmCloud: _nobody, ...base } = env.deps;
    const r = await runRecorded({ ...base, cloud, device }, inst);
    const { entry } = r.outcome;
    const at = (env.now ?? Date.now)();
    // The offscreen document hears no storage events: read again, so a setup saved in the panel meanwhile (a new
    // config revision) is seen and this run's state, for the old setup, is not saved over it.
    await env.kv.refresh();
    const needsNano = !entry.ok && device.askedUnavailable && env.ctx === 'offscreen';
    // Nano first: where the background has none, the panel's Nano may do it with nothing leaving the device.
    const needsCloud = !entry.ok && !needsNano && cloud.wanted && inst.allowCloud;
    // Paused before the pending entry is written, so the panel never sees one waiting on an install still running.
    saveInstalls(withRunState(loadInstalls(), inst, r.outcome).map((i) => (needsCloud && i.id === id ? { ...i, paused: true } : i)));
    saveLedger(appendLedger(loadLedger(), entry));
    env.deps.log?.({ type: 'ledger', ...entry, ...r.extra, unattended: true });

    if (entry.ok) {
      removePending(id);
    } else if (needsNano) {
      addPending({ id, kind: 'nano', at, reason: NANO_REASON });
    } else if (needsCloud) {
      addPending({ id, kind: 'cloud', at, reason: entry.reason, pausedByOnce: true });
      env.deps.notify({ title: 'Once needs your OK', body: `${inst.title}: needs cloud help to go on. Open Once to see exactly what would be sent.` });
    } else if (inst.state.last?.ok !== false) {
      // Said once when it starts failing, as the web page's toast does; the card has each result.
      env.deps.notify({ title: 'Once: a check stopped working', body: `${inst.title}: ${entry.result}` });
    }
    return 'ran';
  } finally {
    await env.kv.flushed();
    await env.unlock(id);
  }
}
