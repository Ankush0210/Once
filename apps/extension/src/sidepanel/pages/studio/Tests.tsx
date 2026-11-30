// Studio test bench (cards D10, D12): case list (generate, add, edit, delete), Run all / Run one as a dry run,
// layout and device toggles, configure test, report table, and "Fix this" with a diff the creator accepts or rejects.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { contentHash, TestCaseSchema, type CaseResult, type ImageRef, type Recipe, type TestCase } from '@once/spec';
import { Badge, Button, Dialog, DiffView, EmptyState, JsonEditor, LevelBadge, Screenshot, Toast } from '@once/ui';
import { updateDraft, useDraft } from '../../state/studio-drafts';
import { useStudioShell } from '../../state/studio-shell';
import {
  buildReport, passRate, proposeFix, runCase, type BenchEnv, type ConfigureSummary, type FixProposal, type Layout,
} from '../../state/studio-test-runner';
import { useStudioServices } from '../../state/studio-test-services';

const defaultInputs = (recipe: Recipe) => Object.fromEntries(recipe.inputs.map((i) => [i.key, i.default ?? (i.kind === 'list' ? [] : '')]));

const newCase = (recipe: Recipe, n: number): TestCase => {
  const id = `t${String(n).padStart(2, '0')}`;
  const inputs = defaultInputs(recipe);
  return recipe.kind === 'act'
    ? { id, name: 'New act case', kind: 'act', inputs, startUrl: '', asserts: [] }
    : { id, name: 'New case', kind: 'data', inputs, source: { text: '' }, expected: {} };
};

interface Held { result: CaseResult; hash: string }

