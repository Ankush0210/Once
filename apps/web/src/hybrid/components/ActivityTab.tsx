// The ledger: every run across automations, with level, reason, and exactly what left the device.
import { Button, ConfirmDialog, EmptyState } from '@once/ui';
import { useId, useMemo, useState } from 'react';
import { summarizeLedger, type LedgerEntry, type LedgerLevel } from '../storage';
import { CustomTag, fmtMs, fmtTime, LevelTag, LEVEL_TEXT, SimTag } from './bits';
import { OIcon } from './icons';
import { LEVEL_ICON } from './look';
import { SentCalls, splitSent } from './SentCalls';

const LEVELS = ['L0', 'L1', 'L2'] as const;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Runs per level: each ledger entry counts once, at the highest level it used (the same count as the "runs" tile). */
function runsByLevel(ledger: LedgerEntry[]): Record<LedgerLevel, number> {
  const n = { L0: 0, L1: 0, L2: 0 };
  for (const e of ledger) n[e.level]++;
  return n;
}

/** Model calls, kept apart from the run counts: one run can make more than one call (a build plans, then drafts). */
function callsLine(ledger: LedgerEntry[], nano: number, cloud: number): string {
  const multi = ledger.filter((e) => e.calls.L2 > 1);
  const why = multi.length === 1 ? ` (one ${multi[0]!.step} used ${multi[0]!.calls.L2})` : multi.length > 1 ? ` (${multi.length} runs used more than one)` : '';
  return `Model calls: ${nano} on device · ${cloud} to the cloud${why}`;
}

/** Share of runs per level as one full-width bar; the stat line above carries the same numbers in words. */
function ShareBar({ n, total }: { n: Record<LedgerLevel, number>; total: number }) {
  return (
    <div className="o-share">
      <div className="o-share__bar" aria-hidden="true">
        {LEVELS.filter((l) => n[l] > 0).map((l) => <span key={l} className={`o-share__seg o-share__seg--${l.toLowerCase()}`} style={{ flexGrow: n[l] }} />)}
      </div>
      <p className="o-share__legend">
        <span className="o-share__label">Runs by level · {plural(total, 'run', 'runs')}</span>
        {LEVELS.map((l) => (
          <span key={l} className={`o-share__item o-share__item--${l.toLowerCase()}`}>
            <OIcon name={LEVEL_ICON[l]} size={12} />{LEVEL_TEXT[l]} <strong>{n[l]}</strong>
          </span>
        ))}
      </p>
    </div>
  );
}

export interface ActivityTabProps {
  ledger: LedgerEntry[];
  /** Install ids of automations built on the Create tab ("create" itself is the Create tab's own runs). */
  customIds?: ReadonlySet<string>;
  onClear: () => void;
}

