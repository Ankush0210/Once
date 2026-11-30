// Install / re-run setup: the automation's own fields → progress (with an inline "what will be sent" step) → result.
import { Button, Dialog } from '@once/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AppDeps } from '../app-deps';
import { parseFields, validateFields, type CatalogItem, type FieldValues } from '../catalog';
import { PHASE_TEXT, setupPrice, type SetupPhase } from '../configure-price';
import { itemFor } from '../items';
import { runResultsWatch } from '../runs';
import { askWhere } from '../site-bridge';
import { uid, type Install, type LedgerEntry } from '../storage';
import { Field, focusFirstInvalid, LevelTag } from './bits';
import { OIcon, type OIconName } from './icons';
import type { NotifyPermission } from './MyAutomations';
import { SendPreview } from './SendPreview';

export interface SetupDialogProps {
  item: CatalogItem;
  /** Set when re-running setup for an installed automation. */
  existing?: Install;
  deps: AppDeps;
  notify: (n: { title: string; body: string }) => void;
  /** `extra` goes only to the dev log (url, target, price read). */
  onEntry: (e: LedgerEntry, extra?: Record<string, unknown>) => void;
  onInstalled: (inst: Install) => void;
  onClose: () => void;
  /** The answer to the notification prompt asked on install. */
  onPermission?: (p: NotificationPermission) => void;
}

type View =
  | { kind: 'form' }
  | { kind: 'progress'; phases: SetupPhase[]; consent?: { preview: string; reason: string; answer: (ok: boolean) => void } }
  /** The page is on another site the person has not allowed the extension to read yet. */
  | { kind: 'site'; url: string; host: string; fields: FieldValues; waiting?: boolean; message?: string }
  | { kind: 'done'; message: string; note?: string }
  | { kind: 'error'; message: string };

const initial = (item: CatalogItem, existing?: Install) =>
  Object.fromEntries(item.fields.map((f) => [f.key, String(existing?.fields[f.key] ?? f.default ?? '')]));

const PERM_TEXT: Record<NotifyPermission, string> = {
  granted: 'Desktop notifications: on.',
  default: 'Desktop notifications: not allowed yet. Alerts show only in this tab.',
  denied: 'Desktop notifications: blocked. Alerts show only in this tab. To change this, allow notifications for this site in your browser settings.',
  unsupported: 'This browser has no desktop notifications. Alerts show only in this tab.',
};

type StepState = 'upcoming' | 'current' | 'done' | 'error';
const STEP_LABELS = ['Details', 'Set up', 'Ready'] as const;

function stepStates(kind: View['kind']): StepState[] {
  switch (kind) {
    case 'form': return ['current', 'upcoming', 'upcoming'];
    case 'progress': case 'site': return ['done', 'current', 'upcoming'];
    case 'done': return ['done', 'done', 'current'];
    case 'error': return ['done', 'error', 'upcoming'];
  }
}

