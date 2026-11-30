// "Needs your OK", above My automations in the side panel: scheduled runs that stopped for the person. A cloud one
// runs again from "Review what will be sent", and every cloud send in that run is shown exactly first; a no sends
// nothing. Resuming it from its card, or a run of it that worked, also ends the wait. A Nano one (the background
// runner had no Gemini Nano) runs again here, in the panel, on open. Their cards say so too (usePendingFlags).
import { Button } from '@once/ui';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AppDeps } from '@hybrid/app-deps';
import type { RunDeps } from '@hybrid/configure-price';
import { hybridKV } from '@hybrid/platform/kv';
import { runRecorded, withRunState } from '@hybrid/platform/run-core';
import type { CardFlag, MineSlotProps } from '@hybrid/platform/types';
import { appendLedger, loadInstalls, loadLedger, saveInstalls, saveLedger, type LedgerEntry } from '@hybrid/storage';
import { runUnattended, type UnattendedEnv } from './background';
import { consentedCloud, type Ask } from './gates';
import { loadPending, PENDING_KEY, removePending, type Pending } from './pending';

export interface PanelCtx {
  deps: AppDeps;
  notify: RunDeps['notify'];
  /** The panel's consent dialog (ConsentLayer). */
  ask: Ask;
  /** For runs nobody watches, in this panel. */
  env: UnattendedEnv;
}

let pendingCache: { json: string | null; list: Pending[] } = { json: null, list: [] };
const pendingNow = () => {
  const json = hybridKV().get(PENDING_KEY);
  if (json !== pendingCache.json) pendingCache = { json, list: loadPending() };
  return pendingCache.list;
};
const subscribe = (f: () => void) => hybridKV().subscribe((k) => { if (k === PENDING_KEY) f(); });

const NEEDS_OK: CardFlag = { text: 'Needs your OK', tone: 'warn', needsYou: true };
const WAITS_NANO: CardFlag = { text: 'Waits for Gemini Nano', tone: 'neutral' };

/** For each waiting install, the note on its card (App counts the ones that need the person on the tab). */
export function usePendingFlags(): Record<string, CardFlag> {
  const pending = useSyncExternalStore(subscribe, pendingNow);
  return useMemo(() => Object.fromEntries(pending.map((p) => [p.id, p.kind === 'cloud' ? NEEDS_OK : WAITS_NANO])), [pending]);
}

/** The ledger shows what was sent: a send the person declined at the last step is taken back out. */
export function onlySent(e: LedgerEntry, sent: string[], declined: number): LedgerEntry {
  if (!declined) return e;
  const { sent: _all, ...rest } = e;
  const L2 = sent.length;
  return { ...rest, calls: { ...e.calls, L2 }, level: L2 ? 'L2' : e.calls.L1 ? 'L1' : 'L0', ...(L2 > 0 && { sent: sent.join('\n---\n') }) };
}

export function NeedsYou({ installs, patch, toast, panel }: MineSlotProps & { panel: PanelCtx }) {
  const pending = useSyncExternalStore(subscribe, pendingNow);
  const [busy, setBusy] = useState<string>();
  const [nanoRunning, setNanoRunning] = useState(false);
  const wasPaused = useRef(new Map<string, boolean>());

  // Runs that waited for Gemini Nano: the panel has it, so they run now, one at a time.
  useEffect(() => {
    let live = true;
    const waiting = loadPending().filter((x) => x.kind === 'nano');
    if (!waiting.length) return;
    setNanoRunning(true);
    void (async () => {
      try { for (const p of waiting) await runUnattended(p.id, panel.env); } finally { if (live) setNanoRunning(false); }
    })();
    return () => { live = false; };
  }, [panel]);

  // A cloud wait ends when the person resumes the install from its card, or a run of it worked (Run now, with
  // consent): background runs go on, and a Once pause is lifted. Only a change to resumed counts, so an install
  // paused a moment after its entry was written is never taken for one the person resumed.
  useEffect(() => {
    for (const p of pending) {
      const inst = installs.find((i) => i.id === p.id);
      if (p.kind !== 'cloud' || !inst) continue;
      const resumed = !inst.paused && wasPaused.current.get(p.id) === true;
      const last = inst.state.last;
      const worked = !!last?.ok && last.at > p.at;
      if (!resumed && !worked) continue;
      removePending(p.id);
      if (worked && p.pausedByOnce && inst.paused) patch(p.id, { paused: false });
    }
    wasPaused.current = new Map(installs.map((i) => [i.id, i.paused]));
  }, [installs, pending, patch]);

  const live = pending.filter((p) => installs.some((i) => i.id === p.id));
  if (!live.length) return null;
  const anyCloud = live.some((p) => p.kind === 'cloud');

  const review = async (p: Pending) => {
    const inst = installs.find((i) => i.id === p.id);
    if (!inst || busy) return;
    setBusy(p.id);
    try {
      if (!await panel.env.lock(p.id)) { toast('info', `${inst.title} is running right now. Try again in a moment.`); return; }
      try {
        const gate = consentedCloud(panel.deps.cloud, panel.ask);
        const r = await runRecorded({ ...panel.deps, notify: panel.notify, cloud: gate.cloud, confirmCloud: gate.confirm }, inst);
        const entry = onlySent(r.outcome.entry, gate.sent, gate.declined);
        saveInstalls(withRunState(loadInstalls(), inst, r.outcome));
        saveLedger(appendLedger(loadLedger(), entry));
        panel.deps.log?.({ type: 'ledger', ...entry, ...r.extra });
        if (entry.ok) {
          removePending(p.id);
          if (p.pausedByOnce) patch(p.id, { paused: false });
          toast('success', `${inst.title}: ${entry.result}`);
        } else {
          toast('warn', gate.declined ? `${inst.title}: nothing was sent. It stays paused until you choose.` : `${inst.title}: ${entry.result}`);
        }
      } finally {
        await panel.env.kv.flushed();
        await panel.env.unlock(p.id);
      }
    } finally {
      setBusy(undefined);
    }
  };

  const cloudOff = (p: Pending) => {
    patch(p.id, { allowCloud: false, ...(p.pausedByOnce && { paused: false }) });
    removePending(p.id);
  };

  return (
    <section className={anyCloud ? 'o-strip o-strip--warn' : 'o-strip'} aria-labelledby="o-needs-h">
      <h3 id="o-needs-h" className="o-strip__k">{anyCloud ? 'Needs your OK' : 'Waiting for Gemini Nano'}</h3>
      <ul className="o-needs">
        {live.map((p) => {
          const inst = installs.find((i) => i.id === p.id)!;
          const sr = <span className="once-sr-only"> for {inst.title}</span>;
          return p.kind === 'cloud' ? (
            <li key={p.id} className="o-strip__row">
              <span className="o-strip__text">
                <strong>{inst.title}</strong> is paused: it needs Gemini in the cloud, which Once never uses without you.
                <span className="o-needs__why">Why: {p.reason}</span>
              </span>
              <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void review(p)}>
                {busy === p.id ? 'Running…' : 'Review what will be sent'}{sr}
              </Button>
              <Button size="sm" disabled={!!busy} onClick={() => cloudOff(p)}>Turn off cloud help{sr}</Button>
            </li>
          ) : (
            <li key={p.id} className="o-strip__row">
              <span className="o-strip__text">
                <strong>{inst.title}</strong>: the background runner has no Gemini Nano, so it runs while this panel is open.
                {nanoRunning && <span className="o-needs__why">Running…</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
