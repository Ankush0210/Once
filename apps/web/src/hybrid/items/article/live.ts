// The run in progress per install: what it is doing, since when, and its Cancel. runText (index.ts) starts one and
// the card (view.tsx) shows it, because the shared text box has no progress line of its own. Memory only.
import { useSyncExternalStore } from 'react';

export interface Live { text: string; startedAt: number; stopping: boolean }

const runs = new Map<string, Live & { ac: AbortController }>();
const subs = new Set<() => void>();
const changed = () => { for (const f of subs) f(); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** Starts the live line for install `id`; the run reports with `progress`, checks `signal`, and calls `end`. */
export function track(id: string) {
  const ac = new AbortController();
  runs.set(id, { text: 'Reading the page…', startedAt: Date.now(), stopping: false, ac });
  changed();
  return {
    signal: ac.signal,
    progress(text: string) {
      const cur = runs.get(id);
      if (cur?.ac === ac) { runs.set(id, { ...cur, text }); changed(); }
    },
    end() { if (runs.get(id)?.ac === ac) { runs.delete(id); changed(); } },
  };
}

export function cancel(id: string): void {
  const run = runs.get(id);
  if (!run || run.stopping) return;
  run.ac.abort();
  runs.set(id, { ...run, stopping: true });
  changed();
}

export const useLive = (id: string): Live | undefined => useSyncExternalStore(subscribe, () => runs.get(id));
