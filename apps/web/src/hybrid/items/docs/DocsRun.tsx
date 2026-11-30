// The run panel: a receipt or a bill, from a photo or pasted text. Gemini Nano reads it on this device; if Nano can't,
// the person sees the exact prompt and photo the cloud would get and chooses. The photo lives only in this
// component's memory: removing it, a new photo or leaving the page drops it.
import { Button } from '@once/ui';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { LevelTag } from '../../components/bits';
import { OIcon } from '../../components/icons';
import type { RunDeps } from '../../configure-price';
import type { RunOutcome } from '../../runs';
import { SAMPLE_BILLS } from '../../samples';
import type { Install } from '../../storage';
import { readDoc, type CloudAsk, type DocKind } from './extract';
import { MAX_UPLOAD_BYTES, preparePhoto, type Photo } from './photo';
import { asDocOutput, Review } from './Review';

/** Proposed `ItemRunProps` for an item's own run panel (in place of the shared text box). */
export interface DocsRunProps {
  inst: Install;
  /** The app's run deps with notify; no confirmCloud: this panel asks itself, with the photo in view. */
  deps: RunDeps;
  /** Adds the run's ledger entry and saves its state. */
  record(o: RunOutcome): void;
  disabled?: string | undefined;
  actions?: ReactNode;
}

type Mode = 'photo' | 'text';
const SAMPLE_RECEIPT = 'Juniper Corner Cafe\n14 Nov 2026 12:41\n2 x Soup 9.00\nTip 1.80\nTOTAL $19.80\nThank you';
const KINDS: { id: DocKind; label: string }[] = [{ id: 'receipt', label: 'Receipt → expense' }, { id: 'bill', label: 'Bill → calendar' }];
const MODES: { id: Mode; label: string }[] = [{ id: 'photo', label: 'Photo' }, { id: 'text', label: 'Text' }];

