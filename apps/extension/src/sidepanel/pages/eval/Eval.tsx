// Eval page (card F4, LLD §12, TESTING §12; dev builds only): runs every test case of the selected recipes with
// the real models and the demo apps, then downloads the results file for eval/results/YYYY-MM-DD.json.
import './eval.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SDK_VERSION } from 'firebase/app';
import { Badge, Button } from '@once/ui';
import { ALLOW_LOCALHOST } from '../../../shared/env';
import { useServices } from '../../state/services';
import type { StudioServices } from '../../state/studio-test-services';
import { loadBundledRecipes, type Bundle } from './bundle';
import {
  chromeVersion, localDate, resultsFileName, resultsJson, type EvalFile, type EvalRecipe, type VariantKey,
} from './results';
import { EVAL_LIMITS, plannedRuns, runEval, type EvalEnv, type EvalMeta, type EvalProgress } from './runner';
import { evalEnvFrom, type EvalWiringOpts } from './wiring';

export interface EvalPageProps {
  /** Where the recipes come from (default: the files this dev build bundles from recipes/). */
  loadRecipes?: () => Promise<Bundle>;
  /** The eval environment (default: the Studio's models and tab driver, see wiring.ts). */
  makeEnv?: (s: StudioServices, o: EvalWiringOpts) => EvalEnv;
  /** Hands the results file to the user (default: a download). */
  save?: (name: string, text: string) => void;
}

function downloadFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const pct = (k: number, n: number) => (n > 0 ? `${Math.round((k / n) * 100)}%` : '–');
const ratio = (s?: { n: number; pass: number }) => (s ? `${s.pass}/${s.n}` : '–');
const fmtMs = (v?: number) => (v === undefined ? '–' : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`);

export function progressLine(p: EvalProgress): string {
  const what = p.variant === 'configure' ? 'configure' : `${p.caseId ?? ''} ${p.variant === 'case' ? 'ladder' : p.variant ?? ''}`.trim();
  return `${p.recipeId} ${what}: ${p.pass ? 'pass' : 'fail'}${p.ms !== undefined ? ` (${fmtMs(p.ms)})` : ''}`;
}

function Summary({ file }: { file: EvalFile }) {
  const v = (r: EvalRecipe, k: VariantKey) => ratio(r.variants[k]);
  const data = (r: EvalRecipe, k: VariantKey) => (r.kind === 'act' ? '–' : v(r, k));
  return (
    <div className="ev-scroll">
      <table className="ev-table">
        <caption className="ev-muted">Levels are the highest model level each case needed in the full ladder.</caption>
        <thead>
          <tr>
            <th scope="col">Recipe</th><th scope="col">Pass</th><th scope="col">Rules / Nano / Cloud</th>
            <th scope="col">Median</th><th scope="col">Rules only</th><th scope="col">Nano only</th><th scope="col">Cloud only</th>
            <th scope="col">v2 (no device)</th><th scope="col">Configure</th><th scope="col">Calls (Nano / cloud)</th>
          </tr>
        </thead>
        <tbody>
          {file.recipes.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.id}</th>
              <td>{r.pass}/{r.n} ({pct(r.pass, r.n)})</td>
              <td>{pct(r.levels.L0, r.n)} / {pct(r.levels.L1, r.n)} / {pct(r.levels.L2, r.n)}</td>
              <td>{(['L0', 'L1', 'L2'] as const).filter((l) => r.medianMs[l] !== undefined).map((l) => `${l} ${fmtMs(r.medianMs[l])}`).join(', ') || '–'}</td>
              <td>{data(r, 'L0')}</td>
              <td>{data(r, 'L1')}</td>
              <td>{data(r, 'L2')}</td>
              <td>{r.kind === 'act' ? `${v(r, 'v2')} (${v(r, 'v2-nodevice')})` : '–'}</td>
              <td>{r.configure ? `${r.configure.ok ? 'ok' : 'failed'} at ${r.configure.level}, ${r.configure.L2Calls} cloud` : '–'}</td>
              <td>{r.calls.L1} / {r.calls.L2}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Eval({ loadRecipes, makeEnv = evalEnvFrom, save = downloadFile }: EvalPageProps = {}) {
  const { devPages, studio, studioReason } = useServices();
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [meta, setMeta] = useState<EvalMeta>(() => ({
    date: localDate(), chrome: chromeVersion(navigator.userAgent), sdk: SDK_VERSION,
    cloudModel: studio?.policy().cloudModel ?? '', machine: '',
  }));
  const [gapMs, setGapMs] = useState(0);
  const [consent, setConsent] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<EvalProgress | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [file, setFile] = useState<EvalFile | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const allowLocalhost = studio?.allowLocalhost ?? ALLOW_LOCALHOST;

  // Loaded once per page visit; a new loadRecipes function on re-render doesn't reload (or reset the selection).
  const load = useRef(loadRecipes ?? (() => loadBundledRecipes({ allowLocalhost })));
  useEffect(() => {
    if (!devPages) return;
    let live = true;
    load.current()
      .then((b) => { if (!live) return; setBundle(b); setSelected(new Set(b.packages.map((p) => p.id))); })
      .catch((e: unknown) => { if (live) setLoadError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [devPages]);

  // Leaving the page stops a run.
  useEffect(() => () => abort.current?.abort(), []);

  const chosen = useMemo(() => bundle?.packages.filter((p) => selected.has(p.id)) ?? [], [bundle, selected]);
  const total = useMemo(() => chosen.reduce((n, p) => n + plannedRuns(p, studio?.tabs !== undefined), 0), [chosen, studio]);

  if (!devPages) {
    return (
      <section className="sp-page ev-page">
        <h1>Eval</h1>
        <p>The eval page is only in development builds. Build with <code>pnpm dev:ext</code> to use it.</p>
      </section>
    );
  }

  const toggle = (id: string) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function run() {
    if (!studio || !chosen.length) return;
    const ac = new AbortController();
    abort.current = ac;
    setRunning(true);
    setFile(null);
    setRunError(null);
    setLog([]);
    setProgress(null);
    try {
      const env = makeEnv(studio, { gapMs });
      const f = await runEval(chosen, env, meta, {
        signal: ac.signal,
        onProgress: (p) => { setProgress(p); setLog((l) => [...l.slice(-199), progressLine(p)]); },
      });
      setFile(f);
    } catch (e) {
      setRunError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
      abort.current = null;
    }
  }

  const field = (key: keyof EvalMeta, label: string, placeholder = '') => (
    <label>
      {label}
      <input value={meta[key]} placeholder={placeholder} disabled={running} onChange={(e) => setMeta((m) => ({ ...m, [key]: e.target.value }))} />
    </label>
  );

  return (
    <section className="sp-page ev-page" aria-labelledby="ev-title">
      <h1 id="ev-title">Eval</h1>
      <p className="ev-muted">
        Runs every test case with real Gemini Nano and the cloud model. Data cases run the full ladder, then rules only,
        Nano only and cloud only. Act cases run as dry runs on the demo apps, on layouts v1 and v2, with and without
        the device. Keep the demo apps running and don&apos;t use the browser during the run.
      </p>

      {!studio && <p role="alert">The models are not available: {studioReason ?? 'the Studio services did not start'}.</p>}
      {loadError && <p role="alert">Could not load the recipes: {loadError}</p>}
      {!bundle && !loadError && <p>Loading recipes…</p>}
      {bundle && bundle.packages.length === 0 && <p role="alert">This build has no recipe files. Use a development build.</p>}
      {bundle && bundle.issues.length > 0 && (
        <div role="alert">
          <h2>Files that could not be read</h2>
          <ul className="ev-issues">{bundle.issues.map((i) => <li key={`${i.recipe}/${i.file}`}>{i.recipe}/{i.file}: {i.message}</li>)}</ul>
        </div>
      )}

      {bundle && bundle.packages.length > 0 && (
        <>
          <fieldset disabled={running}>
            <legend>Recipes ({chosen.length} of {bundle.packages.length})</legend>
            <div className="ev-row">
              <Button size="sm" onClick={() => setSelected(new Set(bundle.packages.map((p) => p.id)))}>Select all</Button>
              <Button size="sm" onClick={() => setSelected(new Set())}>Select none</Button>
            </div>
            <ul className="ev-recipes">
              {bundle.packages.map((p) => (
                <li key={p.id}>
                  <label>
                    <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
                    <span>{p.recipe.title}</span>
                    <span className="ev-muted">{p.id} · {p.recipe.kind} · {p.cases.length} cases</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>

          <div>
            <h2>This run</h2>
            <div className="ev-meta">
              {field('date', 'Date')}
              {field('chrome', 'Chrome version')}
              {field('sdk', 'Firebase SDK')}
              {field('cloudModel', 'Cloud model')}
              {field('machine', 'Machine', 'chip and memory')}
              <label>
                Pause between runs (ms)
                <input type="number" min={0} step={500} value={gapMs} disabled={running}
                  onChange={(e) => setGapMs(Math.max(0, Number(e.target.value) || 0))} />
              </label>
            </div>
          </div>

          <label className="ev-consent">
            <input type="checkbox" checked={consent} disabled={running} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              Send test case data to the cloud model during this eval. Consent is &quot;always&quot; for eval runs only:
              nothing is saved and your own consent choices stay as they are. Eval cloud calls stop
              at {EVAL_LIMITS.userDailyCloud}. All test data is invented.
            </span>
          </label>

          <div className="ev-row">
            <Button variant="primary" disabled={running || !studio || !consent || chosen.length === 0} onClick={() => void run()}>
              Run {total} runs
            </Button>
            {running && <Button variant="danger" onClick={() => abort.current?.abort()}>Stop</Button>}
          </div>
        </>
      )}

      {(running || progress) && (
        <div>
          <progress className="ev-progress" max={progress?.total ?? total} value={progress?.done ?? 0} aria-label="Eval progress" />
          <p role="status" aria-live="polite">
            {progress ? `${progress.done} of ${progress.total} runs · ${progressLine(progress)} · cloud calls so far: ${progress.calls.L2}` : 'Starting…'}
          </p>
          {log.length > 0 && <pre className="ev-log" aria-label="Run log" tabIndex={0}>{log.join('\n')}</pre>}
        </div>
      )}

      {runError && <p role="alert">The eval stopped: {runError}</p>}

      {file && (
        <div>
          <h2>Results {!file.complete && <Badge tone="warn">partial run</Badge>}</h2>
          <p className="ev-muted">
            Device {file.deviceAvailable ? 'available' : 'not available'} · cloud {file.cloudAvailable ? 'available' : 'not available'}
            {' · '}{file.recipes.reduce((n, r) => n + r.n, 0)} cases · {file.recipes.reduce((n, r) => n + r.calls.L2, 0)} cloud calls
          </p>
          <Summary file={file} />
          {file.recipes.some((r) => r.skipped?.length) && (
            <p className="ev-muted">
              Not run live: {file.recipes.filter((r) => r.skipped?.length).map((r) => `${r.id} ${r.skipped!.map((c) => c.id).join(', ')}`).join('; ')}
              {' '}(they need page snapshots the live demo apps don&apos;t serve).
            </p>
          )}
          <div className="ev-row">
            <Button variant="primary" onClick={() => save(resultsFileName(file), resultsJson(file))}>Download {resultsFileName(file)}</Button>
          </div>
          <p className="ev-muted">
            Save it as <code>eval/results/{resultsFileName(file)}</code> without editing any number, then
            run <code>pnpm eval:table</code> and commit both.
          </p>
        </div>
      )}
    </section>
  );
}
