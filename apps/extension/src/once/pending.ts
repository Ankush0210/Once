// "Needs your OK": scheduled runs that stopped because they need the person (cloud help, or Gemini Nano that the
// background runner does not have). One entry per install, kept with the Once app's data (once.pending.v1).
import { hybridKV } from '@hybrid/platform/kv';
import { parseRows } from './merge';

export interface Pending {
  /** The install's id. */
  id: string;
  kind: 'cloud' | 'nano';
  at: number;
  reason: string;
  /** Once paused the install while it waits; the person's OK resumes it. */
  pausedByOnce?: boolean;
}

export const PENDING_KEY = 'once.pending.v1';

const isPending = (r: Record<string, unknown>): r is Pending & Record<string, unknown> =>
  (r.kind === 'cloud' || r.kind === 'nano') && typeof r.at === 'number' && typeof r.reason === 'string';

export const loadPending = (): Pending[] => parseRows(hybridKV().get(PENDING_KEY)).filter(isPending);
const save = (all: Pending[]) => hybridKV().set(PENDING_KEY, JSON.stringify(all));

export const addPending = (p: Pending) => save([...loadPending().filter((x) => x.id !== p.id), p]);
export const removePending = (id: string) => {
  const all = loadPending();
  if (all.some((p) => p.id === id)) save(all.filter((p) => p.id !== id));
};
