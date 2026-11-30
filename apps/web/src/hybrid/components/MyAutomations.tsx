// Installed automations: status, next-run countdown, controls, settings and each one's own activity.
import { Button, Card, ConfirmDialog, EmptyState } from '@once/ui';
import { useId, useRef, useState } from 'react';
import type { Json } from '@once/spec';
import { catalogItem, parseFields, validateFields } from '../catalog';
import { itemFor } from '../items';
import { needsSetup as setupPending, type RunOutcome } from '../runs';
import { countdown } from '../scheduler';
import { askWhere, type SiteAccess } from '../site-bridge';
import type { RunDeps } from '../configure-price';
import type { CardFlag } from '../platform/types';
import type { Install, InstallState, LedgerEntry } from '../storage';
import { CustomTag, Field, fmtMs, fmtTime, focusFirstInvalid, LevelTag, SimTag, StatusChip, type StatusTone } from './bits';
import { OIcon, type OIconName } from './icons';
import { ManualRun } from './ManualRun';
import { watchInfo, type WatchInfo } from '../watch-info';

/** When the person changed the check interval from the store's default, say so, so the two never look inconsistent. */
function everyNote(inst: Install): string {
  const def = catalogItem(inst.catalogId)?.fields.find((f) => f.key === 'every')?.default;
  return def !== undefined && Number(inst.fields.every) !== Number(def) ? ` (you set this · default ${String(def)})` : '';
}

export interface ScheduleInfo { nextAt: number | null; running: boolean }
/** A page on a site the person has not allowed the Once extension to read. */
export interface SiteNeed { url: string; host: string; asking?: boolean }
export type NotifyPermission = NotificationPermission | 'unsupported';

export interface MyAutomationsProps {
  installs: Install[];
  ledger: LedgerEntry[];
  schedules: Record<string, ScheduleInfo>;
  now: number;
  nanoReady: boolean;
  notifyPerm: NotifyPermission;
  /** Alerts so far that could show only in this tab; the notice about notifications waits for the first. */
  tabOnlyAlerts?: number;
  onBrowse: () => void;
  onRunNow: (id: string) => void;
  onPause: (id: string, paused: boolean) => void;
  onRemove: (id: string) => void;
  onSave: (id: string, patch: Partial<Install>) => void;
  onSetup: (inst: Install) => void;
  onManual: (id: string, text: string) => Promise<{ entry: LedgerEntry; output?: Json }>;
  /** For an item's own run panel (ItemModule.Run): its deps, and where its outcome is recorded. */
  runDeps: RunDeps;
  onRecord: (id: string, o: RunOutcome) => void;
  /** Shows exactly what would be sent to the cloud; true on Allow. For a card's own run (ItemModule.Card). */
  confirmCloud?: RunDeps['confirmCloud'];
  onAskNotify: () => void;
  siteNeeds?: Record<string, SiteNeed>;
  /** Opens the extension's "Allow Once to read <host>?" window (a click, as Chrome needs). */
  onAllowSite?: (id: string) => void;
  /** Where the schedule runs, when not in this tab (the extension: in the background). */
  scheduleNote?: string;
  /** Notes from the place it runs, by install id (the extension: "Needs your OK"). */
  flags?: Record<string, CardFlag>;
}

export function MyAutomations(p: MyAutomationsProps) {
  if (p.installs.length === 0) {
    return (
      <div className="o-empty">
        <EmptyState title="Nothing installed yet" action={<Button variant="primary" onClick={p.onBrowse}>Browse the store</Button>}>Install an automation from the store to see it here.</EmptyState>
      </div>
    );
  }
  return (
    <div className="o-stack">
      <div className="o-strip">
        <p className="o-strip__row"><span className="o-strip__k">{p.scheduleNote ? 'Schedule' : 'Demo schedule'}<span className="once-sr-only">:</span></span> <span className="o-strip__text">{p.scheduleNote ?? 'runs while this tab is open. In the extension it runs in the background.'}</span></p>
        <NotifyLine {...p} />
      </div>
      <ScheduleBoard {...p} />
      {p.installs.map((inst) => (
        <InstalledCard key={inst.id} {...p} inst={inst} entries={p.ledger.filter((e) => e.installId === inst.id)} schedule={p.schedules[inst.id]} />
      ))}
    </div>
  );
}

/**
 * Visible mm:ss; screen readers get the rounded minutes as plain text when they read the card. No live region:
 * only run results are announced, not the clock.
 */
