// "Add these automations to Once?": the extension's own question for an IMPORT_INSTALLS from the Once web page. Nothing
// is saved until the person says yes here; installs that fail the checks are listed with why and never added.
import { Button, ConfirmDialog, Dialog } from '@once/ui';
import { useEffect, useMemo, useState } from 'react';
import { watchInfo } from '@hybrid/watch-info';
import type { HyImport } from '../shared/keys';
import { session } from '../shared/storage';
import { acceptImports, checkImport, type Checked } from './import';
import { IMPORT_TTL_MS } from './import-schema';

const plural = (n: number) => `${n} automation${n === 1 ? '' : 's'}`;
const hostOf = (origin: string) => { try { return new URL(origin).host; } catch { return origin; } };

/** `flushed`: settles once saved installs reached storage, so the web page sees them when it asks. */
export function ImportConfirm({ flushed, now = Date.now }: { flushed: () => Promise<void>; now?: () => number }) {
  const [imp, setImp] = useState<HyImport | undefined>();
  useEffect(() => {
    let live = true;
    void session.get('hyImport').then((v) => { if (live) setImp(v); }, () => {});
    const onChanged = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && 'hyImport' in c) setImp(c.hyImport!.newValue as HyImport | undefined);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => { live = false; chrome.storage.onChanged.removeListener(onChanged); };
  }, []);
  const [expired, setExpired] = useState<string>();
  const checked = useMemo<Checked[]>(() => (imp ? imp.installs.map((raw) => checkImport(raw)) : []), [imp]);
  const open = !!imp && imp.state === 'waiting';
  // At the TTL the web page stops waiting and keeps its own copies running: the question closes then, too.
  useEffect(() => {
    if (!imp || !open) return;
    const t = setTimeout(() => setExpired(imp.id), Math.max(0, imp.at + IMPORT_TTL_MS - now()));
    return () => clearTimeout(t);
  }, [imp, open, now]);

  if (imp && expired === imp.id) {
    const close = () => { setExpired(undefined); setImp(undefined); };
    return (
      <Dialog open title="This request expired" onClose={close} footer={<Button variant="primary" onClick={close}>Close</Button>}>
        <p>Nothing was added. The Once page keeps running them. To move them, choose Move to the Once extension on the page again.</p>
      </Dialog>
    );
  }
  if (!imp || !open || now() - imp.at > IMPORT_TTL_MS) return null;

  const good = checked.flatMap((c) => (c.ok ? [c.inst] : []));
  const bad = checked.flatMap((c) => (c.ok ? [] : [c]));
  const answer = async (yes: boolean) => {
    // Saved only while the page still waits for this very request; a late yes would make every alert come twice.
    const cur = await session.get('hyImport').catch(() => undefined);
    if (!cur || cur.id !== imp.id || cur.state !== 'waiting' || now() - cur.at > IMPORT_TTL_MS) {
      setExpired(imp.id);
      return;
    }
    const done = yes && good.length > 0;
    if (done) { acceptImports(good); await flushed(); }
    const next: HyImport = { ...imp, state: done ? 'done' : 'cancelled' };
    setImp(next);
    await session.set('hyImport', next);
  };

  return (
    <ConfirmDialog
      open tone="primary" title={good.length ? `Add ${plural(good.length)} to Once?` : 'Nothing to add'}
      confirmLabel={good.length ? `Add ${good.length} to Once` : 'Close'} cancelLabel="Cancel"
      onConfirm={() => void answer(true)} onCancel={() => void answer(false)}
    >
      <p>The Once page on {hostOf(imp.origin)} asked to move these here. Here they run on their schedule even with that page closed: with no model or with Gemini Nano. Anything that needs the cloud waits for your OK.</p>
      {good.length > 0 && (
        <ul>
          {good.map((inst) => {
            const w = watchInfo(inst);
            return (
              <li key={inst.id}>
                <strong>{w.name}</strong>{w.host && <> on {w.host}</>}
                {inst.fields.every !== undefined && <>, every {String(inst.fields.every)} min</>}
                {w.target && <>, alert below {w.target}</>}. Cloud help {inst.allowCloud ? 'on' : 'off'}.
              </li>
            );
          })}
        </ul>
      )}
      {bad.length > 0 && (
        <>
          <p>Not added:</p>
          <ul>{bad.map((b, i) => <li key={i}>{b.title}: {b.why}.</li>)}</ul>
        </>
      )}
    </ConfirmDialog>
  );
}
