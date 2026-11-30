// "Send to Gemini in the cloud?" for the Once app in the side panel: every cloud send it asks about shows exactly the
// text that will be sent first (the web page's SendPreview, with "Show raw text"). One question at a time; one not
// answered in time (the dialog shows the time left), or still open when the panel closes, counts as a no.
import { ConfirmDialog } from '@once/ui';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { OIcon } from '@hybrid/components/icons';
import { SendPreview } from '@hybrid/components/SendPreview';
import type { Ask } from './gates';

interface Question { id: number; preview: string; reason: string; until: number; answer(ok: boolean): void }

export const CONSENT_TIMEOUT_MS = 120_000;

const mmss = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** No live region: the clock is not announced every second; it is read with the dialog. */
function TimeLeft({ until, now }: { until: number; now: () => number }) {
  const [t, setT] = useState(now);
  useEffect(() => { const i = setInterval(() => setT(now()), 1000); return () => clearInterval(i); }, [now]);
  return <p className="once-muted o-small">Closes in {mmss(until - t)} if you don't answer, and then nothing is sent.</p>;
}

export function createConsentLayer(timeoutMs = CONSENT_TIMEOUT_MS, now: () => number = Date.now) {
  let queue: Question[] = [];
  let n = 0;
  const subs = new Set<() => void>();
  const emit = () => { for (const f of subs) f(); };

  const ask: Ask = (req) => new Promise<boolean>((resolve) => {
    const id = ++n;
    const answer = (ok: boolean) => {
      clearTimeout(timer);
      if (!queue.some((q) => q.id === id)) return;
      queue = queue.filter((q) => q.id !== id);
      emit();
      resolve(ok);
    };
    const timer = setTimeout(() => answer(false), timeoutMs);
    queue = [...queue, { id, preview: req.preview, reason: req.reason, until: now() + timeoutMs, answer }];
    emit();
  });

  const declineAll = () => { for (const q of [...queue]) q.answer(false); };
  const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

  function Layer() {
    const q = useSyncExternalStore(subscribe, () => queue[0]);
    if (!q) return null;
    return (
      <ConfirmDialog
        key={q.id} open title="Send to Gemini in the cloud?" tone="primary" confirmLabel="Send" cancelLabel="Don't send"
        onConfirm={() => q.answer(true)} onCancel={() => q.answer(false)}
      >
        <p className="o-consent__why"><strong>Why:</strong> {q.reason}</p>
        <p className="o-consent__privacy"><OIcon name="shield" size={16} />This is exactly what will be sent. Nothing else leaves your computer.</p>
        <SendPreview
          text={q.preview}
          head={(lines, chars) => (lines === null ? `Exact text sent to Gemini in the cloud · ${chars} characters` : `Sent to Gemini in the cloud · ${lines} lines`)}
        />
        <TimeLeft until={q.until} now={now} />
      </ConfirmDialog>
    );
  }

  return { ask, declineAll, Layer };
}
