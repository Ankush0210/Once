// Studio Build tab (card D7): describe what you want (optionally with the open page as an example), or record it
// (opens or uses a tab, the page shows a recording banner with Stop) and preview the events; then Build. Every
// builder call is cloud AI under the creator's build quota, after consent. A built recipe opens in the editor.
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import type { DraftError, Plan } from '@once/builder';
import { RecipeSchema, type Binding, type Issue, type Recipe } from '@once/spec';
import { Button, EmptyState, QuotaMeter } from '@once/ui';
import { setCreatorBindings, updateDraft, useAutosave, useDraft, type DraftBrief } from '../../state/studio-drafts';
import { askSitePermission, describeEvent, readCurrentPage, StudioRecorder, type RecorderView } from '../../state/studio-recorder';
import { useStudioShell } from '../../state/studio-shell';
import { useStudioServices } from '../../state/studio-test-services';

interface Outcome { tone: 'danger' | 'info'; text: string; issues?: Issue[] }

/** A failed draft still worth keeping: the model's last recipe, if it has the Recipe shape. */
const keepable = (e: DraftError): Recipe | undefined => {
  const p = RecipeSchema.safeParse(e.draft);
  return p.success ? p.data : undefined;
};

export function Build({ draftId }: { draftId?: string }) {
  const params = useParams();
  const id = draftId ?? params.draftId ?? '';
  const s = useStudioServices();
  const { builder, toasts } = useStudioShell();
  const navigate = useNavigate();
  // Drafts → "Describe it" / "Record it" lands with the matching box focused.
  const focus = (useLocation().state as { focus?: 'describe' | 'record' } | null)?.focus;
  const { draft, loaded } = useDraft(id);

  // The typed part of the brief; the recording is saved by the recorder controls.
  const [brief, setBrief] = useState<Omit<DraftBrief, 'recording'> | null>(null);
  const [briefDirty, setBriefDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [quota, setQuota] = useState<{ used: number; limit: number } | null>(null);
  const [recorder, setRecorder] = useState<StudioRecorder | null>(null);
  const [rec, setRec] = useState<RecorderView | null>(null);

  useEffect(() => {
    if (!draft || brief) return;
    const { recording: _r, ...typed } = draft.brief ?? {};
    setBrief(typed);
  }, [draft, brief]);
  useAutosave(briefDirty && brief ? brief : undefined, async (b) => {
    await updateDraft(id, (d) => ({ ...d, brief: { ...d.brief, ...b } }));
    setBriefDirty(false);
  });

  // One recorder per page visit, seeded with the recording saved in the draft.
  useEffect(() => {
    if (!loaded || recorder) return;
    setRecorder(new StudioRecorder(draft?.brief?.recording));
  }, [loaded, recorder, draft]);
  useEffect(() => {
    if (!recorder) return;
    setRec(recorder.get());
    const off = recorder.subscribe(() => setRec(recorder.get()));
    return () => { off(); recorder.dispose(); };
  }, [recorder]);

  const refreshQuota = useMemo(() => async () => {
    const limit = s.policy().quotas.creatorDailyBuild;
    const left = await s.quota.remaining('build', {});
    setQuota({ used: Math.max(0, limit - left), limit });
  }, [s]);
  useEffect(() => { void refreshQuota(); }, [refreshQuota]);

  if (!loaded) return <p role="status">Loading…</p>;
  if (!draft || !brief || !recorder || !rec) return <EmptyState title="Draft not found">It may have been deleted.</EmptyState>;

  const edit = (p: Partial<DraftBrief>) => { setBrief((b) => ({ ...b, ...p })); setBriefDirty(true); };
  const description = brief.description?.trim() ?? '';

  /** Saves a built recipe (and creator bindings) and opens the editor; a failed one is kept when it can be. */
  const finish = async (r: { ok: true; value: Recipe } | { ok: false; error: DraftError }, bindings?: Record<string, Binding>) => {
    if (r.ok) {
      await updateDraft(id, (d) => ({ ...d, recipe: r.value }));
      if (bindings) await setCreatorBindings(id, bindings);
      toasts.show(`Built "${r.value.title}". Check it in the editor, then test it.`, { tone: 'success' });
      navigate(`/studio/${encodeURIComponent(id)}/edit`);
      return;
    }
    const kept = keepable(r.error);
    if (kept) await updateDraft(id, (d) => ({ ...d, recipe: kept }));
    setOutcome({
      tone: 'danger', issues: r.error.issues,
      text: kept ? `${r.error.message} The draft is saved with these problems; fix them in the editor.` : r.error.message,
    });
  };

  const buildFromDescription = async () => {
    if (!description) { setOutcome({ tone: 'danger', text: 'Describe what the recipe should do first.' }); return; }
    setOutcome(null);
    setPlan(null);
    try {
      let pageContext;
      if (brief.usePage) {
        setBusy('Reading the open page…');
        const pc = await readCurrentPage();
        if (!pc.ok) { setOutcome({ tone: 'danger', text: pc.error }); return; }
        pageContext = pc.value;
      }
      const input = { description, ...(pageContext ? { pageContext } : {}) };
      setBusy('Planning with cloud AI…');
      const p = await builder.plan(input);
      if (!p.ok) { setOutcome({ tone: 'danger', text: p.error.message }); return; }
      setPlan(p.value);
      setBusy('Writing the recipe…');
      await finish(await builder.draft(p.value, input));
    } finally {
      setBusy(null);
      void refreshQuota();
    }
  };

  const buildFromRecording = async () => {
    const recording = recorder.recording();
    if (!recording) { setOutcome({ tone: 'danger', text: 'Record at least one action first.' }); return; }
    setOutcome(null);
    setBusy('Turning the recording into a recipe…');
    try {
      const r = await builder.fromRecording(recording, description ? { description } : {});
      if (r.ok) await finish({ ok: true, value: r.value.recipe }, Object.fromEntries(r.value.creatorBindings.map((b) => [b.bindingId, b])));
      else await finish(r);
    } finally {
      setBusy(null);
      void refreshQuota();
    }
  };

  const startRecording = async (inNewTab: boolean) => {
    setOutcome(null);
    const url = brief.startUrl?.trim();
    if (inNewTab) {
      if (!url) { setOutcome({ tone: 'danger', text: 'Enter the page to start on.' }); return; }
      if (!(await askSitePermission(url))) { setOutcome({ tone: 'danger', text: `Once needs permission to record on ${url}.` }); return; }
    }
    await recorder.start(inNewTab ? url : undefined);
  };

  /** Keeps the recording (or its absence) in the draft, so it survives closing the panel. */
  const saveRecording = () => {
    const recording = recorder.recording();
    return updateDraft(id, (d) => {
      const { recording: _old, ...rest } = d.brief ?? {};
      return { ...d, brief: { ...rest, ...(recording ? { recording } : {}) } };
    });
  };
  const stopRecording = async () => { await recorder.stop(); await saveRecording(); };
  const clearRecording = async () => { recorder.clear(); await saveRecording(); };

  const recording = rec.status === 'recording' || rec.status === 'starting';
  const masked = rec.events.filter((e) => e.masked).length;

  return (
    <section aria-labelledby="build-title">
      <h1 id="build-title">Build</h1>
      <p className="once-muted">Every build step uses cloud AI and counts against your daily build quota. You see exactly what is sent first.</p>
      {quota && <QuotaMeter label="Build calls today" used={quota.used} limit={quota.limit} />}

      <fieldset>
        <legend>Describe it</legend>
        <div className="once-field">
          <label htmlFor="build-desc">What should the recipe do?</label>
          <textarea id="build-desc" rows={4} autoFocus={focus === 'describe'} value={brief.description ?? ''} disabled={!!busy}
            placeholder="Every morning, check this product page and tell me when the price drops below $20."
            onChange={(e) => edit({ description: e.target.value })} />
        </div>
        <label className="once-check">
          <input type="checkbox" checked={brief.usePage === true} disabled={!!busy} onChange={(e) => edit({ usePage: e.target.checked })} />{' '}
          Use the open page as an example (its outline and up to 3,000 characters of text are sent with the description)
        </label>
        <Button variant="primary" onClick={() => void buildFromDescription()} disabled={!!busy || recording}>Build from description</Button>
      </fieldset>

      <fieldset>
        <legend>Record it</legend>
        <p className="once-muted">Do the task once while Once watches. Passwords, card numbers and hidden fields are never recorded.</p>
        <div className="once-field">
          <label htmlFor="rec-url">Start page</label>
          <input id="rec-url" type="url" autoFocus={focus === 'record'} value={brief.startUrl ?? ''} disabled={recording || !!busy} placeholder="https://shop.example/"
            onChange={(e) => edit({ startUrl: e.target.value })} />
        </div>
        <div className="once-row" role="group" aria-label="Recorder">
          {!recording ? <>
            <Button onClick={() => void startRecording(true)} disabled={!!busy}>Record in a new tab</Button>
            <Button onClick={() => void startRecording(false)} disabled={!!busy}>Record the current tab</Button>
          </> : <Button variant="danger" onClick={() => void stopRecording()}>Stop recording</Button>}
          {rec.status === 'stopped' && rec.events.length > 0 && <Button variant="ghost" onClick={() => void clearRecording()}>Clear</Button>}
        </div>
        <p role="status" data-testid="rec-status">
          {rec.status === 'starting' ? 'Starting the recorder…'
            : rec.status === 'recording' ? `Recording${rec.startUrl ? ` on ${rec.startUrl}` : ''}: ${rec.events.length} actions so far. The page shows a banner while recording.`
              : rec.events.length ? `Recorded ${rec.events.length} actions${masked ? ` (${masked} in sensitive fields, values not kept)` : ''}.` : 'Nothing recorded yet.'}
        </p>
        {rec.error && <p role="alert" className="once-field__error">{rec.error}</p>}
        {rec.events.length > 0 && (
          <ol aria-label="Recorded actions" className="once-events">
            {rec.events.map((e, i) => <li key={i} data-kind={e.kind}>{describeEvent(e)}</li>)}
          </ol>
        )}
        <Button variant="primary" onClick={() => void buildFromRecording()} disabled={!!busy || recording || rec.events.length === 0}>Build from recording</Button>
      </fieldset>

      {busy && <p role="status" data-testid="build-progress">{busy}</p>}
      {plan && !outcome && busy && <p className="once-muted">Plan: <strong>{plan.title}</strong>. {plan.summary}</p>}
      {outcome && (
        <div role="alert" className={`once-tone-${outcome.tone === 'danger' ? 'danger' : 'info'}`}>
          <p>{outcome.text}</p>
          {outcome.issues && outcome.issues.length > 0 && (
            <ul aria-label="Problems in the built recipe">{outcome.issues.map((x, k) => <li key={k}><code>{x.path || 'recipe'}</code> {x.message}</li>)}</ul>
          )}
        </div>
      )}
    </section>
  );
}