/** Where setup is: Details → Set up → Ready. Nothing in it is focusable, so the dialog still opens on the first field. */
function Stepper({ kind }: { kind: View['kind'] }) {
  const states = stepStates(kind);
  return (
    <ol className="o-stepper" aria-label="Setup steps">
      {STEP_LABELS.map((label, i) => {
        const st = states[i]!;
        const finished = st === 'done' || (st === 'current' && kind === 'done');
        return (
          <li key={label} className={`o-step o-step--${finished ? 'done' : st}`} aria-current={st === 'current' ? 'step' : undefined}>
            <span className={`o-step__marker${st === 'current' && kind !== 'done' ? ' o-pulse' : ''}`} aria-hidden="true">
              {st === 'error' ? <OIcon name="x" size={14} /> : finished ? <OIcon name="check" size={14} /> : i + 1}
            </span>
            <span className="o-step__label">
              {st === 'error' ? `${label}: failed` : label}
              {st === 'done' && <span className="once-sr-only">, done</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const PHASE_ICON: Partial<Record<SetupPhase, OIconName>> = { cloud: 'cloud', device: 'laptop', consent: 'shield' };

export function SetupDialog({ item, existing, deps, notify, onEntry, onInstalled, onClose, onPermission }: SetupDialogProps) {
  const own = itemFor(item.id);
  const phaseText = (p: SetupPhase) => own?.phaseText?.[p] ?? PHASE_TEXT[p];
  const [values, setValues] = useState<Record<string, string>>(() => initial(item, existing));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [view, setView] = useState<View>({ kind: 'form' });
  const [perm, setPerm] = useState<NotifyPermission>();
  const formRef = useRef<HTMLFormElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const consentRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const siteRef = useRef<HTMLButtonElement>(null);
  const abort = useRef<AbortController | null>(null);
  const pendingConsent = useRef<((ok: boolean) => void) | null>(null);
  const shownForm = useRef(false);
  const busy = view.kind === 'progress';
  const hasConsent = view.kind === 'progress' && !!view.consent;

  // Each view change moves focus to it, so keyboard and screen-reader users land on what needs them.
  useEffect(() => {
    if (view.kind === 'form') {
      if (shownForm.current) formRef.current?.querySelector<HTMLElement>('input, select, button')?.focus();
      shownForm.current = true;
      return;
    }
    const target = view.kind === 'progress' ? (hasConsent ? consentRef : progressRef) : view.kind === 'error' ? errorRef : view.kind === 'site' ? siteRef : doneRef;
    target.current?.focus();
  }, [view.kind, hasConsent]);

  function cancel() {
    abort.current?.abort();
    pendingConsent.current?.(false);
    onClose();
  }

  function askPermission() {
    if (!item.scheduled) return;
    const n = deps.notifications;
    if (!n) { setPerm('unsupported'); return; }
    const now = n.permission();
    setPerm(now);
    // Asked from the click, as browsers require; the in-app alert works either way.
    if (now === 'default') void n.request().then((p) => { setPerm(p); onPermission?.(p); }, () => {});
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateFields(item, values);
    setErrors(errs);
    if (Object.keys(errs).length) { focusFirstInvalid(formRef); return; }
    const fields = parseFields(item, values);
    askPermission();
    await start(fields);
  }

  /** The Allow click: the extension opens its own window, where Chrome asks; setup goes on once the site is allowed. */
  async function allowSite(v: Extract<View, { kind: 'site' }>) {
    if (v.waiting || !deps.sites) return;
    const ac = new AbortController();
    abort.current = ac;
    setView({ ...v, waiting: true, message: undefined });
    const ok = await deps.sites.ask(v.url, ac.signal);
    if (ac.signal.aborted) return;
    if (ok) { void start(v.fields); return; }
    setView({ ...v, waiting: false, message: `Once still cannot read ${v.host}. Choose Allow ${askWhere(deps.sites)}, or Cancel here.` });
  }

  async function start(fields: FieldValues) {
    const base: Install = existing
      ? { ...existing, fields, state: { ...existing.state, belowNotified: false } }
      : { id: uid('inst'), catalogId: item.id, title: item.title, fields, allowCloud: false, paused: false, createdAt: Date.now(), state: {} };

    const ac = new AbortController();
    abort.current = ac;
    setView({ kind: 'progress', phases: [] });
    const url = typeof fields.url === 'string' ? fields.url : undefined;
    if (url && deps.sites) {
      const site = await deps.sites.check(url);
      if (ac.signal.aborted) return;
      if (site.kind === 'needs') { setView({ kind: 'site', url: site.url, host: site.host, fields }); return; }
    }
    const addPhase = (p: SetupPhase) => setView((v) => (v.kind === 'progress' ? { phases: [...v.phases, p], kind: 'progress' } : v));
    const confirmCloud = (req: { preview: string; reason: string }) => new Promise<boolean>((resolve) => {
      const answer = (ok: boolean) => {
        pendingConsent.current = null;
        resolve(ok);
        setView((x) => (x.kind === 'progress' ? { kind: 'progress', phases: x.phases } : x));
      };
      pendingConsent.current = answer;
      setView((v) => (v.kind === 'progress' ? { ...v, consent: { ...req, answer } } : v));
    });

    if (own?.setup) {
      const r = await own.setup({ deps: { ...deps, notify, confirmCloud }, inst: base, phase: addPhase, signal: ac.signal });
      if (r.entry) onEntry(r.entry); // also when cancelled: the entry still says what was sent
      if (ac.signal.aborted) return;
      if (!r.ok) { setView({ kind: 'error', message: r.error }); return; }
      onInstalled({ ...base, state: r.state });
      setView({ kind: 'done', message: r.message, ...(r.note && { note: r.note }) });
    } else if (item.id === 'price-drop') {
      const r = await setupPrice({ ...deps, notify, confirmCloud }, { id: base.id, title: base.title, url: String(fields.url) }, addPhase, ac.signal);
      // also when cancelled: the entry still says what was sent
      onEntry(r.entry, { url: fields.url, target: fields.target, ...(r.ok && { price: r.values.price, priceText: r.values.priceText }) });
      if (ac.signal.aborted) return;
      if (!r.ok) { setView({ kind: 'error', message: r.error }); return; }
      onInstalled({ ...base, state: { ...base.state, binding: r.binding, last: { at: r.entry.at, ok: true, level: r.entry.level, result: r.entry.result } } });
      setView({ kind: 'done', message: `Found the price: ${r.values.priceText}. Later checks read it with no model.`, ...(r.note && { note: r.note }) });
    } else if (item.id === 'results-watch') {
      addPhase('fetch');
      const { snapshot: _old, last: _last, ...fresh } = base.state; // a new first look, also when setup runs again
      const r = await runResultsWatch({ ...deps, notify }, { ...base, state: fresh });
      if (ac.signal.aborted) {
        onEntry({ ...r.entry, ok: false, result: 'Setup cancelled', reason: `${r.entry.reason} → cancelled by you` }, { url: fields.url });
        return;
      }
      onEntry(r.entry, { url: fields.url });
      if (!r.entry.ok) { setView({ kind: 'error', message: r.entry.result }); return; }
      onInstalled({ ...base, state: r.state });
      setView({ kind: 'done', message: 'Saved a first look at the page. You will hear when results are posted.' });
    } else {
      onInstalled(base);
      setView({ kind: 'done', message: `${item.title} is ready. Open My automations to use it.` });
    }
  }

  const title = existing ? `Set up again: ${item.title}` : `Install ${item.title}`;
  return (
    <Dialog open title={title} onClose={busy || view.kind === 'site' ? cancel : onClose} description={item.setupNote}>
      <Stepper kind={view.kind} />
      {view.kind === 'form' && (
        <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="o-form">
          {item.fields.length === 0 && <p className="once-muted">There is nothing to fill in.</p>}
          {item.fields.map((f) => (
            <Field key={f.key} field={f} value={values[f.key] ?? ''} error={errors[f.key]} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} />
          ))}
          {item.scheduled && <p className="once-muted o-small o-iconline"><OIcon name="bell" size={14} />Your browser may ask to show notifications, so alerts can reach you.</p>}
          <div className="once-dialog__footer">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary">{existing ? 'Run setup' : item.fields.length ? 'Install and set up' : 'Install'}</Button>
          </div>
        </form>
      )}

      {view.kind === 'progress' && (
        <div ref={progressRef} tabIndex={-1} role="group" aria-label="Setup progress" className="o-progress">
          <Button variant="ghost" size="sm" className="o-dialog-x" aria-label="Cancel setup" title="Cancel setup" onClick={cancel}><OIcon name="x" /></Button>
          <ol className="o-phases">
            {view.phases.map((p, i) => {
              const now = i === view.phases.length - 1;
              const icon = PHASE_ICON[p] ?? (now && p !== 'done' ? undefined : 'check');
              return (
                <li key={`${p}-${i}`} data-phase={p} aria-current={now ? 'step' : undefined}>
                  <span className="o-phase__marker" aria-hidden="true">{icon ? <OIcon name={icon} size={16} /> : <span className="o-spin" />}</span>
                  <span className="o-phase__state">{now ? 'Now' : 'Done'}</span> <span className="o-phase__text">{phaseText(p)}</span>
                </li>
              );
            })}
          </ol>
          <p className="once-sr-only" aria-live="polite">{view.phases.length ? phaseText(view.phases[view.phases.length - 1]!) : 'Starting'}</p>
          {view.consent && (
            <div className="o-consent" role="group" aria-labelledby="o-consent-h">
              <div className="o-consent__head">
                <h3 id="o-consent-h" ref={consentRef} tabIndex={-1}>Send this list to Gemini in the cloud?</h3>
                <span className="o-consent__chip" aria-hidden="true"><LevelTag level="L2" /></span>
              </div>
              <p className="o-consent__why"><strong>Why:</strong> {view.consent.reason}</p>
              <p className="o-consent__privacy"><OIcon name="shield" size={16} />This is exactly what will be sent. Nothing else from the page leaves your computer.</p>
              <SendPreview
                text={view.consent.preview}
                head={(n, chars) => (n === null ? `Exact text sent to Gemini in the cloud · ${chars} characters` : `Sent to Gemini in the cloud · ${n} lines`)}
              />
            </div>
          )}
          {view.consent && (
            <div className="once-dialog__footer o-consent__actions">
              <Button onClick={() => view.consent!.answer(false)}><span className="o-ico-l1"><OIcon name="laptop" /></span>Use Nano instead</Button>
              <Button variant="primary" onClick={() => view.consent!.answer(true)}>Allow</Button>
            </div>
          )}
        </div>
      )}

      {view.kind === 'site' && (
        <div className="o-result-view" role="group" aria-labelledby="o-site-h">
          <span className="o-bigmark" aria-hidden="true"><OIcon name="shield" size={24} /></span>
          <h3 id="o-site-h">Allow Once to read {view.host}</h3>
          <p>
            This page is on another site. The Once extension reads it in your own Chrome, only after you allow {view.host}.
            It only reads the page{item.id === 'price-drop' ? ' to find the price' : ''}; it never clicks, types or buys anything there.
          </p>
          <p className="once-muted o-small">
            {deps.sites?.prompt === 'chrome' ? 'Chrome asks you in its own prompt.' : 'Chrome opens a small Once window to ask.'} You can remove the site at any time in chrome://extensions.
          </p>
          <p role="status" className="o-small">{view.waiting ? `Waiting for your answer ${askWhere(deps.sites)}…` : view.message}</p>
          <div className="once-dialog__footer">
            <Button onClick={cancel}>Cancel</Button>
            <Button ref={siteRef} variant="primary" aria-disabled={view.waiting || undefined} onClick={() => void allowSite(view)}>
              {view.waiting && <span className="o-spin" aria-hidden="true" />}Allow Once to read {view.host}
            </Button>
          </div>
        </div>
      )}

      {view.kind === 'done' && (
        <div role="status" className="o-result-view">
          <span className="o-bigmark o-bigmark--ok" aria-hidden="true"><OIcon name="check" size={24} /></span>
          <p className="o-ok">{view.message}</p>
          {view.note && <p className="once-muted">{view.note}</p>}
          {perm && <p className="once-muted o-small">{PERM_TEXT[perm]}</p>}
          <div className="once-dialog__footer"><Button ref={doneRef} variant="primary" onClick={onClose}>Done</Button></div>
        </div>
      )}

      {view.kind === 'error' && (
        <div className="o-result-view">
          <span className="o-bigmark o-bigmark--error" aria-hidden="true"><OIcon name="alert" size={24} /></span>
          <p ref={errorRef} tabIndex={-1} className="o-error">{view.message}</p>
          <div className="once-dialog__footer">
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" onClick={() => setView({ kind: 'form' })}>Try again</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