export function Tests({ draftId }: { draftId?: string }) {
  const params = useParams();
  const id = draftId ?? params.draftId ?? '';
  const s = useStudioServices();
  const { draft, bindings, loaded } = useDraft(id);
  const { builder, consentAsk } = useStudioShell();

  const [hash, setHash] = useState('');
  const [results, setResults] = useState<Record<string, Held>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout | ''>('');
  const [deviceOff, setDeviceOff] = useState(false);
  const [editing, setEditing] = useState<{ index: number; text: string; error?: string } | null>(null);
  const [fix, setFix] = useState<{ caseId: string; proposal: FixProposal } | null>(null);
  const [configure, setConfigure] = useState<{ summary: ConfigureSummary; hash: string } | null>(null);
  const [message, setMessage] = useState<{ tone: 'info' | 'danger' | 'success'; text: string } | null>(null);
  const [shot, setShot] = useState<ImageRef | null>(null);

  const recipe = draft?.recipe;
  const cases = useMemo(() => draft?.testCases ?? [], [draft]);

  useEffect(() => { if (recipe) void contentHash(recipe).then(setHash); }, [recipe]);

  // Results saved with the draft still count while the recipe hasn't changed.
  useEffect(() => {
    const r = draft?.lastReport;
    if (!r?.contentHash) return;
    setResults((prev) => (Object.keys(prev).length ? prev : Object.fromEntries(r.cases.map((c) => [c.id, { result: c, hash: r.contentHash! }]))));
  }, [draft?.lastReport]);

  const env: BenchEnv = useMemo(() => ({
    device: s.device, cloud: s.cloud, policy: s.policy, quota: s.quota, consent: { store: s.consentStore, ask: consentAsk },
    ...(s.tabs ? { tabs: s.tabs } : {}), ...(s.locate ? { locate: s.locate } : {}), ...(s.executors ? { executors: s.executors } : {}),
    ...(s.layoutUrl ? { layoutUrl: s.layoutUrl } : {}),
    ...(s.screens ? { screens: s.screens } : {}), allowLocalhost: s.allowLocalhost, ...(s.now ? { now: s.now } : {}),
  }), [s, consentAsk]);

  const saveCases = (next: TestCase[]) => updateDraft(id, (d) => ({ ...d, testCases: next }));

  /** Saves a report when every case has a result for the current recipe. */
  const maybeSaveReport = useCallback(async (held: Record<string, Held>, r: Recipe, h: string, conf: typeof configure) => {
    if (!cases.length || !cases.every((c) => held[c.id]?.hash === h)) return;
    const report = await buildReport(r, cases.map((c) => held[c.id]!.result), {
      ...(conf?.hash === h ? { configure: conf.summary } : {}), ...(s.now ? { now: s.now() } : {}),
    });
    await updateDraft(id, (d) => ({ ...d, lastReport: report }));
  }, [cases, id, s]);

  const run = async (list: TestCase[]) => {
    if (!recipe) return;
    setBusy(list.length === 1 ? `Running ${list[0]!.name}…` : `Running ${list.length} cases…`);
    setMessage(null);
    const h = await contentHash(recipe);
    let held = { ...results };
    try {
      for (const tc of list) {
        const r = await runCase(recipe, tc, bindings, env, { toggles: { ...(layout ? { layout } : {}), deviceUnavailable: deviceOff } });
        held = { ...held, [tc.id]: { result: r.result, hash: h } };
        setResults(held);
      }
      await maybeSaveReport(held, recipe, h, configure);
    } catch (e) {
      setMessage({ tone: 'danger', text: `The test run failed: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(null);
    }
  };

  const generate = async () => {
    if (!recipe) return;
    setBusy('Writing test cases with cloud AI…');
    const r = await builder.testCases(recipe);
    setBusy(null);
    if (!r.ok) { setMessage({ tone: 'danger', text: r.error.message }); return; }
    const taken = new Set(cases.map((c) => c.id));
    let n = cases.length;
    const fresh = r.value.map((c) => {
      let cid = c.id;
      while (taken.has(cid)) cid = `t${String(++n).padStart(2, '0')}`;
      taken.add(cid);
      return { ...c, id: cid };
    });
    await saveCases([...cases, ...fresh]);
    setMessage({ tone: 'success', text: `Added ${fresh.length} cases. Edit them so they match real pages.` });
  };

  const saveEdit = async () => {
    if (!editing) return;
    let parsed: unknown;
    try { parsed = JSON.parse(editing.text); } catch (e) { setEditing({ ...editing, error: `Invalid JSON: ${(e as Error).message}` }); return; }
    const v = TestCaseSchema.safeParse(parsed);
    if (!v.success) { setEditing({ ...editing, error: v.error.issues.map((i) => `${i.path.join('.') || 'case'}: ${i.message}`).join('; ') }); return; }
    if (cases.some((c, i) => c.id === v.data.id && i !== editing.index)) { setEditing({ ...editing, error: `Another case already has id "${v.data.id}".` }); return; }
    const next = [...cases];
    if (editing.index === cases.length) next.push(v.data);
    else next[editing.index] = v.data;
    await saveCases(next);
    setEditing(null);
  };

  const remove = async (tc: TestCase) => {
    await saveCases(cases.filter((c) => c.id !== tc.id));
    setResults(({ [tc.id]: _, ...rest }) => rest);
  };

  const askFix = async (tc: TestCase, result: CaseResult) => {
    if (!recipe) return;
    setBusy('Asking cloud AI for a fix…');
    const r = await proposeFix(builder, recipe, tc, result, { allowLocalhost: s.allowLocalhost });
    setBusy(null);
    if (!r.ok) setMessage({ tone: 'danger', text: r.error });
    else setFix({ caseId: tc.id, proposal: r.value });
  };

  const acceptFix = async () => {
    if (!fix) return;
    const after = fix.proposal.after;
    await updateDraft(id, (d) => ({ ...d, recipe: after }));
    setFix(null);
    const tc = cases.find((c) => c.id === fix.caseId);
    if (!tc) return;
    // Re-run the case against the accepted recipe (the draft reload is async, so run on `after` directly).
    setBusy(`Running ${tc.name}…`);
    const h = await contentHash(after);
    const r = await runCase(after, tc, bindings, env, { toggles: { ...(layout ? { layout } : {}), deviceUnavailable: deviceOff } });
    const held = { ...results, [tc.id]: { result: r.result, hash: h } };
    setResults(held);
    await maybeSaveReport(held, after, h, configure);
    setBusy(null);
    setMessage({ tone: r.result.pass ? 'success' : 'danger', text: r.result.pass ? 'Fix accepted. The case passes now.' : 'Fix accepted, but the case still fails.' });
  };

  const runConfigure = async () => {
    if (!recipe || !s.configureTest) return;
    setBusy('Running the configure test…');
    const r = await s.configureTest(recipe, bindings, { inputs: { ...defaultInputs(recipe), ...cases[0]?.inputs }, consentAsk });
    setBusy(null);
    if (!r.ok) { setMessage({ tone: 'danger', text: `Configure test failed: ${r.error}` }); return; }
    const conf = { summary: r.value.summary, hash: await contentHash(recipe) };
    setConfigure(conf);
    setMessage({ tone: 'success', text: r.value.summary.L2Calls ? `Setup needed cloud AI ${r.value.summary.L2Calls} times.` : 'Setup needed no cloud AI.' });
    await maybeSaveReport(results, recipe, conf.hash, conf);
  };

  const openShot = async (sid: string) => setShot((await s.screens?.get(sid)) ?? null);

  if (!loaded) return <p role="status">Loading…</p>;
  if (!draft || !recipe) return <EmptyState title="Draft not found">It may have been deleted.</EmptyState>;

  const current = cases.map((c) => results[c.id]).filter((h): h is Held => !!h && h.hash === hash);
  const report = draft.lastReport?.contentHash === hash ? draft.lastReport : undefined;
  const isAct = recipe.kind === 'act';

  return (
    <section aria-labelledby="tests-title">
      <h1 id="tests-title">Tests</h1>
      <p className="once-muted">Tests always run as a dry run: commit steps are highlighted and recorded, never performed.</p>

      <div className="once-row" role="group" aria-label="Test actions">
        <Button onClick={() => void generate()} disabled={!!busy}>Generate cases</Button>
        <Button onClick={() => setEditing({ index: cases.length, text: JSON.stringify(newCase(recipe, cases.length + 1), null, 2) })} disabled={!!busy}>Add case</Button>
        <Button variant="primary" onClick={() => void run(cases)} disabled={!!busy || !cases.length}>Run all</Button>
        <Button
          onClick={() => void runConfigure()} disabled={!!busy || !s.configureTest || !recipe.setup?.bindings.length}
          title={s.configureTest ? 'Run the setup flow against the example pages' : 'The configure engine is not available in this build'}
        >Configure test</Button>
      </div>

      <fieldset className="once-row">
        <legend>Robustness</legend>
        <label>Layout{' '}
          <select value={layout} onChange={(e) => setLayout(e.target.value as Layout | '')} disabled={!isAct}>
            <option value="">As each case says</option>
            <option value="v1">v1 (original)</option>
            <option value="v2">v2 (changed site)</option>
          </select>
        </label>
        <label className="once-check"><input type="checkbox" checked={deviceOff} onChange={(e) => setDeviceOff(e.target.checked)} /> On-device AI unavailable</label>
      </fieldset>

      {busy && <p role="status">{busy}</p>}
      {message && <Toast tone={message.tone} onDismiss={() => setMessage(null)}>{message.text}</Toast>}

      {report ? (
        <p role="status" data-testid="report-summary">
          Report saved: {report.pass} of {report.n} pass ({Math.round(passRate(report) * 100)}%) · No model {report.levels.L0} · On device {report.levels.L1} · Cloud {report.levels.L2}
          {report.configure ? ` · setup cloud calls ${report.configure.L2Calls}` : ''} · hash {report.contentHash?.slice(0, 12)}
        </p>
      ) : (
        <p className="once-muted" data-testid="report-summary">
          {current.length ? `${current.length} of ${cases.length} cases run on this version. Run all to save a report for publishing.` : 'No report for this version yet.'}
        </p>
      )}

      {!cases.length ? (
        <EmptyState title="No test cases yet">Generate cases with cloud AI or add your own.</EmptyState>
      ) : (
        <table className="once-table" aria-label="Test cases">
          <thead><tr><th scope="col">Case</th><th scope="col">Result</th><th scope="col">Levels per step</th><th scope="col">Failed checks</th><th scope="col">Time</th><th scope="col">Actions</th></tr></thead>
          <tbody>
            {cases.map((tc, i) => {
              const h = results[tc.id];
              const r = h?.result;
              const stale = h && h.hash !== hash;
              return (
                <tr key={tc.id} data-case={tc.id}>
                  <th scope="row">{tc.name}<br /><span className="once-muted">{tc.id}{tc.layout ? ` · ${tc.layout}` : ''}{tc.deviceAvailable === false ? ' · no device' : ''}{tc.hard ? ' · hard' : ''}</span></th>
                  <td>{!r ? <span className="once-muted">Not run</span> : <><Badge tone={r.pass ? 'success' : 'danger'} icon={r.pass ? 'shield' : 'eye'}>{r.pass ? 'Pass' : 'Fail'}</Badge>{stale && <span className="once-muted"> (older version)</span>}</>}</td>
                  <td>{r && <ul className="once-row" aria-label={`Levels for ${tc.name}`}>{Object.entries(r.levels).map(([step, l]) => <li key={step}>{step}: <LevelBadge level={l} /></li>)}</ul>}</td>
                  <td>{r?.failedChecks.length ? <ul>{r.failedChecks.map((c, k) => <li key={k}>{c}</li>)}</ul> : ''}</td>
                  <td>{r ? `${Math.round(r.ms)} ms` : ''}</td>
                  <td>
                    <div className="once-row">
                      <Button size="sm" onClick={() => void run([tc])} disabled={!!busy}>Run</Button>
                      <Button size="sm" onClick={() => setEditing({ index: i, text: JSON.stringify(tc, null, 2) })} disabled={!!busy}>Edit</Button>
                      <Button size="sm" variant="ghost" onClick={() => void remove(tc)} disabled={!!busy} aria-label={`Delete ${tc.name}`}>Delete</Button>
                      {r && !r.pass && !stale && <Button size="sm" variant="primary" onClick={() => void askFix(tc, r)} disabled={!!busy}>Fix this</Button>}
                      {r?.screenshotId && <Button size="sm" variant="ghost" onClick={() => void openShot(r.screenshotId!)}>Screenshot</Button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <Dialog
        open={editing !== null} title={editing && editing.index < cases.length ? 'Edit test case' : 'Add test case'} onClose={() => setEditing(null)}
        footer={<><Button onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" onClick={() => void saveEdit()}>Save case</Button></>}
      >
        {editing && <JsonEditor label="Test case JSON" value={editing.text} onChange={(text) => setEditing({ index: editing.index, text })} />}
        {editing?.error && <p className="once-field__error" role="alert">{editing.error}</p>}
      </Dialog>

      <Dialog
        open={fix !== null} title="Suggested fix" onClose={() => setFix(null)} description={fix?.proposal.explanation}
        footer={<><Button onClick={() => setFix(null)}>Reject</Button><Button variant="primary" onClick={() => void acceptFix()}>Accept and re-run</Button></>}
      >
        {fix && <DiffView label="Changes to the recipe" before={JSON.stringify(fix.proposal.before, null, 2)} after={JSON.stringify(fix.proposal.after, null, 2)} />}
      </Dialog>

      <Dialog open={shot !== null} title="Screenshot" onClose={() => setShot(null)} footer={<Button onClick={() => setShot(null)}>Close</Button>}>
        {shot && <Screenshot image={shot} alt="The page when the case failed" />}
      </Dialog>

    </section>
  );
}
