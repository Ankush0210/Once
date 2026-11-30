// Describe → build with cloud (once) → recipe preview → save, or try it on Nano with pasted inputs.
import { Button, Card } from '@once/ui';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { Recipe } from '@once/spec';
import type { AppDeps } from '../app-deps';
import { buildAutomation, runAutomation, summarize, textInputKey, type RunReport } from '../engine';
import { DEFAULT_DESCRIPTION, SAMPLE_BILLS } from '../samples';
import { uid, type LedgerEntry } from '../storage';
import type { HybridStore } from '../store/types';
import { CustomTag, fmtMs, LevelTag, SimTag } from './bits';
import { OIcon } from './icons';
import { PublishDialog } from './PublishDialog';
import { StoreSignIn, useStoreUser } from './StoreSignIn';

const STORE_KEY = 'once.hybrid.recipe';
/** `<uid>:<id>@<version>` of what this browser published, per account, so the button can say so. */
const PUBLISHED_KEY = 'once.hybrid.published';
const split = (s: string) => s.split(/\n-{3,}\n/).map((t) => t.trim()).filter(Boolean);

function loadRecipe(): Recipe | null {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Recipe | null; } catch { return null; }
}

function loadPublished(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PUBLISHED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

const isPlain = (v: unknown): v is Record<string, string | number | boolean | null> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => x === null || typeof x !== 'object');

/** A step's output as key · value pairs when it is a flat object (the usual extract), otherwise compact JSON. */
function OutputView({ value }: { value: unknown }) {
  if (!isPlain(value)) return <code className="o-wrap">{JSON.stringify(value)}</code>;
  return (
    <dl className="o-kvs">
      {Object.entries(value).map(([k, v]) => (
        <div key={k} className="o-kv"><dt>{k}</dt><dd>{v === null ? '—' : String(v)}</dd></div>
      ))}
    </dl>
  );
}

export interface CreateTabProps {
  deps: AppDeps;
  /** DEV fixture: the models are scripted, so model rows are tagged and nothing is timed. */
  simulated?: boolean;
  cloudReady: boolean;
  nanoReady: boolean;
  onSave: (recipe: Recipe) => void;
  onEntry: (e: LedgerEntry) => void;
  /** Absent where Firebase is not set up (most tests): publishing says so. */
  store?: HybridStore;
  onViewListing?(id: string): void;
}

