// Paste → run on Nano, for transforms. Side effects (calendar file, copy) happen only on the person's click.
import { Button } from '@once/ui';
import { useId, useState, type ReactNode } from 'react';
import type { Json } from '@once/spec';
import { buildIcs, downloadText } from '../ics';
import { itemFor } from '../items';
import { SAMPLE_BILLS } from '../samples';
import type { Install, LedgerEntry } from '../storage';
import { LevelTag } from './bits';
import { OIcon } from './icons';

const SAMPLE_REPLY = "I asked for the invoice three times already. Send it today or I'm cancelling the order.";

export interface ManualRunProps {
  inst: Install;
  run: (text: string) => Promise<{ entry: LedgerEntry; output?: Json }>;
  disabled?: string | undefined;
  /** The card's other controls (Settings, Remove), shown in the same row as Run on Nano. */
  actions?: ReactNode;
}

export function ManualRun({ inst, run, disabled, actions }: ManualRunProps) {
  const id = useId();
  const own = itemFor(inst.catalogId);
  const [text, setText] = useState(own?.input?.sample ?? (inst.catalogId === 'bill-reminder' ? SAMPLE_BILLS[0]! : inst.catalogId === 'polite-reply' ? SAMPLE_REPLY : ''));
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ entry: LedgerEntry; output?: Json } | null>(null);
  const [action, setAction] = useState<string>();
  const label = own?.input?.label ?? (inst.catalogId === 'bill-reminder' ? 'Bill text' : inst.catalogId === 'polite-reply' ? 'Your message' : 'Text to run on');

  async function go() {
    setBusy(true);
    setAction(undefined);
    try { setRes(await run(text)); } finally { setBusy(false); }
  }

  const out = res?.output as Record<string, unknown> | undefined;

  function downloadIcs() {
    if (!out) return;
    const r = buildIcs({
      title: `Pay ${String(out.biller)}: ${String(out.amount)} ${String(out.currency ?? '')}`.trim(),
      date: String(out.dueDate), notes: 'Added by Once', uid: `${res!.entry.id}@once.demo`, now: Date.now(),
    });
    if (!r.ok) { setAction(r.error); return; }
    downloadText(`pay-${String(out.biller).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.ics`, r.text);
    setAction('Calendar file saved to your downloads.');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(String(out?.text ?? ''));
      setAction('Copied.');
    } catch {
      setAction('Could not copy. Select the text and copy it yourself.');
    }
  }

  return (
    <div className="o-manual">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} rows={6} className="o-input o-mono" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="o-actions o-actions--solo" role="group" aria-label={`${inst.title} actions`}>
        <Button className="o-act-run" onClick={() => void go()} disabled={busy || !text.trim() || !!disabled}>{busy ? <span className="o-spin" aria-hidden="true" /> : <OIcon name="laptop" />}{busy ? 'Running on Nano…' : 'Run on Nano'}</Button>
        {actions}
      </div>
      {disabled && <p className="once-muted o-small">{disabled}</p>}
      <div aria-live="polite">
        {res && (
          <div className={res.entry.ok ? 'o-result' : 'o-result o-result--fail'}>
            <div className="once-row o-result__head"><LevelTag level={res.entry.level} /><strong>{res.entry.ok ? 'Done' : 'Not done'}</strong><span className="once-muted">{res.entry.result}</span></div>
            {!res.entry.ok && <p className="once-muted o-small">{res.entry.reason}</p>}
            {res.entry.ok && inst.catalogId === 'bill-reminder' && out && (
              <>
                <dl className="once-prov">
                  <dt>From</dt><dd>{String(out.biller)}</dd>
                  <dt>Amount</dt><dd>{String(out.amount)} {String(out.currency ?? '')}</dd>
                  <dt>Due</dt><dd>{String(out.dueDate)}</dd>
                </dl>
                <Button onClick={downloadIcs}><OIcon name="download" />Download calendar file (.ics)</Button>
              </>
            )}
            {res.entry.ok && inst.catalogId === 'polite-reply' && out && (
              <>
                <blockquote className="o-quote">{String(out.text)}</blockquote>
                <Button onClick={() => void copy()}><OIcon name="copy" />Copy</Button>
              </>
            )}
            {res.entry.ok && own?.Result && res.output !== undefined && <own.Result inst={inst} entry={res.entry} output={res.output} say={setAction} />}
            {res.entry.ok && inst.catalogId === 'custom' &&<pre className="once-preview">{JSON.stringify(res.output, null, 2)}</pre>}
            {action && <p className="o-small">{action}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
