// Above My automations on the web page, when the Once extension is installed: moves the running automations into it,
// where they also run with this tab closed. The extension asks the person first; what it took is then paused here.
import { Button } from '@once/ui';
import { useEffect, useRef, useState } from 'react';
import { detectExtension, pageRuntime, type ExternalRuntime } from '../../extension';
import { haveInstalls, importInstalls, toImport } from './move-bridge';
import type { MineSlotProps } from './types';

export interface MoveOpts {
  extensionId: string | undefined;
  rt?: ExternalRuntime | undefined;
  pollMs?: number;
  /** How long to wait for the extension's "Add to Once" question (its 120 s, plus a little for a yes given at the end). */
  maxMs?: number;
  /** How often to ask again what the extension holds, so a copy resumed here (or a late yes) never alerts twice. */
  recheckMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const plural = (n: number) => `${n} automation${n === 1 ? '' : 's'}`;

export function MoveToExtension({
  installs, patch, toast, extensionId, rt = pageRuntime(), pollMs = 1500, maxMs = 135_000, recheckMs = 60_000,
}: MineSlotProps & MoveOpts) {
  const [present, setPresent] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Ids the extension holds: they run there, so they stay paused here. */
  const [moved, setMoved] = useState<string[]>([]);
  const latest = useRef(installs);
  latest.current = installs;
  const running = installs.filter((i) => !i.paused);
  const movedHere = installs.filter((i) => moved.includes(i.id));

  // On load, every minute and when the tab comes back: anything the extension has (a move whose tab closed, a yes
  // given late, a copy resumed here) is paused here, so each alert comes once.
  useEffect(() => {
    if (!extensionId) return;
    let live = true;
    const sync = async () => {
      const all = latest.current.map((i) => i.id);
      if (!all.length) return;
      const { have } = await haveInstalls(extensionId, all, rt);
      if (!live) return;
      setMoved((m) => (m.join() === have.join() ? m : have));
      const stop = latest.current.filter((i) => !i.paused && have.includes(i.id));
      if (!stop.length) return;
      for (const i of stop) patch(i.id, { paused: true });
      toast('info', `${plural(stop.length)} ${stop.length === 1 ? 'runs' : 'run'} in the Once extension, so ${stop.length === 1 ? 'it is' : 'they are'} paused here.`);
    };
    void (async () => {
      if (!(await detectExtension(extensionId, rt)).available || !live) return;
      setPresent(true);
      await sync();
    })();
    const t = setInterval(() => void sync(), recheckMs);
    const onVis = () => { if (document.visibilityState === 'visible') void sync(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [extensionId, rt, patch, toast, recheckMs]);

  if (!extensionId || !present || (!running.length && !busy && !movedHere.length)) return null;

  const move = async () => {
    const list = latest.current.filter((i) => !i.paused);
    setBusy(true);
    // Sent from the click itself: the extension opens its side panel, which Chrome allows only on a user gesture.
    const r = await importInstalls(extensionId, list.map(toImport), rt);
    if (!r.ok) {
      setBusy(false);
      toast('warn', `Not moved: ${r.error.replace(/\.$/, '')}. Your automations keep running here.`);
      return;
    }
    const ids = list.map((i) => i.id);
    const until = Date.now() + maxMs;
    let have: string[] = [];
    for (;;) {
      await sleep(pollMs);
      const h = await haveInstalls(extensionId, ids, rt);
      have = h.have;
      if (!h.waiting || Date.now() >= until) break;
    }
    for (const id of have) patch(id, { paused: true });
    setMoved((m) => [...new Set([...m, ...have])]);
    setBusy(false);
    if (have.length) toast('success', `Moved ${plural(have.length)} to the Once extension. They are paused here, so each alert comes once.`);
    else toast('info', 'Not moved. Your automations keep running here.');
  };

  return (
    <div className="o-strip">
      {movedHere.length > 0 && (
        <p className="o-strip__row">
          <span className="o-strip__k">Extension</span>
          <span className="o-strip__text">
            {movedHere.length === 1 ? '1 automation runs' : `${movedHere.length} automations run`} in the Once extension, also with this tab closed.
            Keep {movedHere.length === 1 ? 'it' : 'them'} paused here so each alert comes once (Once pauses one resumed here again).
          </span>
        </p>
      )}
      {(running.length > 0 || busy) && (
        <>
          <p className="o-strip__row">
            <span className="o-strip__k">Extension</span>
            <span className="o-strip__text">The Once extension can run {running.length === 1 ? 'this automation' : `these ${running.length} automations`} with this tab closed. It asks you first.</span>
          </p>
          <p className="o-strip__row">
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void move()}>
              {busy ? 'Waiting for your OK in the extension…' : 'Move to the Once extension'}
            </Button>
          </p>
        </>
      )}
    </div>
  );
}
