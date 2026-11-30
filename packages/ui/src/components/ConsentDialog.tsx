import { useId, useRef, useState } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { QuotaMeter } from './QuotaMeter';

/** Purposes that need cloud consent (LLD §5.1, §11.3 CONSENT_REQ). */
export type ConsentPurpose = 'run' | 'configure' | 'heal' | 'relocate';
/** Matches CONSENT_RES: `remember` stores 'always' or 'never' for this recipe and purpose. */
export interface ConsentDecision { ok: boolean; remember?: 'always' | 'never' }

export interface ConsentDialogProps {
  open: boolean;
  recipeTitle: string;
  purpose: ConsentPurpose;
  /** Exactly the text that will be sent. */
  preview: string;
  /** Why the cloud is needed (e.g. on-device AI unavailable). */
  reason: string;
  /** Today's cloud quota (LLD §14.6). */
  quota?: { used: number; limit: number };
  onDecide: (d: ConsentDecision) => void;
}

const PURPOSE_TEXT: Record<ConsentPurpose, string> = {
  run: 'finish this step',
  configure: 'set it up for this page (each page that needs the cloud asks on its own)',
  heal: 'repair it after the site changed',
  relocate: 'find a moved button or field',
};

/** Asks before any L2 call and shows exactly what will leave the computer. "Don't send" is focused first. */
export function ConsentDialog({ open, recipeTitle, purpose, preview, reason, quota, onDecide }: ConsentDialogProps) {
  const [remember, setRemember] = useState(false);
  const declineRef = useRef<HTMLButtonElement>(null);
  const checkId = useId();
  const outOfQuota = quota !== undefined && quota.used >= quota.limit;
  const decide = (ok: boolean) => onDecide(remember ? { ok, remember: ok ? 'always' : 'never' } : { ok });

  return (
    <Dialog
      open={open} title="Send to cloud AI?" onClose={() => onDecide({ ok: false })} initialFocus={declineRef}
      description={`${recipeTitle} wants to use cloud AI to ${PURPOSE_TEXT[purpose]}.`}
      footer={
        <>
          <Button ref={declineRef} onClick={() => decide(false)}>Don&apos;t send</Button>
          <Button variant="primary" disabled={outOfQuota} onClick={() => decide(true)}>Send</Button>
        </>
      }
    >
      <p><strong>Why:</strong> {reason}</p>
      <p>Exactly what will be sent:</p>
      <pre className="once-preview" tabIndex={0} aria-label="Text that will be sent">{preview}</pre>
      {quota && <QuotaMeter label="Cloud AI calls today" used={quota.used} limit={quota.limit} />}
      {outOfQuota && <p role="status">Today&apos;s cloud limit reached. Try again tomorrow.</p>}
      <div className="once-check">
        <input id={checkId} type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        <label htmlFor={checkId}>Remember my choice for this automation</label>
      </div>
    </Dialog>
  );
}