function Countdown({ ms }: { ms: number }) {
  const mins = Math.ceil(ms / 60_000);
  return (
    <>
      <span aria-hidden="true" className="o-countdown">{countdown(ms)}</span>
      <span className="once-sr-only">{mins <= 1 ? 'less than a minute' : `about ${mins} minutes`}</span>
    </>
  );
}

const NOTIFY_NOTE: Record<Exclude<NotifyPermission, 'granted'>, [string, string]> = {
  default: ['Notifications off', 'Alerts show only in this tab until you allow desktop notifications.'],
  denied: ['Notifications blocked', 'Alerts show only in this tab. To change this, allow notifications for this site in your browser settings.'],
  unsupported: ['No notifications', 'This browser has no desktop notifications, so alerts show only in this tab.'],
};

/**
 * One line in the strip, said once for the page and only after an alert has had to show in this tab. Dismissing it
 * hides it for this visit and moves focus to the section heading, since the line (and its button) leave the page.
 */
function NotifyLine({ installs, notifyPerm, tabOnlyAlerts = 0, onAskNotify }: MyAutomationsProps) {
  const [dismissed, setDismissed] = useState(false);
  const scheduled = installs.some((i) => i.catalogId !== 'custom' && catalogItem(i.catalogId)?.scheduled);
  if (!scheduled || notifyPerm === 'granted' || dismissed || tabOnlyAlerts === 0) return null;
  const [k, text] = NOTIFY_NOTE[notifyPerm];
  return (
    <div className="o-strip__row o-strip__row--notify">
      <span className="o-strip__k">{k}</span>
      <span className="o-strip__text">{text}</span>
      {notifyPerm === 'default' && <Button size="sm" onClick={onAskNotify}>Allow desktop notifications</Button>}
      <Button
        size="sm" variant="ghost" className="o-strip__x" aria-label="Dismiss notification notice" title="Dismiss"
        onClick={() => { setDismissed(true); setTimeout(() => document.getElementById('o-h-mine')?.focus(), 0); }}
      ><OIcon name="x" /></Button>
    </div>
  );
}

type Status = 'Needs setup' | 'Paused' | 'Running now' | 'Active' | 'Ready';
const STATUS_LOOK: Record<Status, { tone: StatusTone; icon: OIconName | 'dot' | 'spin' }> = {
  'Needs setup': { tone: 'warn', icon: 'alert' },
  Paused: { tone: 'neutral', icon: 'pause' },
  'Running now': { tone: 'brand', icon: 'spin' },
  Active: { tone: 'success', icon: 'dot' },
  Ready: { tone: 'success', icon: 'dot' },
};

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function statusOf(inst: Install, schedule: ScheduleInfo | undefined): Status {
  const scheduled = inst.catalogId !== 'custom' && !!catalogItem(inst.catalogId)?.scheduled;
  if (setupPending(inst)) return 'Needs setup';
  if (inst.paused) return 'Paused';
  if (schedule?.running) return 'Running now';
  return scheduled ? 'Active' : 'Ready';
}

/** Moves to an automation's card: its heading takes focus (it has tabIndex -1), so keyboard users land there too. */
function goToCard(id: string) {
  const h = document.querySelector<HTMLElement>(`[data-install-heading="${CSS.escape(id)}"]`);
  h?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  h?.focus({ preventScroll: true });
}