export function CreateTab({ deps, simulated = false, cloudReady, nanoReady, onSave, onEntry, store, onViewListing }: CreateTabProps) {
  const descId = useId();
  const inputsId = useId();
  const cloudId = useId();
  const [description, setDescription] = useState(DEFAULT_DESCRIPTION);
  const [recipe, setRecipe] = useState<Recipe | null>(loadRecipe);
  const [build, setBuild] = useState<{ busy: boolean; ms?: number; error?: string }>({ busy: false });
  const [saved, setSaved] = useState(false);
  const [inputs, setInputs] = useState(SAMPLE_BILLS.join('\n---\n'));
  const [allowCloud, setAllowCloud] = useState(false);
  const [runs, setRuns] = useState<{ input: string; report: RunReport }[]>([]);
  const [running, setRunning] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const rawId = useId();
  const summary = useMemo(() => summarize(runs.map((r) => r.report)), [runs]);
  const storeUser = useStoreUser(store);
  const [publishOpen, setPublishOpen] = useState(false);
  const [published, setPublished] = useState(loadPublished);
  const publishedKey = recipe && storeUser ? `${storeUser.uid}:${recipe.id}@${recipe.version}` : null;
  const remembered = !!publishedKey && published.includes(publishedKey);

  /** A new recipe (a build, or a new id or version for the store) starts untested and unsaved. */
  function adopt(r: Recipe) {
    setRecipe(r);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(r)); } catch { /* the recipe still shows this session */ }
    setRuns([]);
    setSaved(false);
  }

  const remember = useCallback((key: string, on: boolean) => setPublished((all) => {
    const next = [...all.filter((k) => k !== key), ...(on ? [key] : [])];
    try { localStorage.setItem(PUBLISHED_KEY, JSON.stringify(next)); } catch { /* the button just forgets after a reload */ }
    return next;
  }), []);

  // The memory is only a hint: a listing that is gone (store data reset) or is not this account's brings Publish back.
  // A failed read (offline) keeps it.
  const recipeId = recipe?.id;
  useEffect(() => {
    if (!remembered || !store || !recipeId || !publishedKey) return undefined;
    let live = true;
    void store.listing(recipeId).then((r) => {
      if (live && ((!r.ok && r.error.code === 'NOT_FOUND') || (r.ok && !r.value.mine))) remember(publishedKey, false);
    });
    return () => { live = false; };
  }, [remembered, store, recipeId, publishedKey, remember]);

  async function doBuild() {
    setBuild({ busy: true });
    const t0 = Date.now();
    // Count and record what really goes to the cloud: plan, draft and any repairs (0 when it stops before sending).
    const sent: string[] = [];
    const r = await buildAutomation(deps, description, { onSend: (t) => sent.push(t) });
    onEntry({
      id: uid('run'), at: t0, installId: 'create', automation: r.ok ? r.value.recipe.title : 'New automation', step: 'build',
      level: sent.length ? 'L2' : 'L0', ms: Date.now() - t0, ok: r.ok, result: r.ok ? `Built "${r.value.recipe.title}"` : r.error.message,
      reason: sent.length
        ? `${deps.policy.builderModel} planned and drafted in ${sent.length} cloud ${sent.length === 1 ? 'call' : 'calls'}${r.ok ? '; the validator checked it' : ''}`
        : 'nothing was sent to the cloud',
      calls: { L1: 0, L2: sent.length }, ...(sent.length > 0 && { sent: sent.join('\n---\n') }),
    });
    if (!r.ok) { setBuild({ busy: false, error: r.error.message }); deps.log?.({ type: 'build', ok: false, error: r.error.message }); return; }
    adopt(r.value.recipe);
    setBuild({ busy: false, ms: r.value.ms });
    deps.log?.({ type: 'build', ok: true, ms: r.value.ms, model: deps.policy.builderModel, recipe: r.value.recipe });
  }

  async function runAll() {
    if (!recipe) return;
    setRunning(true);
    for (const [i, text] of split(inputs).entries()) {
      // Where every cloud send needs a fresh OK (the extension), the person sees exactly what goes first.
      const report = await runAutomation(deps, recipe, text, {
        allowCloud, runId: `run-${Date.now()}-${i}`, ...(deps.askBeforeCloud && deps.confirmCloud && { confirm: deps.confirmCloud }),
      });
      setRuns((prev) => [...prev, { input: text, report }]);
      const sent = report.steps.map((s) => s.sent).filter(Boolean).join('\n---\n');
      onEntry({
        id: uid('run'), at: Date.now() - report.ms, installId: 'create', automation: recipe.title, step: 'try',
        level: report.calls.L2 ? 'L2' : report.calls.L1 ? 'L1' : 'L0', ms: report.ms, ok: report.ok,
        result: report.ok ? 'Passed the checks' : 'Did not pass the checks', reason: report.steps.map((s) => s.reason).join(' · '),
        calls: report.calls, ...(sent && { sent }),
      });
      deps.log?.({ type: 'run', recipeId: recipe.id, allowCloud, input: text, report });
    }
    setRunning(false);
  }

  const count = split(inputs).length;
  return (
    <div className="o-create">
      <Card title="Build it with Gemini in the cloud, once" headingLevel={3} className="o-create__build">
        <p className="o-step-no" aria-hidden="true">01</p>
        <p className="o-cardmeta"><LevelTag level="L2" size="sm" /><span>once, to build</span></p>
        <div className="once-field">
          <label htmlFor={descId}>What should the automation do?</label>
          <textarea id={descId} rows={5} className="o-input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <p className="once-muted o-small o-iconline"><OIcon name="shield" size={14} />Sent to {deps.policy.builderModel} (or {deps.policy.cloudModel} if it is busy): only this description.</p>
        <Button variant="primary" onClick={() => void doBuild()} disabled={build.busy || !cloudReady || !description.trim()}>
          {build.busy ? <span className="o-spin" aria-hidden="true" /> : <OIcon name="sparkle" />}
          {build.busy ? 'Building with cloud…' : 'Build with cloud'}
        </Button>
        {!cloudReady && <p className="once-muted o-small">Gemini in the cloud is not available (see the status bar).</p>}
        <div aria-live="polite">
          {build.busy && <p className="once-muted">Planning, drafting and checking the recipe. This takes 10 to 60 seconds.</p>}
          {build.error && <p role="alert" className="o-error"><OIcon name="alert" size={14} />Build failed: {build.error}</p>}
        </div>
      </Card>

      <aside className="o-recipe-panel" aria-label="Recipe preview">
        {recipe ? (
          <div className="o-recipe">
            <div className="o-recipe__head">
              <h4>{recipe.title}</h4>
              <CustomTag />
            </div>
            <p className="o-recipe__desc">{recipe.description}{build.ms ? ` Built in ${fmtMs(build.ms)}.` : ' (saved from an earlier build)'}</p>
            <ol className="o-pipeline">
              {recipe.steps.map((s, i) => (
                <li key={s.id}>
                  <span className="o-pipeline__num" aria-hidden="true">{i + 1}</span>
                  <span className="o-pipeline__kind"><code>{s.kind}</code> <LevelTag level={s.kind.startsWith('ai.') ? 'L1' : 'L0'} size="sm" /></span>
                  <span className="o-pipeline__text">{s.kind.startsWith('ai.') ? 'runs on Gemini Nano (cloud only if you allow it)' : 'plain code'}</span>
                </li>
              ))}
            </ol>
            <details className="o-json"><summary><span>Recipe JSON (validated)</span><OIcon name="chevron-down" /></summary><pre className="once-preview o-tall">{JSON.stringify(recipe, null, 2)}</pre></details>
            <p className="o-small o-subtle">Your text goes into the input <code>{textInputKey(recipe) ?? '(none)'}</code>.</p>
            <div className="once-row o-recipe__save">
              <span className="o-small o-subtle">Saves as “{recipe.title}”, your own automation next to the store ones.</span>
              <Button onClick={() => { onSave(recipe); setSaved(true); }} disabled={saved}>{saved && <OIcon name="check" />}{saved ? 'Saved to My automations' : 'Save to My automations'}</Button>
            </div>
          </div>
        ) : (
          <div className="o-recipe-empty">
            <p>Your recipe appears here after you build it. It shows each step and where it runs.</p>
          </div>
        )}
      </aside>

      <Card title="Try it on Gemini Nano, on this device" headingLevel={3} className="o-create__try">
        <p className="o-step-no" aria-hidden="true">02</p>
        <p className="o-cardmeta"><LevelTag level="L1" size="sm" /><span>every run</span></p>
        <div className="once-field">
          <label htmlFor={inputsId}>Inputs (separate them with a line of ---)</label>
          <textarea id={inputsId} rows={10} className="o-input o-mono" value={inputs} onChange={(e) => setInputs(e.target.value)} />
        </div>
        <div className="once-check">
          <input id={cloudId} type="checkbox" checked={allowCloud} onChange={(e) => setAllowCloud(e.target.checked)} />
          <label htmlFor={cloudId} className="o-cloudlabel"><OIcon name="cloud" />Allow cloud help if Nano&apos;s answer fails the checks twice (off proves it runs on device only)</label>
        </div>
        <Button onClick={() => void runAll()} disabled={!recipe || running || !nanoReady || count === 0}>
          {running ? <span className="o-spin" aria-hidden="true" /> : <OIcon name="laptop" />}
          {running ? 'Running on Nano…' : `Run on Nano (${count} ${count === 1 ? 'input' : 'inputs'})`}
        </Button>
        {!nanoReady && <p className="once-muted o-small">Gemini Nano is not ready (see the status bar).</p>}
        {/* Always rendered, so the first summary (and "running") is announced too. */}
        <p className="o-summary" aria-live="polite">
          {running && runs.length === 0 ? 'Running on Gemini Nano…' : runs.length > 0 && (
            <>{summary.runs} {summary.runs === 1 ? 'run' : 'runs'} · {summary.ok} passed the checks · {summary.onDevice} fully on device · {summary.deviceCalls} Nano calls · <strong>{summary.cloudCalls} cloud calls</strong> · {simulated ? <span className="o-summary__sim">no median: simulated answers, no model ran</span> : <>median {fmtMs(summary.medianMs)}</>}</>
          )}
        </p>
        {recipe && (
          <div className="o-publish">
            {!store ? <p className="once-muted o-small">The store is not connected here.</p>
              : remembered ? (
                <Button onClick={() => onViewListing?.(recipe.id)}><OIcon name="check" />Published · View in store</Button>
              ) : !storeUser?.google ? <StoreSignIn store={store} why="Publishing needs a Google sign-in." />
                : (
                  <>
                    <Button variant="primary" onClick={() => setPublishOpen(true)} disabled={running || runs.length === 0}>
                      <OIcon name="external" />Publish to the store
                    </Button>
                    {runs.length === 0 && <p className="once-muted o-small">Run it on Nano first: those runs become the listing&apos;s test report.</p>}
                    <StoreSignIn store={store} />
                  </>
                )}
          </div>
        )}
        {store && recipe && publishOpen && (
          <PublishDialog
            open store={store} recipe={recipe} runs={runs.map((r) => r.report)} simulated={simulated}
            onClose={() => setPublishOpen(false)}
            onRetest={(r) => { adopt(r); setPublishOpen(false); }}
            onPublished={() => { if (publishedKey) remember(publishedKey, true); }}
            onViewListing={onViewListing}
          />
        )}
        {runs.length > 0 && (
          <>
            <div className="once-check o-rawtoggle">
              <input id={rawId} type="checkbox" checked={showRaw} onChange={(e) => setShowRaw(e.target.checked)} />
              <label htmlFor={rawId}>Show output as raw JSON</label>
            </div>
            <div className="o-table-wrap" tabIndex={0} role="region" aria-label="Try results">
              {/* Explicit roles: on phones the rows are restyled as cards, which would otherwise drop the table semantics. */}
              <table className="o-table o-table--cards" role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">#</th><th scope="col" role="columnheader">Input</th>
                    <th scope="col" role="columnheader">Step</th><th scope="col" role="columnheader">Level</th>
                    <th scope="col" role="columnheader">Took</th><th scope="col" role="columnheader">Check</th>
                    <th scope="col" role="columnheader">Output</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {runs.flatMap(({ input, report }, i) => report.steps.filter((s) => s.kind.startsWith('ai.')).map((s) => (
                    <tr key={`${report.runId}-${s.stepId}`} role="row" className={s.ok ? '' : 'o-row--fail'}>
                      <td role="cell" className="o-td-num o-td-idx">{i + 1}</td>
                      <td role="cell" className="o-td-name o-td-input"><span className="o-ellipsis" title={input}>{input.split('\n')[0]}</span></td>
                      <td role="cell" className="o-td-step"><code className="o-steppill">{s.stepId}</code></td>
                      <td role="cell" className="o-td-level">{s.level === 'L1' || s.level === 'L2' || s.level === 'L0' ? <LevelTag level={s.level} size="sm" /> : '—'}{s.attempt === 2 ? ' (retry)' : ''}{simulated && (s.level === 'L1' || s.level === 'L2') && <> <SimTag /></>}</td>
                      <td role="cell" className="o-td-num o-td-took">{simulated && (s.level === 'L1' || s.level === 'L2') ? <span className="o-took--sim" title="Not timed: no model ran">—</span> : fmtMs(s.ms)}</td>
                      <td role="cell" className="o-td-result">{s.ok ? 'Passed' : `Failed: ${s.failedChecks?.join(', ') || s.reason}`}</td>
                      <td role="cell" className="o-td-why o-td-output">{s.output === undefined ? '' : showRaw ? <code className="o-wrap">{JSON.stringify(s.output)}</code> : <OutputView value={s.output} />}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