function Seg<T extends string>({ name, label, value, options, disabled, onChange }: { name: string; label: string; value: T; options: { id: T; label: string }[]; disabled: boolean; onChange(v: T): void }) {
  const id = useId();
  return (
    <div className="once-field">
      <span id={id} className="o-demo__label">{label}</span>
      <div className="o-seg" role="radiogroup" aria-labelledby={id}>
        {options.map((o) => (
          <label key={o.id} className="o-seg__opt">
            <input type="radio" name={`${name}-${id}`} value={o.id} checked={value === o.id} disabled={disabled} onChange={() => onChange(o.id)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export function DocsRun({ inst, deps, record, disabled, actions }: DocsRunProps) {
  const id = useId();
  const [kind, setKind] = useState<DocKind>('receipt');
  const [mode, setMode] = useState<Mode>('photo');
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<Extract<Photo, { ok: true }>>();
  const [photoErr, setPhotoErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState<{ ask: CloudAsk; answer(ok: boolean): void } | null>(null);
  const [res, setRes] = useState<{ o: RunOutcome; photoUrl?: string | undefined } | null>(null);
  const [action, setAction] = useState<string>();
  const fileRef = useRef<HTMLInputElement>(null);
  const consentRef = useRef<HTMLHeadingElement>(null);
  const pending = useRef<{ ac: AbortController; answer?: (ok: boolean) => void }>();

  // Leaving mid-run: a pending consent is a No, and the run stops.
  useEffect(() => () => { pending.current?.answer?.(false); pending.current?.ac.abort(); }, []);
  useEffect(() => { if (consent) consentRef.current?.focus(); }, [consent]);

  const reset = () => { setRes(null); setAction(undefined); };
  async function pick(file: File | undefined) {
    reset();
    setPhoto(undefined);
    setPhotoErr(undefined);
    if (!file) return;
    const p = await preparePhoto(file);
    if (p.ok) setPhoto(p); else setPhotoErr(p.error);
  }
  function removePhoto() {
    setPhoto(undefined);
    reset();
    if (fileRef.current) fileRef.current.value = '';
  }

  const ready = mode === 'photo' ? !!photo : !!text.trim();
  async function go() {
    if (!ready || busy || disabled) return;
    setBusy(true);
    reset();
    const ac = new AbortController();
    pending.current = { ac };
    const askCloud = (ask: CloudAsk) => new Promise<boolean>((resolve) => {
      const answer = (ok: boolean) => { pending.current = { ac }; setConsent(null); resolve(ok); };
      pending.current = { ac, answer };
      setConsent({ ask, answer });
    });
    const shown = mode === 'photo' ? photo : undefined;
    try {
      const input = shown ? { image: shown.image, note: shown.note } : { text };
      const o = await readDoc(deps, inst, kind, input, { askCloud, signal: ac.signal });
      record(o); // also after leaving the page: the entry still says what was sent
      if (!ac.signal.aborted) setRes({ o, photoUrl: shown?.url });
    } finally {
      if (!ac.signal.aborted) setBusy(false);
    }
  }

  const out = res?.o.entry.ok ? asDocOutput(res.o.output) : undefined;
  const what = kind === 'receipt' ? 'receipt' : 'bill';
  return (
    <div className="o-manual">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <Seg name="doc" label="What it is" value={kind} options={KINDS} disabled={busy} onChange={(v) => { setKind(v); reset(); }} />
        <Seg name="from" label="Read from" value={mode} options={MODES} disabled={busy} onChange={(v) => { setMode(v); reset(); }} />
      </div>

      {mode === 'photo' ? (
        <div className="once-field">
          <label htmlFor={`${id}-file`}>Photo of the {what} (JPEG or PNG, up to {MAX_UPLOAD_BYTES / 1048576} MB)</label>
          <input
            ref={fileRef} id={`${id}-file`} type="file" accept="image/jpeg,image/png" disabled={busy}
            aria-describedby={`${id}-file-hint${photoErr ? ` ${id}-file-err` : ''}`} aria-invalid={photoErr ? true : undefined}
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <span id={`${id}-file-hint`} className="once-field__hint">Shrunk on this device before it is read. Cover any card number first.</span>
          {photoErr && <span id={`${id}-file-err`} role="alert" className="once-field__error"><OIcon name="alert" size={14} />{photoErr}</span>}
          {photo && !res && (
            <figure style={{ margin: 0, maxWidth: 240 }}>
              <img src={photo.url} alt={`Your ${what} photo, as it will be read`} style={{ display: 'block', maxWidth: '100%', height: 'auto' }} />
              <figcaption className="once-muted o-small">{photo.note} · <Button size="sm" variant="ghost" onClick={removePhoto} disabled={busy}>Remove photo</Button></figcaption>
            </figure>
          )}
        </div>
      ) : (
        <div className="once-field">
          <label htmlFor={`${id}-text`}>{kind === 'receipt' ? 'Receipt text' : 'Bill text'}</label>
          <textarea id={`${id}-text`} rows={6} className="o-input o-mono" value={text} disabled={busy} onChange={(e) => { setText(e.target.value); reset(); }} />
          <span>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setText(kind === 'receipt' ? SAMPLE_RECEIPT : SAMPLE_BILLS[0]!); reset(); }}>
              Fill in a made-up sample {what}
            </Button>
          </span>
        </div>
      )}

      <div className="o-actions o-actions--solo" role="group" aria-label={`${inst.title} actions`}>
        <Button className="o-act-run" aria-disabled={busy || undefined} disabled={!ready || !!disabled} onClick={() => void go()}>
          {busy ? <span className="o-spin" aria-hidden="true" /> : <OIcon name="laptop" />}{busy ? 'Reading on Nano…' : 'Read on Nano'}
        </Button>
        {actions}
      </div>
      {disabled && <p className="once-muted o-small">{disabled}</p>}

      {consent && (
        <div className="o-consent" role="group" aria-labelledby={`${id}-consent-h`}>
          <div className="o-consent__head">
            <h3 id={`${id}-consent-h`} ref={consentRef} tabIndex={-1}>Send this {consent.ask.image ? 'photo and prompt' : 'prompt'} to Gemini in the cloud?</h3>
            <span className="o-consent__chip" aria-hidden="true"><LevelTag level="L2" /></span>
          </div>
          <p className="o-consent__why"><strong>Why:</strong> {consent.ask.reason}</p>
          <p className="o-consent__privacy"><OIcon name="shield" size={16} />This is exactly what will be sent. Nothing is sent unless you press Allow.</p>
          {consent.ask.image && (
            <img
              src={`data:${consent.ask.image.mime};base64,${consent.ask.image.data}`} alt="The photo that will be sent"
              style={{ display: 'block', maxWidth: 240, height: 'auto' }}
            />
          )}
          <pre className="once-preview" tabIndex={0} aria-label="Exact prompt that will be sent">{consent.ask.prompt}</pre>
          <div className="o-actions o-actions--solo">
            <Button onClick={() => consent.answer(false)}>Don&apos;t send</Button>
            <Button variant="primary" onClick={() => consent.answer(true)}>Allow</Button>
          </div>
        </div>
      )}

      <div aria-live="polite">
        {res && (
          <div className={res.o.entry.ok ? 'o-result' : 'o-result o-result--fail'}>
            <div className="once-row o-result__head"><LevelTag level={res.o.entry.level} /><strong>{res.o.entry.ok ? 'Read' : 'Not read'}</strong><span className="once-muted">{res.o.entry.result}</span></div>
            {!res.o.entry.ok && <p className="once-muted o-small">{res.o.entry.reason}</p>}
            {out && <Review output={out} photoUrl={res.photoUrl} runId={res.o.entry.id} say={setAction} {...(deps.now && { now: deps.now })} />}
            {action && <p className="o-small">{action}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
