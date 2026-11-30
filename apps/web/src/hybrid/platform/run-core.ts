// One scheduled run as App records it, shared by the web page, the extension's side panel and its background runner,
// so all three log and save a run the same way.
import type { RunDeps } from '../configure-price';
import { itemFor } from '../items';
import { runWatch, type RunOutcome } from '../runs';
import type { Install } from '../storage';

export interface RecordedRun {
  outcome: RunOutcome;
  alerted: boolean;
  /** Dev log only (page address, target, price read, whether it alerted), never the page HTML. */
  extra: Record<string, unknown>;
}

export async function runRecorded(deps: RunDeps, inst: Install): Promise<RecordedRun> {
  let alerted = false;
  const outcome = await runWatch({ ...deps, notify: (n) => { alerted = true; deps.notify(n); } }, inst);
  const price = (outcome.output as { price?: number } | undefined)?.price;
  // A price check's result reads "<price as on the page>[, in stock]: below|not below <target>".
  const priceText = price === undefined ? undefined : outcome.entry.result.replace(/(?:, (?:in|out of) stock)?: (?:not )?below .*$/, '');
  const extra = {
    url: String(inst.fields.url ?? ''),
    ...(inst.fields.target !== undefined && { target: inst.fields.target }),
    ...(price !== undefined && { price, priceText }),
    alerted,
  };
  return { outcome, alerted, extra };
}

const rev = (i: Install) => i.configRev ?? 0;

/**
 * Saves the run's state on its install, keeping what the item says was added while the run was in flight. Settings
 * or setup changed it meanwhile (a new config revision): the result is for the old page, so the ledger keeps it but
 * it is not saved over the new state.
 */
export const withRunState = (all: Install[], inst: Install, outcome: RunOutcome): Install[] =>
  all.map((i) => {
    if (i.id !== inst.id || rev(i) !== rev(inst)) return i;
    const keep = itemFor(i.catalogId)?.keep;
    return { ...i, state: keep ? keep(i.state, outcome.state) : outcome.state };
  });