export function ActivityTab({ ledger, customIds, onClear }: ActivityTabProps) {
  const [leftOnly, setLeftOnly] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const filterId = useId();
  const s = useMemo(() => summarizeLedger(ledger), [ledger]);
  const byLevel = useMemo(() => runsByLevel(ledger), [ledger]);
  const rows = useMemo(() => (leftOnly ? ledger.filter((e) => e.sent !== undefined) : ledger).slice().reverse(), [ledger, leftOnly]);
  const isCustom = (e: LedgerEntry) => e.installId === 'create' || !!customIds?.has(e.installId);

  return (
    <div className="o-stack">
      {/* Four figures, one unit: runs, each counted once at the level it used, so they add up to the total. */}
      <p className="o-statline">
        <span className="o-statline__n"><strong>{s.runs}</strong> runs</span>
        <span className="o-statline__n o-statline__n--l0"><strong>{byLevel.L0}</strong> no model</span>
        <span className="o-statline__n o-statline__n--l1"><strong>{byLevel.L1}</strong> on device</span>
        <span className="o-statline__n o-statline__n--l2"><strong>{byLevel.L2}</strong> cloud</span>
      </p>
      {s.simulated > 0 && (
        <p className="o-strip o-strip--sim"><span className="o-strip__k">Dev fixture</span><span>{plural(s.simulated, 'run', 'runs')} with a model call {s.simulated === 1 ? 'is' : 'are'} simulated: the answer was scripted, no model ran, and the time is not a model&apos;s. Each is tagged SIMULATED and has no time.</span></p>
      )}
      {ledger.length > 0 && <ShareBar n={byLevel} total={ledger.length} />}
      {ledger.length > 0 && <p className="o-callsline">{callsLine(ledger, s.nanoCalls, s.cloudCalls)}</p>}
      <div className="once-row o-spread o-filterrow">
        <div className="once-check o-filter">
          <input id={filterId} type="checkbox" checked={leftOnly} onChange={(e) => setLeftOnly(e.target.checked)} />
          <label htmlFor={filterId}><OIcon name="cloud" />Sent to the cloud <span className="o-label-note">(show only runs that sent something to Gemini in the cloud)</span></label>
        </div>
        {ledger.length > 0 && <Button size="sm" variant="ghost" onClick={() => setConfirmClear(true)}><OIcon name="trash" />Clear activity</Button>}
      </div>
      {rows.length === 0 ? (
        <div className="o-empty">
          <EmptyState title={leftOnly ? 'Nothing sent to the cloud' : 'No activity yet'}>
            {leftOnly ? 'No run has sent anything to Gemini in the cloud.' : 'Runs from all your automations show up here.'}
          </EmptyState>
          {leftOnly && <LevelTag level="L1" />}
        </div>
      ) : (
        <div className="o-table-wrap" tabIndex={0} role="region" aria-label="Activity table">
          {/* Explicit roles: on phones the rows are restyled as cards, which would otherwise drop the table semantics. */}
          <table className="o-table o-table--cards" role="table">
            <caption className="once-sr-only">Activity, newest first</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Time</th><th scope="col" role="columnheader">Automation</th>
                <th scope="col" role="columnheader">Step</th><th scope="col" role="columnheader">Level</th>
                <th scope="col" role="columnheader">Took</th><th scope="col" role="columnheader">Result</th>
                <th scope="col" role="columnheader">Why</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map((e) => (
                <tr key={e.id} role="row" className={e.ok ? '' : 'o-row--fail'}>
                  <td role="cell" className="o-td-time">{fmtTime(e.at)}</td>
                  <td role="cell" className="o-td-name">{e.automation}{isCustom(e) && <> <CustomTag /></>}</td>
                  <td role="cell" className="o-td-step"><span className="o-steppill">{e.step}</span></td>
                  <td role="cell" className="o-td-level"><LevelTag level={e.level} size="sm" />{e.simulated && <> <SimTag /></>}</td>
                  <td role="cell" className="o-td-num o-td-took">{e.simulated ? <span className="o-took--sim" title="Not timed: no model ran">—</span> : fmtMs(e.ms)}</td>
                  <td role="cell" className="o-td-result">{e.ok ? '' : <strong className="o-failed"><OIcon name="alert" size={14} />Failed: </strong>}{e.result}</td>
                  <td role="cell" className="o-td-why">
                    {e.reason}
                    {e.sent !== undefined && (
                      <details className="o-sent">
                        <summary><OIcon name="cloud" />What was sent to Gemini in the cloud</summary>
                        {e.calls.L2 > 1 ? <SentCalls parts={splitSent(e.sent, e.calls.L2)} step={e.step} /> : <pre className="once-preview">{e.sent}</pre>}
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="o-footnote">Kept in this browser only: the newest 300 runs.</p>
      <ConfirmDialog
        open={confirmClear} title="Clear all activity?" confirmLabel="Clear activity"
        onCancel={() => setConfirmClear(false)} onConfirm={() => { setConfirmClear(false); onClear(); }}
      >
        <p>All {ledger.length} entries are deleted from this browser, including the record of what was sent to the cloud. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}
