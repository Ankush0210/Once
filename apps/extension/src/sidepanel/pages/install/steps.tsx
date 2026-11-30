// Pieces of the install flow that the Library reuses: the inputs form, configure with per-binding progress, and a
// run (dry run or run now) followed live from the ledger.
import { useEffect, useRef, useState } from 'react';
import { SKIP_LABEL } from '@once/configure';
import type { Binding, BindingDef, InputDef, Json, Recipe } from '@once/spec';
import { Button, LevelBadge } from '@once/ui';
import type { LedgerEntry, RunResultMsg } from '../../../shared/messages';
import type { BoundConfigurer, RunOpts, RunStarter } from '../../state/services';
import { watchRun } from '../activity/run-watch';
import type { RawInputs } from './install-flow';
import '../library/lib.css';

// ---- Inputs -----------------------------------------------------------------------------------------

export function InputsForm({ defs, values, errors = {}, onChange, idPrefix = 'in' }: {
  defs: InputDef[];
  values: RawInputs;
  errors?: Record<string, string>;
  onChange: (key: string, value: string) => void;
  idPrefix?: string;
}) {
  if (!defs.length) return <p className="once-muted">No settings needed.</p>;
  return (
    <div className="lib-form">
      {defs.map((d) => {
        const id = `${idPrefix}-${d.key}`;
        const error = errors[d.key];
        const hint = d.kind === 'list' ? 'One per line.' : undefined;
        const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
        const common = {
          id, name: d.key, value: values[d.key] ?? '', required: d.required, 'aria-invalid': error ? true : undefined, 'aria-describedby': described,
        };
        const set = (e: { target: { value: string } }) => onChange(d.key, e.target.value);
        return (
          <div className="once-field" key={d.key}>
            <label htmlFor={id}>{d.label}{d.required ? '' : ' (optional)'}</label>
            {d.kind === 'select' ? (
              <select {...common} onChange={set}>
                <option value="">Choose…</option>
                {d.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : d.kind === 'longtext' || d.kind === 'list' ? (
              <textarea {...common} rows={d.kind === 'list' ? 4 : 5} onChange={set} />
            ) : (
              <input {...common} type={d.kind === 'url' ? 'url' : d.kind === 'number' ? 'number' : 'text'} onChange={set} />
            )}
            {hint && <span id={`${id}-hint`} className="once-field__hint">{hint}</span>}
            {error && <span id={`${id}-error`} className="once-field__error">{error}</span>}
          </div>
        );
      })}
    </div>
  );
}

// ---- Configure --------------------------------------------------------------------------------------

type Row =
  | { status: 'waiting' | 'running' | 'skipped' }
  | { status: 'ok'; binding: Binding }
  | { status: 'issue'; messages: string[] };

/** Configures one binding at a time (a recipe with only that binding), so each shows its own progress and issue. */
async function configureOne(configurer: BoundConfigurer | null, reason: string, recipe: Recipe, def: BindingDef, inputs: Record<string, Json>): Promise<Row> {
  if (!configurer) return { status: 'issue', messages: [reason] };
  try {
    const r = await configurer.configure({ ...recipe, setup: { bindings: [def] } }, inputs);
    if (!r.ok) return { status: 'issue', messages: r.error.length ? r.error.map((i) => i.message) : ['Setup did not finish.'] };
    const b = r.value[def.id];
    return b ? { status: 'ok', binding: b } : { status: 'issue', messages: ['Setup did not return anything for this part.'] };
  } catch (e) {
    return { status: 'issue', messages: [e instanceof Error ? e.message : String(e)] };
  }
}

export function ConfigureStep({ recipe, inputs, configurer, reason, onDone, doneLabel = 'Continue' }: {
  recipe: Recipe;
  inputs: Record<string, Json>;
  configurer: BoundConfigurer | null;
  reason?: string;
  onDone: (bindings: Record<string, Binding>, skipped: string[]) => void;
  doneLabel?: string;
}) {
  const defs = recipe.setup?.bindings ?? [];
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(defs.map((d) => [d.id, { status: 'waiting' } as Row])));
  const mounted = useRef(false);
  const started = useRef(false);
  const why = reason ?? 'Setup is not available in this build.';

  const run = async (def: BindingDef) => {
    setRows((r) => ({ ...r, [def.id]: { status: 'running' } }));
    const row = await configureOne(configurer, why, recipe, def, inputs);
    if (mounted.current) setRows((r) => ({ ...r, [def.id]: row }));
  };

  useEffect(() => {
    mounted.current = true;
    if (!started.current) {
      started.current = true;
      void (async () => { for (const d of defs) { if (!mounted.current) return; await run(d); } })();
    }
    return () => { mounted.current = false; };
    // Runs once: every binding is set up in order when the step opens; Retry re-runs one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finished = defs.every((d) => rows[d.id]?.status === 'ok' || rows[d.id]?.status === 'skipped');
  const done = () => {
    const bindings: Record<string, Binding> = {};
    const skipped: string[] = [];
    for (const d of defs) {
      const r = rows[d.id];
      if (r?.status === 'ok') bindings[d.id] = r.binding; else skipped.push(d.id);
    }
    onDone(bindings, skipped);
  };

  return (
    <div className="lib-sections">
      {defs.length === 0
        ? <p className="once-muted">Nothing to set up. It works on any page as it is.</p>
        : (
          <ol className="lib-list" aria-live="polite">
            {defs.map((d) => {
              const r = rows[d.id] ?? { status: 'waiting' };
              return (
                <li key={d.id} className="lib-item" data-binding={d.id} data-status={r.status}>
                  <h3>{d.purpose}</h3>
                  {r.status === 'waiting' && <p className="lib-meta">Waiting</p>}
                  {r.status === 'running' && <p className="lib-meta">Setting up…</p>}
                  {r.status === 'ok' && <p className="once-row lib-meta">Ready <LevelBadge level={r.binding.createdBy} /></p>}
                  {r.status === 'skipped' && <p className="lib-meta">Skipped. On-device AI will find these on each run.</p>}
                  {r.status === 'issue' && (
                    <>
                      {r.messages.map((m, i) => <p key={i} className="lib-error" role="alert">{m}</p>)}
                      <p className="once-row">
                        <Button size="sm" onClick={() => void run(d)}>Retry</Button>
                        <Button size="sm" variant="ghost" onClick={() => setRows((x) => ({ ...x, [d.id]: { status: 'skipped' } }))}>{SKIP_LABEL}</Button>
                      </p>
                    </>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      <p className="once-row"><Button variant="primary" disabled={!finished} onClick={done}>{doneLabel}</Button></p>
    </div>
  );
}

// ---- A run, followed live ---------------------------------------------------------------------------

export function resultText(r: RunResultMsg, entries: LedgerEntry[]): string {
  const skipped = entries.filter((e) => e.dryRun).length;
  const head = r.status === 'ok' ? 'Finished' : r.status === 'paused' ? 'Waiting for your approval in the Inbox'
    : r.status === 'queued' ? 'Waiting: a step is queued' : r.status === 'stopped' ? 'Stopped' : 'Failed';
  const parts = [`${head}.`, `${entries.length} step${entries.length === 1 ? '' : 's'} recorded.`];
  if (skipped) parts.push(`${skipped} action${skipped === 1 ? '' : 's'} skipped because this was a dry run.`);
  if (r.error && r.status !== 'ok') parts.push(r.error.message);
  return parts.join(' ');
}

export function EntryLine({ e }: { e: LedgerEntry }) {
  return (
    <li className="lib-entry" data-step={e.stepId}>
      <span className="once-row"><code>{e.stepId}{e.item !== undefined ? ` #${e.item + 1}` : ''}</code> <LevelBadge level={e.level} /></span>
      <span>{e.reason}</span>
    </li>
  );
}

/** Starts a run on click and shows its steps as they are recorded, then a summary. */
export function RunPanel({ recipeId, runs, opts, label, onFinished }: {
  recipeId: string;
  runs: RunStarter;
  opts: RunOpts;
  label: string;
  onFinished?: (r: RunResultMsg) => void;
}) {
  const [runId, setRunId] = useState<string>();
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [result, setResult] = useState<RunResultMsg>();
  const [error, setError] = useState<string>();
  const finished = useRef(onFinished);
  finished.current = onFinished;

  useEffect(() => {
    if (!runId) return;
    return watchRun(runId, { entries: setEntries, result: (r) => { setResult(r); finished.current?.(r); } });
  }, [runId]);

  const start = async () => {
    setError(undefined); setEntries([]); setResult(undefined);
    const r = await runs.start(recipeId, opts);
    if (r.ok) setRunId(r.value.runId); else setError(r.error.message);
  };

  const running = !!runId && !result;
  return (
    <div className="lib-sections">
      <p className="once-row"><Button variant="primary" disabled={running} onClick={() => void start()}>{running ? 'Running…' : label}</Button></p>
      {error && <p className="lib-error" role="alert">{error}</p>}
      {runId && (
        <div aria-live="polite">
          {entries.length > 0 && <ol className="lib-entries">{entries.map((e, i) => <EntryLine key={i} e={e} />)}</ol>}
          {result && <p className="lib-meta" data-testid="run-summary">{resultText(result, entries)}</p>}
        </div>
      )}
    </div>
  );
}
