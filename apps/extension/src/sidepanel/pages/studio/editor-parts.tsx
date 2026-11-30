// Form controls and recipe sections for the Studio visual editor (card D8). Every control shows the validator
// issues at its path inline (aria-invalid + aria-describedby), so problems are found where they are fixed.
import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  CATEGORIES, PERMISSIONS, PERMISSION_IDS, ROLES, type BindingDef, type InputDef, type Issue, type Json, type Permission,
  type Recipe, type TargetDef, type Trigger,
} from '@once/spec';
import { Button, JsonEditor } from '@once/ui';
import { asText, issuesAt } from '../../state/studio-editor';

// ---- Controls --------------------------------------------------------------------------------------------

interface A11y { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }

/** A labelled control with the issues at `path` below it. */
export function Field({ label, path, issues, hint, children }: {
  label: string; path: string; issues: Issue[]; hint?: string; children: (a: A11y) => ReactNode;
}) {
  const id = useId();
  const mine = issuesAt(issues, path);
  const errId = `${id}-err`;
  return (
    <div className="once-field" data-path={path}>
      <label htmlFor={id}>{label}</label>
      {children({ id, ...(mine.length ? { 'aria-invalid': true as const, 'aria-describedby': errId } : {}) })}
      {hint && <span className="once-field__hint">{hint}</span>}
      {mine.length > 0 && <p className="once-field__error" id={errId} role="alert">{mine.map((i) => i.message).join(' · ')}</p>}
    </div>
  );
}

export function TextField({ label, path, issues, value, onChange, long, hint, placeholder }: {
  label: string; path: string; issues: Issue[]; value: string | undefined; onChange: (v: string) => void; long?: boolean; hint?: string; placeholder?: string;
}) {
  return (
    <Field label={label} path={path} issues={issues} {...(hint ? { hint } : {})}>
      {(a) => (long
        ? <textarea {...a} rows={3} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        : <input {...a} type="text" value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />)}
    </Field>
  );
}

export function NumberField({ label, path, issues, value, onChange }: {
  label: string; path: string; issues: Issue[]; value: Json | undefined; onChange: (v: Json | undefined) => void;
}) {
  return (
    <Field label={label} path={path} issues={issues}>
      {(a) => (
        <input {...a} type="text" inputMode="decimal" value={asText(value)}
          onChange={(e) => { const t = e.target.value.trim(); onChange(t === '' ? undefined : Number.isFinite(Number(t)) ? Number(t) : t); }} />
      )}
    </Field>
  );
}

export function SelectField({ label, path, issues, value, options, onChange, blank }: {
  label: string; path: string; issues: Issue[]; value: string | undefined; options: readonly string[]; onChange: (v: string | undefined) => void; blank?: string;
}) {
  const known = value === undefined || options.includes(value);
  return (
    <Field label={label} path={path} issues={issues}>
      {(a) => (
        <select {...a} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}>
          {blank !== undefined && <option value="">{blank}</option>}
          {!known && <option value={value}>{value}</option>}
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      )}
    </Field>
  );
}

/** Yes / no, or a template (params accept `{{…}}` strings for booleans). */
export function BoolField({ label, path, issues, value, onChange, optional }: {
  label: string; path: string; issues: Issue[]; value: Json | undefined; onChange: (v: Json | undefined) => void; optional: boolean;
}) {
  const v = value === true ? 'true' : value === false ? 'false' : value === undefined ? '' : String(value);
  const options = ['true', 'false', ...(v && v !== 'true' && v !== 'false' ? [v] : [])];
  return (
    <Field label={label} path={path} issues={issues}>
      {(a) => (
        <select {...a} value={v} onChange={(e) => { const t = e.target.value; onChange(t === '' ? undefined : t === 'true' ? true : t === 'false' ? false : t); }}>
          {optional && <option value="">Not set</option>}
          {options.map((o) => <option key={o} value={o}>{o === 'true' ? 'Yes' : o === 'false' ? 'No' : o}</option>)}
        </select>
      )}
    </Field>
  );
}

export function CheckField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="once-check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>;
}

/**
 * A JSON value. `loose`: text that isn't JSON is kept as a string (templates like {{steps.a.b}}); strict: invalid
 * JSON shows an error and the last valid value stays.
 */
