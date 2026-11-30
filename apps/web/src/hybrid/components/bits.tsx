// Small shared pieces: the level chip (text + icon, never color alone), icon tiles, status chips and form fields.
import { LEVEL_LOOK } from '@once/ui';
import { useId, type ReactNode, type RefObject } from 'react';
import type { FieldDef } from '../catalog';
import type { LedgerLevel } from '../storage';
import { OIcon, type OIconName } from './icons';
import { FIELD_SUFFIX, LEVEL_ICON } from './look';

export const LEVEL_TEXT: Record<LedgerLevel, string> = { L0: 'No model', L1: 'On device (Nano)', L2: 'Cloud' };

/** The run level as a chip: slate code "No model", teal laptop "On device (Nano)", violet cloud "Cloud". */
export function LevelTag({ level, size = 'md', plain = false }: { level: LedgerLevel; size?: 'sm' | 'md'; plain?: boolean }) {
  const cls = `o-level o-level--${level}${size === 'sm' ? ' o-level--sm' : ''}${plain ? ' o-level--plain' : ''}`;
  return <span className={cls} title={LEVEL_LOOK[level].title}><OIcon name={LEVEL_ICON[level]} size={size === 'sm' ? 12 : 14} />{LEVEL_TEXT[level]}</span>;
}

/** A square icon tile; `level` tints it with that run level's colours. */
export function Tile({ icon, level, size = 'md', className }: { icon: OIconName; level?: LedgerLevel | undefined; size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string }) {
  const cls = ['o-tile', size !== 'md' && `o-tile--${size}`, level && `o-tile--${level.toLowerCase()}`, className].filter(Boolean).join(' ');
  return <span className={cls} aria-hidden="true"><OIcon name={icon} size={size === 'lg' || size === 'xl' ? 24 : size === 'sm' ? 16 : 20} /></span>;
}

export type StatusTone = 'success' | 'warn' | 'danger' | 'brand' | 'neutral' | 'cloud';

/** A status pill: words plus an icon (or a dot / spinner), so the state never rests on colour. */
export function StatusChip({ tone, icon, children }: { tone: StatusTone; icon: OIconName | 'dot' | 'spin'; children: ReactNode }) {
  return (
    <span className={`o-chip o-chip--${tone}`}>
      {icon === 'dot' ? <span className="o-dot" aria-hidden="true" /> : icon === 'spin' ? <span className="o-spin" aria-hidden="true" /> : <OIcon name={icon} size={14} />}
      {children}
    </span>
  );
}

/** Marks an automation built on the Create tab, so it is not mistaken for the store item it resembles. */
export function CustomTag() {
  return <span className="o-kind o-kind--custom"><OIcon name="sparkle" size={14} />Custom</span>;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/** 24-hour HH:MM:SS, the same on the site and in the app. */
export const fmtTime = (t: number) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };

/** Beside a level chip on a DEV-fixture row: no model ran (the answer was scripted), so its time is not a model's. */
export function SimTag() {
  return <span className="o-simtag" title="Dev fixture: the model answer was scripted. No model ran, so this time is not a model's.">Simulated</span>;
}
export const fmtMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

/**
 * After a failed submit: move focus to the first invalid field. Its aria-describedby names the error, so a screen
 * reader hears the label, "invalid" and the message (the form is noValidate, so the browser says nothing itself).
 */
export function focusFirstInvalid(root: RefObject<HTMLElement | null>): void {
  setTimeout(() => root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
}

export interface FieldProps {
  field: FieldDef;
  value: string;
  error?: string | undefined;
  onChange: (v: string) => void;
}

export function Field({ field, value, error, onChange }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  // The demo-page hint is true only while the field still holds the demo page.
  const hint = field.defaultHint && value === String(field.default) ? field.defaultHint : field.hint;
  const describedBy = [hint && hintId, error && errId].filter(Boolean).join(' ') || undefined;
  const suffix = field.kind === 'number' ? FIELD_SUFFIX[field.key] : undefined;
  const common = {
    id, value, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy, required: field.required,
    className: 'o-input',
  };
  return (
    <div className="once-field">
      <label htmlFor={id}>{field.label}{field.required ? '' : ' (optional)'}</label>
      {field.kind === 'select' ? (
        <select {...common} onChange={(e) => onChange(e.target.value)}>
          {field.options?.map((o) => <option key={o} value={o}>{o[0]!.toUpperCase() + o.slice(1)}</option>)}
        </select>
      ) : (
        <span className={suffix ? 'o-inputwrap o-inputwrap--suf' : 'o-inputwrap'}>
          <input
            {...common} type={field.kind === 'number' ? 'number' : field.kind} inputMode={field.kind === 'number' ? 'decimal' : field.kind}
            {...(field.kind === 'number' && { step: 'any', ...(field.min !== undefined && { min: field.min }) })}
            onChange={(e) => onChange(e.target.value)}
          />
          {suffix && <span className="o-adorn o-adorn--suf" aria-hidden="true">{suffix}</span>}
        </span>
      )}
      {hint && <span id={hintId} className="once-field__hint">{hint}</span>}
      {error && <span id={errId} className="once-field__error"><OIcon name="alert" size={14} />{error}</span>}
    </div>
  );
}
