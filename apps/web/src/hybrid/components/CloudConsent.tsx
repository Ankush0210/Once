// The consent step for a cloud call made outside setup (a manual run): the exact text, why, and Allow. Nothing is
// sent unless the person presses Allow; Escape, the backdrop and "Don't send" all answer no.
import { Button, Dialog } from '@once/ui';
import { useRef } from 'react';
import { LevelTag } from './bits';
import { OIcon } from './icons';
import { SendPreview } from './SendPreview';

export interface CloudAsk { preview: string; reason: string; answer(ok: boolean): void }

export function CloudConsent({ ask }: { ask: CloudAsk | null }) {
  const noRef = useRef<HTMLButtonElement>(null);
  if (!ask) return null;
  return (
    <Dialog
      open title="Send this to Gemini in the cloud?" onClose={() => ask.answer(false)} initialFocus={noRef}
      footer={
        <>
          <Button ref={noRef} onClick={() => ask.answer(false)}>Don't send</Button>
          <Button variant="primary" onClick={() => ask.answer(true)}>Allow</Button>
        </>
      }
    >
      <div className="o-consent">
        <span className="o-consent__chip" aria-hidden="true"><LevelTag level="L2" /></span>
        <p className="o-consent__why"><strong>Why:</strong> {ask.reason}</p>
        <p className="o-consent__privacy"><OIcon name="shield" size={16} />This is exactly what will be sent. Nothing else leaves your computer.</p>
        <SendPreview
          text={ask.preview}
          head={(n, chars) => (n === null ? `Exact text sent to Gemini in the cloud · ${chars} characters` : `Sent to Gemini in the cloud · ${n} lines`)}
        />
      </div>
    </Dialog>
  );
}