export function JsonField({ label, path, issues, value, onChange, loose, rows = 4 }: {
  label: string; path: string; issues: Issue[]; value: Json | undefined; onChange: (v: Json | undefined) => void; loose?: boolean; rows?: number;
}) {
  const show = (v: Json | undefined) => (v === undefined ? '' : loose && typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  const [text, setText] = useState(() => show(value));
  // Follow outside changes (another field, a kind change) without clobbering what is being typed.
  useEffect(() => {
    setText((t) => {
      let same = false;
      try { same = JSON.stringify(JSON.parse(t)) === JSON.stringify(value); } catch { same = loose === true && t === value; }
      return same || (t.trim() === '' && value === undefined) ? t : show(value);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const mine = issuesAt(issues, path);
  return (
    <div data-path={path}>
      <JsonEditor label={label} value={text} rows={rows} onChange={(t, parsed) => {
        setText(t);
        if (t.trim() === '') onChange(undefined);
        else if (parsed.ok) onChange(parsed.value as Json);
        else if (loose) onChange(t);
      }} />
      {mine.length > 0 && <p className="once-field__error" role="alert">{mine.map((i) => i.message).join(' · ')}</p>}
    </div>
  );
}

/** A list of strings, one per line. */
export function LinesField({ label, path, issues, value, onChange, hint }: {
  label: string; path: string; issues: Issue[]; value: string[] | undefined; onChange: (v: string[] | undefined) => void; hint?: string;
}) {
  const [text, setText] = useState((value ?? []).join('\n'));
  return (
    <Field label={label} path={path} issues={issues} {...(hint ? { hint } : {})}>
      {(a) => (
        <textarea {...a} rows={2} value={text} onChange={(e) => {
          setText(e.target.value);
          const lines = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean);
          onChange(lines.length ? lines : undefined);
        }} />
      )}
    </Field>
  );
}

const set = <T extends object>(o: T, k: string, v: unknown): T => {
  const n = { ...o } as Record<string, unknown>;
  if (v === undefined || v === '') delete n[k];
  else n[k] = v;
  return n as T;
};

// ---- Sections --------------------------------------------------------------------------------------------

type Edit = (fn: (r: Recipe) => Recipe) => void;

export function DetailsSection({ r, issues, edit }: { r: Recipe; issues: Issue[]; edit: Edit }) {
  const perms = new Set(r.permissions);
  const toggle = (p: Permission, on: boolean) => edit((x) => ({ ...x, permissions: PERMISSION_IDS.filter((id) => (id === p ? on : perms.has(id))) }));
  return (
    <fieldset>
      <legend>Details</legend>
      <TextField label="Title" path="title" issues={issues} value={r.title} onChange={(v) => edit((x) => ({ ...x, title: v }))} />
      <TextField label="Description" path="description" issues={issues} long value={r.description} onChange={(v) => edit((x) => ({ ...x, description: v }))} />
      <div className="once-row">
        <SelectField label="Kind" path="kind" issues={issues} value={r.kind} options={['watch', 'transform', 'act']} onChange={(v) => edit((x) => ({ ...x, kind: (v ?? 'transform') as Recipe['kind'] }))} />
        <SelectField label="Category" path="category" issues={issues} value={r.category} options={CATEGORIES} onChange={(v) => edit((x) => ({ ...x, category: (v ?? 'productivity') as Recipe['category'] }))} />
        <TextField label="Version" path="version" issues={issues} value={r.version} onChange={(v) => edit((x) => ({ ...x, version: v }))} />
      </div>
      <TextField label="Tags" path="tags" issues={issues} hint="Comma separated, up to 5." value={(r.tags ?? []).join(', ')}
        onChange={(v) => edit((x) => set(x, 'tags', v.split(',').map((t) => t.trim()).filter(Boolean).length ? v.split(',').map((t) => t.trim()).filter(Boolean) : undefined))} />
      <LinesField label="Sites" path="sites" issues={issues} hint="Match patterns the recipe may touch, one per line, e.g. https://shop.example/*" value={r.sites}
        onChange={(v) => edit((x) => set(x, 'sites', v))} />
      <fieldset>
        <legend>Permissions</legend>
        {issuesAt(issues, 'permissions').map((i, k) => <p key={k} className="once-field__error" role="alert">{i.message}</p>)}
        {PERMISSION_IDS.map((p) => <CheckField key={p} label={`${p}: ${PERMISSIONS[p].text}`} checked={perms.has(p)} onChange={(on) => toggle(p, on)} />)}
      </fieldset>
      <CheckField label="Cloud AI may help when on-device AI can't" checked={r.cloud?.allow === true}
        onChange={(on) => edit((x) => set(x, 'cloud', on ? { allow: true, ...(x.cloud?.reason ? { reason: x.cloud.reason } : {}) } : undefined))} />
      {r.cloud?.allow && (
        <TextField label="Why cloud AI may be needed" path="cloud.reason" issues={issues} value={r.cloud.reason}
          onChange={(v) => edit((x) => ({ ...x, cloud: set({ allow: true }, 'reason', v) }))} />
      )}
    </fieldset>
  );
}

const CADENCES = ['every', 'dailyAt', 'weekly', 'monthly'] as const;
type Cadence = (typeof CADENCES)[number];

export function TriggerSection({ r, issues, edit }: { r: Recipe; issues: Issue[]; edit: Edit }) {
  const t = r.trigger;
  const put = (next: Trigger) => edit((x) => ({ ...x, trigger: next }));
  const cadence: Cadence = t.type === 'schedule' ? (CADENCES.find((c) => t[c] !== undefined) ?? 'dailyAt') : 'dailyAt';
  const fresh = (c: Cadence): Trigger => ({
    type: 'schedule',
    ...(c === 'every' ? { every: { minutes: 60 } } : c === 'dailyAt' ? { dailyAt: '09:00' } : c === 'weekly' ? { weekly: { day: 1, at: '09:00' } } : { monthly: { day: 1, at: '09:00' } }),
  } as Trigger);
  return (
    <fieldset>
      <legend>Trigger</legend>
      <SelectField label="Runs" path="trigger.type" issues={[]} value={t.type} options={['manual', 'schedule', 'page_visit']}
        onChange={(v) => put(v === 'schedule' ? fresh('dailyAt') : v === 'page_visit' ? { type: 'page_visit', urlPatterns: ['https://example.org/*'] } : { type: 'manual' })} />
      {issuesAt(issues, 'trigger').map((i, k) => <p key={k} className="once-field__error" role="alert">{i.path}: {i.message}</p>)}
      {t.type === 'schedule' && (
        <div className="once-row">
          <SelectField label="Cadence" path="trigger.cadence" issues={[]} value={cadence} options={CADENCES} onChange={(v) => put(fresh((v ?? 'dailyAt') as Cadence))} />
          {t.every && <NumberField label="Every (minutes)" path="trigger.every.minutes" issues={[]} value={t.every.minutes}
            onChange={(v) => put({ ...t, every: { minutes: typeof v === 'number' ? v : 0 } })} />}
          {t.dailyAt !== undefined && <TextField label="At (HH:MM)" path="trigger.dailyAt" issues={[]} value={t.dailyAt} onChange={(v) => put({ ...t, dailyAt: v })} />}
          {t.weekly && <>
            <SelectField label="Day" path="trigger.weekly.day" issues={[]} value={String(t.weekly.day)} options={['0', '1', '2', '3', '4', '5', '6']}
              onChange={(v) => put({ ...t, weekly: { ...t.weekly!, day: Number(v ?? 0) as 0 } })} />
            <TextField label="At (HH:MM)" path="trigger.weekly.at" issues={[]} value={t.weekly.at} onChange={(v) => put({ ...t, weekly: { ...t.weekly!, at: v } })} />
          </>}
          {t.monthly && <>
            <NumberField label="Day of month (1–28)" path="trigger.monthly.day" issues={[]} value={t.monthly.day}
              onChange={(v) => put({ ...t, monthly: { ...t.monthly!, day: typeof v === 'number' ? v : 1 } })} />
            <TextField label="At (HH:MM)" path="trigger.monthly.at" issues={[]} value={t.monthly.at} onChange={(v) => put({ ...t, monthly: { ...t.monthly!, at: v } })} />
          </>}
        </div>
      )}
      {t.type === 'page_visit' && (
        <LinesField label="Pages (match patterns)" path="trigger.urlPatterns" issues={[]} value={t.urlPatterns}
          onChange={(v) => put({ type: 'page_visit', urlPatterns: v ?? [] })} />
      )}
    </fieldset>
  );
}

const INPUT_KINDS = ['text', 'longtext', 'url', 'number', 'select', 'list'] as const;

export function InputsSection({ r, issues, edit }: { r: Recipe; issues: Issue[]; edit: Edit }) {
  const put = (i: number, d: InputDef) => edit((x) => ({ ...x, inputs: x.inputs.map((o, k) => (k === i ? d : o)) }));
  const add = () => edit((x) => {
    let n = x.inputs.length + 1;
    while (x.inputs.some((i) => i.key === `input${n}`)) n++;
    return { ...x, inputs: [...x.inputs, { key: `input${n}`, label: `Input ${n}`, kind: 'text', required: true, scope: 'install' }] };
  });
  return (
    <fieldset>
      <legend>Inputs</legend>
      {r.inputs.length === 0 && <p className="once-muted">No inputs. Add one for anything the user fills in (a URL, a list of items).</p>}
      {r.inputs.map((d, i) => {
        const p = `inputs.${i}`;
        return (
          <div key={i} className="once-card" data-input={d.key}>
            <div className="once-row">
              <TextField label="Key" path={`${p}.key`} issues={issues} value={d.key} onChange={(v) => put(i, { ...d, key: v })} />
              <TextField label="Label" path={`${p}.label`} issues={issues} value={d.label} onChange={(v) => put(i, { ...d, label: v })} />
              <SelectField label="Type" path={`${p}.kind`} issues={issues} value={d.kind} options={INPUT_KINDS} onChange={(v) => put(i, { ...d, kind: (v ?? 'text') as InputDef['kind'] })} />
              <SelectField label="Asked" path={`${p}.scope`} issues={issues} value={d.scope} options={['install', 'run']} onChange={(v) => put(i, { ...d, scope: (v ?? 'install') as InputDef['scope'] })} />
            </div>
            {d.kind === 'select' && (
              <TextField label="Options" path={`${p}.options`} issues={issues} hint="Comma separated." value={(d.options ?? []).join(', ')}
                onChange={(v) => { const o = v.split(',').map((s) => s.trim()).filter(Boolean); put(i, set(d, 'options', o.length ? o : undefined)); }} />
            )}
            <JsonField label="Default value" path={`${p}.default`} issues={issues} loose rows={1} value={d.default} onChange={(v) => put(i, set(d, 'default', v))} />
            <div className="once-row">
              <CheckField label="Required" checked={d.required} onChange={(v) => put(i, { ...d, required: v })} />
              <Button size="sm" variant="ghost" aria-label={`Remove input ${d.key}`} onClick={() => edit((x) => ({ ...x, inputs: x.inputs.filter((_, k) => k !== i) }))}>Remove</Button>
            </div>
          </div>
        );
      })}
      <Button size="sm" onClick={add}>Add input</Button>
    </fieldset>
  );
}

export function TargetsSection({ r, issues, edit }: { r: Recipe; issues: Issue[]; edit: Edit }) {
  const entries = Object.entries(r.targets ?? {});
  const bindingIds = (r.setup?.bindings ?? []).filter((b) => b.kind === 'targets').map((b) => b.id);
  const putAll = (list: [string, TargetDef][]) => edit((x) => set(x, 'targets', list.length ? Object.fromEntries(list) : undefined));
  const put = (i: number, key: string, t: TargetDef) => putAll(entries.map((e, k) => (k === i ? [key, t] : e)));
  const add = () => {
    let n = entries.length + 1;
    while (r.targets?.[`target${n}`]) n++;
    putAll([...entries, [`target${n}`, { description: 'Describe the element so it can be found again', binding: bindingIds[0] ?? 'site' }]]);
  };
  return (
    <fieldset>
      <legend>Targets</legend>
      <p className="once-muted">Elements act steps use. A good description lets setup find them on any layout.</p>
      {entries.map(([key, t], i) => {
        const p = `targets.${key}`;
        return (
          <div key={i} className="once-card" data-target={key}>
            <div className="once-row">
              <TextField label="Key" path={`${p}.key`} issues={[]} value={key} onChange={(v) => put(i, v, t)} />
              <SelectField label="Role" path={`${p}.role`} issues={issues} value={t.role} options={ROLES} blank="Any" onChange={(v) => put(i, key, set(t, 'role', v))} />
              <SelectField label="Binding" path={`${p}.binding`} issues={issues} value={t.binding} options={bindingIds} onChange={(v) => put(i, key, { ...t, binding: v ?? '' })} />
            </div>
            <TextField label="Description" path={`${p}.description`} issues={issues} value={t.description} onChange={(v) => put(i, key, { ...t, description: v })} />
            <TextField label="Page (match pattern)" path={`${p}.page`} issues={issues} value={t.page} onChange={(v) => put(i, key, set(t, 'page', v))} />
            {issuesAt(issues, p).filter((x) => !/\.(role|binding|description|page)$/.test(x.path)).map((x, k) => <p key={k} className="once-field__error" role="alert">{x.message}</p>)}
            <div className="once-row">
              <CheckField label="Commit (irreversible: buy, send, submit, delete)" checked={t.commit === true} onChange={(v) => put(i, key, set(t, 'commit', v || undefined))} />
              <CheckField label="Many (a list)" checked={t.many === true} onChange={(v) => put(i, key, set(t, 'many', v || undefined))} />
              <Button size="sm" variant="ghost" aria-label={`Remove target ${key}`} onClick={() => putAll(entries.filter((_, k) => k !== i))}>Remove</Button>
            </div>
          </div>
        );
      })}
      <Button size="sm" onClick={add}>Add target</Button>
    </fieldset>
  );
}

export function SetupSection({ r, issues, edit }: { r: Recipe; issues: Issue[]; edit: Edit }) {
  const list = r.setup?.bindings ?? [];
  const putAll = (b: BindingDef[]) => edit((x) => set(x, 'setup', b.length ? { bindings: b } : undefined));
  const put = (i: number, b: BindingDef) => putAll(list.map((o, k) => (k === i ? b : o)));
  const targetKeys = Object.keys(r.targets ?? {});
  return (
    <fieldset>
      <legend>Setup (configured once per install)</legend>
      {list.map((b, i) => {
        const p = `setup.bindings.${i}`;
        return (
          <div key={i} className="once-card" data-binding={b.id}>
            <div className="once-row">
              <TextField label="Id" path={`${p}.id`} issues={issues} value={b.id} onChange={(v) => put(i, { ...b, id: v })} />
              <SelectField label="Finds" path={`${p}.kind`} issues={issues} value={b.kind} options={['targets', 'fields']}
                onChange={(v) => put(i, v === 'fields'
                  ? { ...set(b, 'targets', undefined), kind: 'fields', fields: b.fields ?? [{ name: 'value', description: 'The value to read', parse: 'text', required: true }] }
                  : { ...set(b, 'fields', undefined), kind: 'targets', targets: b.targets ?? (targetKeys.length ? targetKeys : ['target1']) })} />
            </div>
            <TextField label="Purpose" path={`${p}.purpose`} issues={issues} value={b.purpose} onChange={(v) => put(i, { ...b, purpose: v })} />
            <TextField label="Page" path={`${p}.page`} issues={issues} value={b.page} hint="A URL or a template such as {{inputs.shopUrl}}." onChange={(v) => put(i, { ...b, page: v })} />
            {b.kind === 'targets' ? (
              <fieldset>
                <legend>Targets it finds</legend>
                {targetKeys.map((k) => <CheckField key={k} label={k} checked={b.targets?.includes(k) === true}
                  onChange={(on) => put(i, { ...b, targets: on ? [...(b.targets ?? []), k] : (b.targets ?? []).filter((x) => x !== k) })} />)}
                {issuesAt(issues, `${p}.targets`).map((x, k) => <p key={k} className="once-field__error" role="alert">{x.message}</p>)}
              </fieldset>
            ) : (
              <JsonField label="Fields (JSON)" path={`${p}.fields`} issues={issues} value={b.fields as Json | undefined} onChange={(v) => put(i, set(b, 'fields', v))} />
            )}
            <div className="once-row">
              <CheckField label="Form only (no model)" checked={b.formOnly === true} onChange={(v) => put(i, set(b, 'formOnly', v || undefined))} />
              <Button size="sm" variant="ghost" aria-label={`Remove binding ${b.id}`} onClick={() => putAll(list.filter((_, k) => k !== i))}>Remove</Button>
            </div>
          </div>
        );
      })}
      <Button size="sm" onClick={() => putAll([...list, {
        id: list.some((b) => b.id === 'site') ? `site${list.length + 1}` : 'site', purpose: 'Find the elements this recipe uses', page: r.sites?.[0]?.replace(/\*$/, '') ?? 'https://example.org/',
        kind: 'targets', targets: targetKeys.length ? targetKeys : ['target1'],
      }])}>Add binding</Button>
    </fieldset>
  );
}
