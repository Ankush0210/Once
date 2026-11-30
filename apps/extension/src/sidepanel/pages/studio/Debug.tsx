// Studio step debugger (card D11, LLD §11.9): step list with breakpoints, Step / Continue / Pause / Stop, a per-step
// panel, failure actions (re-locate with Nano or cloud, edit target, retry, skip), dry-run toggle and driver switch.
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { isActStep, type ImageRef, type Json } from '@once/spec';
import { Button, ConfirmDialog, Dialog, EmptyState, JsonEditor, LevelBadge, Screenshot, Toast } from '@once/ui';
import { setCreatorBindings, updateDraft, useDraft } from '../../state/studio-drafts';
import { useStudioShell } from '../../state/studio-shell';
import { DebugSession, type DebugEnv, type DebugView } from '../../state/studio-debug';
import type { Driver } from '../../state/studio-test-runner';
import { useStudioServices } from '../../state/studio-test-services';

interface Cfg { breakpoints: string[]; dryRun: boolean; driver: Driver }

const pretty = (v: unknown) => JSON.stringify(v, null, 2);

export function Debug({ draftId }: { draftId?: string }) {
  const params = useParams();
  const id = draftId ?? params.draftId ?? '';
  const s = useStudioServices();
  const { draft, bindings, loaded } = useDraft(id);
  const { consentAsk, confirm } = useStudioShell();

  const [cfg, setCfg] = useState<Cfg>({ breakpoints: [], dryRun: true, driver: 'dom' });
  const [inputsText, setInputsText] = useState<string | null>(null);
  const [session, setSession] = useState<DebugSession | null>(null);
  const [view, setView] = useState<DebugView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [warnDryRunOff, setWarnDryRunOff] = useState(false);
  const [editTarget, setEditTarget] = useState<{ key: string; text: string } | null>(null);
  const [shot, setShot] = useState<ImageRef | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recipe = draft?.recipe;

  // Inputs start from the first test case, else the input defaults.
  useEffect(() => {
    if (!recipe || inputsText !== null) return;
    const fromCase = draft?.testCases[0]?.inputs;
    const defaults = Object.fromEntries(recipe.inputs.map((i) => [i.key, i.default ?? (i.kind === 'list' ? [] : '')]));
    setInputsText(pretty({ ...defaults, ...fromCase }));
  }, [recipe, draft, inputsText]);

  useEffect(() => {
    if (!session) return;
    setView(session.get());
    return session.subscribe(() => setView(session.get()));
  }, [session]);

  const env: DebugEnv = useMemo(() => ({
    device: s.device, cloud: s.cloud, policy: s.policy, quota: s.quota, consent: { store: s.consentStore, ask: consentAsk },
    ...(s.tabs ? { tabs: s.tabs } : {}), ...(s.locate ? { locate: s.locate } : {}), ...(s.screens ? { screens: s.screens } : {}),
    ...(s.executors ? { executors: s.executors } : {}),
    allowLocalhost: s.allowLocalhost, ...(s.now ? { now: s.now } : {}),
    confirm,
    onBindings: (b) => setCreatorBindings(id, b),
    onRecipe: async (r) => { await updateDraft(id, (d) => ({ ...d, recipe: r })); },
  }), [s, consentAsk, confirm, id]);

  const status = view?.status ?? 'idle';
  const busy = status === 'running' || status === 'paused';

  const start = (stepping: boolean) => {
    if (!recipe || busy) return;
    let inputs: Record<string, Json>;
    try { inputs = JSON.parse(inputsText ?? '{}') as Record<string, Json>; } catch { setError('The run inputs are not valid JSON.'); return; }
    setError(null);
    const next = new DebugSession({ recipe, inputs, bindings, env: s.host ? { ...env, host: s.host(recipe.id, confirm) } : env, ...cfg });
    setSession(next);
    void next.start(stepping);
  };

  const toggleBreakpoint = (stepId: string) => {
    setCfg((c) => ({ ...c, breakpoints: c.breakpoints.includes(stepId) ? c.breakpoints.filter((b) => b !== stepId) : [...c.breakpoints, stepId] }));
    session?.toggleBreakpoint(stepId);
  };

  const setDryRun = (dryRun: boolean) => {
    setCfg((c) => ({ ...c, dryRun }));
    session?.setDryRun(dryRun);
  };

  const setDriver = (driver: Driver) => {
    setCfg((c) => ({ ...c, driver }));
    session?.setDriver(driver);
  };

  const openShot = async (sid: string) => setShot((await s.screens?.get(sid)) ?? null);

  if (!loaded) return <p role="status">Loading…</p>;
  if (!draft || !recipe) return <EmptyState title="Draft not found">It may have been deleted.</EmptyState>;

  const entries = view?.entries ?? [];
  const lastEntry = (stepId: string) => [...entries].reverse().find((e) => e.stepId === stepId);
  const sel = selected ?? view?.current?.stepId ?? null;
  const selEntryIndex = sel ? entries.map((e) => e.stepId).lastIndexOf(sel) : -1;
  const selEntry = selEntryIndex >= 0 ? entries[selEntryIndex] : undefined;
  const selShot = selEntryIndex >= 0 ? view?.screenshots[selEntryIndex] ?? selEntry?.screenshotId : undefined;
  const failure = status === 'failed' ? view?.failure : undefined;
  const failedTarget = failure ? failure.target ?? (() => { const st = recipe.steps[failure.index]; return st && isActStep(st) ? st.target : undefined; })() : undefined;

  return (
    <section aria-labelledby="debug-title">
      <h1 id="debug-title">Debug</h1>
      {!s.tabs && recipe.kind === 'act' && <p role="alert">The tab driver is not available in this build, so act steps cannot run here.</p>}
      {!cfg.dryRun && <p role="alert" className="once-tone-warn">Dry run is off: commit steps (buy, send, submit, delete) will really happen after you confirm each one.</p>}

      <div className="once-row" role="group" aria-label="Debugger controls">
        {!busy && <Button variant="primary" onClick={() => start(true)}>Step from start</Button>}
        {!busy && <Button onClick={() => start(false)}>Run to breakpoint</Button>}
        {status === 'paused' && <Button variant="primary" onClick={() => session?.step()}>Step</Button>}
        {status === 'paused' && <Button onClick={() => session?.continue()}>Continue</Button>}
        {status === 'running' && <Button onClick={() => session?.pause()}>Pause</Button>}
        {busy && <Button variant="danger" onClick={() => session?.stop()}>Stop</Button>}
      </div>

      <div className="once-row">
        <label className="once-check">
          <input type="checkbox" checked={cfg.dryRun} disabled={busy} onChange={(e) => (e.target.checked ? setDryRun(true) : setWarnDryRunOff(true))} />
          Dry run (commit steps are recorded, not performed)
        </label>
        <label>Driver{' '}
          <select value={cfg.driver} disabled={busy} onChange={(e) => setDriver(e.target.value as Driver)}>
            <option value="dom">DOM events</option>
            <option value="cdp">Chrome debugger</option>
          </select>
        </label>
      </div>

      <p role="status" data-testid="debug-status">
        {status === 'idle' && 'Not started.'}
        {status === 'running' && `Running ${view?.current?.stepId ?? ''}…`}
        {status === 'paused' && `Paused before ${view?.current?.stepId}.`}
        {status === 'failed' && `Stopped at ${failure?.stepId}: ${failure?.error.message}`}
        {status === 'done' && `Finished (${view?.result?.status}).`}
        {status === 'stopped' && 'Stopped.'}
      </p>
      {error && <Toast tone="danger" onDismiss={() => setError(null)}>{error}</Toast>}
      {view?.note && <p role="status" data-testid="debug-note">{view.note}</p>}

      {failure && (
        <div className="once-card" role="group" aria-label="Failed step actions">
          <div className="once-row">
            <Button onClick={() => void session?.relocate('L1')} disabled={!failedTarget}>Re-locate with Nano</Button>
            <Button onClick={() => void session?.relocate('L2')} disabled={!failedTarget}>Re-locate with cloud</Button>
            <Button onClick={() => failedTarget && setEditTarget({ key: failedTarget, text: recipe.targets?.[failedTarget]?.description ?? '' })} disabled={!failedTarget}>Edit target</Button>
            <Button variant="primary" onClick={() => void session?.retry()}>Retry</Button>
            <Button onClick={() => void session?.skip()}>Skip</Button>
          </div>
          {editTarget && (
            <form className="once-field" onSubmit={(e) => {
              e.preventDefault();
              void session?.editTarget(editTarget.key, editTarget.text).then((r) => (r.ok ? setEditTarget(null) : setError(r.error)));
            }}>
              <label htmlFor="debug-target-desc">Description of “{editTarget.key}”</label>
              <input id="debug-target-desc" value={editTarget.text} maxLength={160} onChange={(e) => setEditTarget({ ...editTarget, text: e.target.value })} />
              <div className="once-row"><Button type="submit" variant="primary">Save target</Button><Button onClick={() => setEditTarget(null)}>Cancel</Button></div>
            </form>
          )}
        </div>
      )}

      <div className="once-row" style={{ alignItems: 'flex-start' }}>
        <ol aria-label="Steps" className="once-debug-steps">
          {recipe.steps.map((st) => {
            const e = lastEntry(st.id);
            const here = view?.current?.stepId === st.id && busy;
            return (
              <li key={st.id} aria-current={here ? 'step' : undefined} data-step={st.id}>
                <input
                  type="checkbox" aria-label={`Break before ${st.id}`} checked={cfg.breakpoints.includes(st.id)}
                  onChange={() => toggleBreakpoint(st.id)}
                />
                <button type="button" className="once-btn once-btn--ghost once-btn--sm" onClick={() => setSelected(st.id)} aria-pressed={sel === st.id}>
                  {here ? '▶ ' : ''}{st.id} · {st.kind}
                </button>
                {e && <LevelBadge level={e.level} />}
              </li>
            );
          })}
        </ol>

        {sel && (
          <div className="once-card" aria-label={`Step ${sel}`} role="region">
            <h3>{sel}</h3>
            {!selEntry ? <p className="once-muted">This step has not run yet.</p> : (
              <>
                <p><LevelBadge level={selEntry.level} /> {selEntry.reason}</p>
                {selEntry.located && <p>Located “{selEntry.located.name}” ({selEntry.located.level}, score {selEntry.located.score.toFixed(2)})</p>}
                {selEntry.sentPreview && <><p>Sent to cloud:</p><pre className="once-preview">{selEntry.sentPreview}</pre></>}
                {selEntry.inputChars !== undefined && <p className="once-muted">Input: {selEntry.inputChars} characters</p>}
                {view?.values[sel] !== undefined && <JsonEditor label="Output" value={pretty(view.values[sel])} onChange={() => {}} readOnly rows={6} />}
                {selShot && <Button size="sm" onClick={() => void openShot(selShot)}>Screenshot</Button>}
                <details><summary>Ledger entry</summary><pre>{pretty(selEntry)}</pre></details>
              </>
            )}
          </div>
        )}
      </div>

      {inputsText !== null && (
        <details>
          <summary>Run inputs</summary>
          <JsonEditor label="Run inputs (JSON)" value={inputsText} onChange={(t) => setInputsText(t)} rows={6} />
        </details>
      )}

      <ConfirmDialog
        open={warnDryRunOff} title="Turn off dry run?" confirmLabel="Turn off dry run" cancelLabel="Keep dry run"
        onConfirm={() => { setWarnDryRunOff(false); setDryRun(false); }} onCancel={() => setWarnDryRunOff(false)}
      >
        Commit steps will really happen on the page: orders placed, messages sent, forms submitted. Each one still asks you first.
      </ConfirmDialog>

      <Dialog open={shot !== null} title="Screenshot" onClose={() => setShot(null)} footer={<Button onClick={() => setShot(null)}>Close</Button>}>
        {shot && <Screenshot image={shot} alt="The page after this step" />}
      </Dialog>
    </section>
  );
}