/** One table of every scheduled automation: what it watches, where, when it alerts, what it last read and when it runs next. */
function ScheduleBoard({ installs, ledger, schedules, now }: MyAutomationsProps) {
  const rows = installs.filter((i) => i.catalogId !== 'custom' && catalogItem(i.catalogId)?.scheduled);
  if (rows.length === 0) return null;
  return (
    <section className="o-board" aria-labelledby="o-board-h">
      <h3 id="o-board-h" className="o-board__h">Your schedules <span className="o-board__n">{rows.length}</span></h3>
      <div className="o-board__scroll">
        <table className="o-board__t">
          <thead>
            <tr><th scope="col">Watching</th><th scope="col">Site</th><th scope="col">Alert when</th><th scope="col">Last read</th><th scope="col">Every</th><th scope="col">Next check</th><th scope="col">Status</th></tr>
          </thead>
          <tbody>
            {rows.map((inst) => {
              const info = watchInfo(inst, ledger.filter((e) => e.installId === inst.id));
              const own = itemFor(inst.catalogId)?.board?.(inst);
              const sched = schedules[inst.id];
              const status = statusOf(inst, sched);
              const look = STATUS_LOOK[status];
              const next = status === 'Active' && sched?.nextAt ? countdown(Math.max(0, sched.nextAt - now)) : '—';
              return (
                <tr key={inst.id}>
                  <th scope="row">
                    <button type="button" className="o-board__name" onClick={() => goToCard(inst.id)} title={info.name}>{info.name}</button>
                    <span className="o-board__kind">{inst.title}</span>
                  </th>
                  <td className="o-board__host">{info.host || '—'}</td>
                  {/* An item's own cells are words, not one number: they may wrap. */}
                  <td className={own ? undefined : 'o-board__num'}>{own?.when ?? (info.target ? `below ${info.target}` : '—')}</td>
                  <td className={own ? undefined : 'o-board__num'}>
                    {own ? own.last ?? '—' : info.now ?? '—'}
                    {info.gap && <span className={info.under ? 'o-board__gap o-board__gap--under' : 'o-board__gap'}>{info.gap}</span>}
                  </td>
                  <td className="o-board__num">{String(inst.fields.every)} min</td>
                  <td className="o-board__num"><span aria-hidden="true">{next}</span><span className="once-sr-only">{next === '—' ? 'not scheduled' : `in ${next}`}</span></td>
                  <td><StatusChip tone={look.tone} icon={look.icon}>{status}</StatusChip></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** "₹700 · now ₹659 · ₹41 under your price" for a price alert. */
function PriceLine({ info }: { info: WatchInfo }) {
  if (!info.target) return null;
  return (
    <p className="o-inst__watch">
      <span>Alert below <strong>{info.target}</strong></span>
      {info.now && <span>Now <strong>{info.now}</strong></span>}
      {info.gap && <span className={info.under ? 'o-inst__gap o-inst__gap--under' : 'o-inst__gap'}>{info.gap}</span>}
    </p>
  );
}

type CardProps = MyAutomationsProps & { inst: Install; entries: LedgerEntry[]; schedule: ScheduleInfo | undefined };

function InstalledCard({ inst, entries, schedule, now, nanoReady, onRunNow, onPause, onRemove, onSave, onSetup, onManual, runDeps, onRecord, confirmCloud, siteNeeds, onAllowSite, flags }: CardProps) {
  const flag = flags?.[inst.id];
  const info = watchInfo(inst, entries);
  /** Cards with a page are named after it; the automation's own name moves to the line above. */
  const heading = info.url ? info.name : inst.title;
  const site = siteNeeds?.[inst.id];
  const item = inst.catalogId === 'custom' ? undefined : catalogItem(inst.catalogId);
  const scheduled = item?.scheduled ?? false;
  const needsSetup = setupPending(inst);
  const own = itemFor(inst.catalogId);
  const ItemCard = own?.Card;
  const [settings, setSettings] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const settingsId = useId();
  const last = inst.state.last;
  const running = !!schedule?.running;

  const status = statusOf(inst, schedule);
  const look = STATUS_LOOK[status];
  const showCountdown = scheduled && !inst.paused && !needsSetup && !!schedule?.nextAt && !running;
  const settingsButton = (
    <Button aria-expanded={settings} aria-controls={settingsId} onClick={() => setSettings((s) => !s)}><OIcon name="sliders" />Settings</Button>
  );
  const removeButton = <Button variant="ghost" className="o-remove" onClick={() => setConfirmRemove(true)}><OIcon name="trash" />Remove</Button>;
  return (
    <Card className={scheduled ? 'o-inst' : 'o-inst o-inst--solo'}>
      <div className="o-inst__main">
        {info.url && (
          <p className="o-inst__kicker">
            <span>{inst.title}</span>
            {info.host && <span aria-hidden="true"> · </span>}
            {info.host && <a href={info.url} target="_blank" rel="noopener noreferrer" className="o-inst__host">{info.host}<span className="once-sr-only"> (opens the page in a new tab)</span><OIcon name="external" size={12} /></a>}
          </p>
        )}
        <div className="o-inst__head">
          <h3 className="once-card__title"><span tabIndex={-1} data-install-heading={inst.id} title={heading}>{heading}</span></h3>
          <span className="o-inst__chips">
            <StatusChip tone={look.tone} icon={look.icon}>{status}</StatusChip>
            {flag && <StatusChip tone={flag.tone} icon={flag.tone === 'warn' ? 'alert' : 'info'}>{flag.text}</StatusChip>}
            {inst.allowCloud && <StatusChip tone="cloud" icon="cloud">Cloud help on</StatusChip>}
            {inst.catalogId === 'custom' && <CustomTag />}
            {inst.listing && <span className="o-kind">From the store · by {inst.listing.authorName}</span>}
          </span>
        </div>
        <PriceLine info={info} />
        {ItemCard && <ItemCard inst={inst} entries={entries} deps={confirmCloud ? { ...runDeps, confirmCloud } : runDeps} record={(o) => onRecord(inst.id, o)} />}
        {scheduled && (
          <p className="o-inst__meta">
            Checks every {String(inst.fields.every)} min{everyNote(inst)}
            {inst.state.binding?.read === 'render' && ' · reads the page in a background tab of your Chrome'}
          </p>
        )}

        <div className="o-last" aria-live="polite">
          {last ? (
            <p>
              <span className="o-last__when">Last run {fmtTime(last.at)}</span> <LevelTag level={last.level} size="sm" />{' '}
              <span className={last.ok ? 'o-last__result' : 'o-last__result o-error'}>{!last.ok && <OIcon name="alert" size={14} />}{last.result}</span>
            </p>
          ) : <p className="once-muted o-last__none">No runs yet.</p>}
        </div>
      </div>

      {scheduled && (
        <div className="o-next">
          {showCountdown ? (
            <p className="o-next__inner"><span className="o-next__label">Next check in </span><Countdown ms={schedule!.nextAt! - now} /></p>
          ) : (
            <p className="o-next__inner" aria-hidden="true"><span className="o-next__label">Next check in</span><span className="o-countdown o-countdown--none">—</span></p>
          )}
        </div>
      )}

      {scheduled ? (
        <div className="o-actions" role="group" aria-label={`${heading} actions`}>
          {/* aria-disabled, not disabled: the button keeps focus while its run is in progress. */}
          <Button
            className="o-act-run" aria-disabled={running || undefined} disabled={needsSetup}
            onClick={() => { if (!running) onRunNow(inst.id); }}
          >
            {running ? <span className="o-spin" aria-hidden="true" /> : <OIcon name="play" />}
            {running ? 'Running…' : 'Run now'}
          </Button>
          <Button onClick={() => onPause(inst.id, !inst.paused)} disabled={needsSetup}><OIcon name={inst.paused ? 'play' : 'pause'} />{inst.paused ? 'Resume' : 'Pause'}</Button>
          {settingsButton}
          {removeButton}
        </div>
      ) : (
        <>
          {inst.catalogId === 'polite-reply' && (
            <p className="o-small o-tone">
              Tone: <strong>{cap(String(inst.fields.tone ?? 'friendly'))}</strong>{' '}
              <Button size="sm" variant="ghost" aria-controls={settingsId} aria-expanded={settings} onClick={() => setSettings(true)}>Change tone</Button>
            </p>
          )}
          {/* A photo may still reach the cloud with consent while Nano is not ready, so an own panel is not disabled. */}
          {own?.Run ? (
            <own.Run inst={inst} deps={runDeps} record={(o) => onRecord(inst.id, o)} actions={<>{settingsButton}{removeButton}</>} />
          ) : item?.kind === 'act' ? (
            // The extension's side panel runs act items (the card's own button opens it), so there is no text to paste.
            <div className="o-actions o-actions--solo" role="group" aria-label={`${heading} actions`}>{settingsButton}{removeButton}</div>
          ) : (
            <ManualRun
              inst={inst} run={(t) => onManual(inst.id, t)} disabled={manualBlock(inst, nanoReady)}
              actions={<>{settingsButton}{removeButton}</>}
            />
          )}
        </>
      )}

      {needsSetup && (
        <p className="o-note o-note--warn"><OIcon name="alert" />Setup has not finished. <Button size="sm" onClick={() => onSetup(inst)}>Run setup</Button></p>
      )}

      {site && (
        <p className="o-note o-note--warn">
          <OIcon name="shield" />Once needs your OK to read {site.host} before it can check this page.{' '}
          <Button size="sm" aria-disabled={site.asking || undefined} onClick={() => { if (!site.asking) onAllowSite?.(inst.id); }}>
            {site.asking ? `Waiting for your answer ${askWhere((runDeps as RunDeps & { sites?: SiteAccess }).sites)}…` : `Allow Once to read ${site.host}`}
          </Button>
        </p>
      )}

      {settings && <Settings id={settingsId} inst={inst} onSave={(patch) => onSave(inst.id, patch)} onSetup={() => onSetup(inst)} />}

      <details className="o-activity">
        <summary><span>Activity · {entries.length}<span className="once-sr-only"> runs</span></span><OIcon name="chevron-down" /></summary>
        {entries.length === 0 ? <p className="once-muted">No activity yet.</p> : (
          <ul>
            {entries.slice(-10).reverse().map((e) => (
              <li key={e.id}>
                <span className="o-activity__time">{fmtTime(e.at)}</span> <span className="o-activity__lv"><LevelTag level={e.level} size="sm" />{e.simulated && <SimTag />}</span>{' '}
                <span className="o-activity__text">
                  <strong>{e.step}</strong> {e.ok ? '' : '(failed) '}{e.result}
                  <span className="once-muted o-small"> · {e.simulated ? 'not timed' : fmtMs(e.ms)} · {e.reason}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </details>

      <ConfirmDialog open={confirmRemove} title={`Remove ${heading}?`} confirmLabel="Remove" onCancel={() => setConfirmRemove(false)} onConfirm={() => { setConfirmRemove(false); onRemove(inst.id); }}>
        <p>Its schedule and saved setup are deleted. Its past activity stays in the Activity tab.</p>
      </ConfirmDialog>
    </Card>
  );
}

/**
 * Why the shared text box can't run yet, if it can't. An item with its own consented cloud fallback may run while
 * Nano is not ready, but only with cloud help on: otherwise the run could only stop.
 */
function manualBlock(inst: Install, nanoReady: boolean): string | undefined {
  if (nanoReady) return undefined;
  if (!itemFor(inst.catalogId)?.cloudFallback) return 'Gemini Nano is not ready (see the status bar).';
  return inst.allowCloud ? undefined : 'Gemini Nano is not ready (see the status bar). To let the cloud help instead, turn on Allow cloud help in Settings.';
}

/** What a new page address throws away: whatever was learned from the old page. */
function forNewPage(inst: Install): { state: InstallState; message: string } {
  const { binding: _b, snapshot: _s, last: _l, belowNotified: _n, data: _d, ...rest } = inst.state;
  // Some items keep what setup learned in the dropped state, so they wait for setup instead of checking.
  const message = inst.catalogId === 'price-drop'
    ? 'Saved. The page changed, so run setup again to find its price.'
    : setupPending({ ...inst, state: rest })
      ? 'Saved. The page changed, so run setup again before the next check.'
      : 'Saved. The page changed, so the next check takes a new first look and does not compare it with the old page.';
  return { state: rest, message };
}

function Settings({ id, inst, onSave, onSetup }: { id: string; inst: Install; onSave: (p: Partial<Install>) => void; onSetup: () => void }) {
  const item = inst.catalogId === 'custom' ? undefined : catalogItem(inst.catalogId);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries((item?.fields ?? []).map((f) => [f.key, String(inst.fields[f.key] ?? f.default ?? '')])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [allowCloud, setAllowCloud] = useState(inst.allowCloud);
  const [saved, setSaved] = useState<string>();
  const ref = useRef<HTMLElement>(null);
  const cloudId = useId();

  function save() {
    const errs = item ? validateFields(item, values) : {};
    setErrors(errs);
    if (Object.keys(errs).length) { setSaved(undefined); focusFirstInvalid(ref); return; }
    const fields = item ? parseFields(item, values) : inst.fields;
    const urlChanged = 'url' in fields && fields.url !== inst.fields.url;
    if (urlChanged) {
      const fresh = forNewPage(inst);
      onSave({ fields, allowCloud, state: fresh.state, configRev: (inst.configRev ?? 0) + 1 });
      setSaved(fresh.message);
    } else {
      onSave({ fields, allowCloud });
      setSaved('Saved.');
    }
  }

  return (
    <section ref={ref} id={id} className="o-settings" aria-label={`${inst.title} settings`}>
      {item?.fields.map((f) => (
        <Field key={f.key} field={f} value={values[f.key] ?? ''} error={errors[f.key]} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} />
      ))}
      <div className="once-check o-settings__wide">
        <input id={cloudId} type="checkbox" checked={allowCloud} onChange={(e) => setAllowCloud(e.target.checked)} aria-describedby={`${cloudId}-d`} />
        <label htmlFor={cloudId} className="o-cloudlabel"><OIcon name="cloud" />Allow cloud help</label>
      </div>
      <p id={`${cloudId}-d`} className="once-muted o-small o-settings__wide">
        Off: runs never leave this device; if Gemini Nano can&apos;t help, the run stops and says why. On: cloud AI may help when Nano can&apos;t, and the Activity tab shows exactly what was sent.
      </p>
      <div className="once-row o-settings__wide">
        <Button variant="primary" onClick={save}>Save settings</Button>
        {item?.scheduled && <Button onClick={onSetup}>Run setup again</Button>}
      </div>
      <p role="status" className="o-small o-settings__wide">{saved}</p>
    </section>
  );
}
