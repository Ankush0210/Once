// The values a run read, as an editable form. Nothing is saved until the person presses Save; values from a photo
// sit next to the photo and need an explicit "I checked" first, since no code can ground them. Edits are checked by
// the same code checks as the model's answer.
import { Button } from '@once/ui';
import { useId, useRef, useState, type FormEvent } from 'react';
import type { Json } from '@once/spec';
import { focusFirstInvalid } from '../../components/bits';
import { OIcon } from '../../components/icons';
import { buildIcs, downloadText } from '../../ics';
import type { ItemResultProps } from '..';
import { addExpense } from './expenses';
import { CATEGORIES, CURRENCIES, valueProblems, type DocOutput, type Receipt } from './extract';

type Key = 'merchant' | 'date' | 'total' | 'currency' | 'category' | 'biller' | 'amount' | 'dueDate';
const FIELDS: Record<DocOutput['kind'], { key: Key; label: string; type: 'text' | 'date' | 'number' | 'currency' | 'category' }[]> = {
  receipt: [
    { key: 'merchant', label: 'Shop or service', type: 'text' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'total', label: 'Total', type: 'number' },
    { key: 'currency', label: 'Currency', type: 'currency' },
    { key: 'category', label: 'Category (a guess)', type: 'category' },
  ],
  bill: [
    { key: 'biller', label: 'From', type: 'text' },
    { key: 'amount', label: 'Amount', type: 'number' },
    { key: 'currency', label: 'Currency', type: 'currency' },
    { key: 'dueDate', label: 'Due date', type: 'date' },
  ],
};
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** A run's output, if it is one of ours (it came through the app as plain JSON). */
export function asDocOutput(o: Json | undefined): DocOutput | undefined {
  const v = o as Partial<DocOutput> | undefined;
  return v && (v.kind === 'receipt' || v.kind === 'bill') && (v.from === 'text' || v.from === 'photo') && typeof v.values === 'object' ? v as DocOutput : undefined;
}

export interface ReviewProps {
  output: DocOutput;
  /** The photo the values were read from (session only), shown beside them. */
  photoUrl?: string | undefined;
  /** Makes the calendar file's UID unique. */
  runId: string;
  say(message: string): void;
  now?: () => number;
}

export function Review({ output, photoUrl, runId, say, now = Date.now }: ReviewProps) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const fields = FIELDS[output.kind];
  // A currency the text never showed is a guess: the select starts empty so the person picks it.
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) =>
    [f.key, f.key === 'currency' && output.currencyUnsure ? '' : String((output.values as unknown as Record<string, unknown>)[f.key] ?? '')])));
  const [checked, setChecked] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const photo = output.from === 'photo';

  function save(e: FormEvent) {
    e.preventDefault();
    const parsed: Record<string, unknown> = { ...values };
    for (const f of fields) if (f.type === 'number') parsed[f.key] = values[f.key]!.trim() === '' ? NaN : Number(values[f.key]);
    const errs = Object.fromEntries(valueProblems(output.kind, parsed, now()).map((p) => [p.check, `${fields.find((f) => f.key === p.check)?.label ?? p.check} ${p.detail}.`]));
    if (photo && !checked) errs.checked = 'Compare each value with your photo first, then tick this box.';
    setErrors(errs);
    if (Object.keys(errs).length) { focusFirstInvalid(formRef); return; }
    if (output.kind === 'receipt') {
      const r = parsed as unknown as Receipt;
      const list = addExpense({ ...r, from: output.from }, now());
      setDone(true);
      say(`Saved to your expenses on this device (${list.length} in all).${photo ? ' The photo is not kept.' : ''}`);
      return;
    }
    const ics = buildIcs({
      title: `Pay ${values.biller!.trim()}: ${values.amount} ${values.currency}`, date: values.dueDate!, notes: 'Added by Once', uid: `${runId}@once.demo`, now: now(),
    });
    if (!ics.ok) { say(ics.error); return; }
    downloadText(`pay-${values.biller!.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.ics`, ics.text);
    say('Calendar file saved to your downloads.');
  }

  const input = (f: (typeof fields)[number]) => {
    const err = errors[f.key];
    const unsure = f.key === 'currency' && !!output.currencyUnsure;
    const describedBy = [unsure && `${id}-${f.key}-hint`, err && `${id}-${f.key}-err`].filter(Boolean).join(' ');
    const common = {
      id: `${id}-${f.key}`, className: 'o-input', value: values[f.key] ?? '', 'aria-invalid': err ? true : undefined,
      'aria-describedby': describedBy || undefined, disabled: done,
      onChange: (e: { target: { value: string } }) => setValues((s) => ({ ...s, [f.key]: e.target.value })),
    };
    return (
      <div className="once-field" key={f.key}>
        <label htmlFor={common.id}>{f.label}</label>
        {f.type === 'currency' || f.type === 'category' ? (
          <select {...common}>
            {unsure && <option value="">Choose…</option>}
            {(f.type === 'currency' ? CURRENCIES : CATEGORIES).map((o) => <option key={o} value={o}>{f.type === 'category' ? cap(o) : o}</option>)}
          </select>
        ) : (
          <input
            {...common} type={f.type === 'number' ? 'number' : f.type}
            {...(f.type === 'number' && { inputMode: 'decimal' as const, step: '0.01', min: '0.01' })}
          />
        )}
        {unsure && <span id={`${id}-${f.key}-hint`} className="once-field__hint">The {output.kind} shows no currency. Choose the right one.</span>}
        {err && <span id={`${id}-${f.key}-err`} className="once-field__error"><OIcon name="alert" size={14} />{err}</span>}
      </div>
    );
  };

  return (
    <form ref={formRef} className="o-form" noValidate onSubmit={save} aria-label={photo ? 'Check the values against your photo' : 'Check the values'}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        {photo && photoUrl && (
          <figure style={{ margin: 0, flex: '1 1 160px', maxWidth: 320 }}>
            <img src={photoUrl} alt={`Your ${output.kind} photo, as it was read`} style={{ display: 'block', maxWidth: '100%', height: 'auto' }} />
            <figcaption className="once-muted o-small">Your photo. It stays in this tab and is not saved.</figcaption>
          </figure>
        )}
        <div style={{ flex: '2 1 220px', display: 'grid', gap: 12 }}>{fields.map(input)}</div>
      </div>
      {photo && (
        <div className="once-field">
          <label className="o-iconline">
            <input
              type="checkbox" checked={checked} disabled={done} onChange={(e) => setChecked(e.target.checked)}
              aria-invalid={errors.checked ? true : undefined} aria-describedby={errors.checked ? `${id}-checked-err` : undefined}
            />
            I compared these values with the photo
          </label>
          {errors.checked && <span id={`${id}-checked-err`} className="once-field__error"><OIcon name="alert" size={14} />{errors.checked}</span>}
        </div>
      )}
      <div className="o-actions o-actions--solo">
        {output.kind === 'receipt'
          ? <Button type="submit" variant="primary" disabled={done}><OIcon name={done ? 'check' : 'list-check'} />{done ? 'Saved' : 'Save expense'}</Button>
          : <Button type="submit" variant="primary"><OIcon name="download" />Download calendar file (.ics)</Button>}
      </div>
    </form>
  );
}

/** Under a passed text run in the shared text box (no photo there). */
export function DocsResult({ entry, output, say }: ItemResultProps) {
  const o = asDocOutput(output);
  return o ? <Review output={o} runId={entry.id} say={say} /> : null;
}
