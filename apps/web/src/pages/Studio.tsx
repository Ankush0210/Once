// Studio fallback (LLD §15): edit and validate a recipe with the same packages as the extension, and run
// it in the foreground inside this page when it needs no tabs. The full Studio lives in the side panel.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { validateRecipe, type Json, type Recipe } from '@once/spec';
import type { ConfirmRequest, RunResult } from '@once/runtime/context';
import { Button, Card, ConfirmDialog, JsonEditor, PermissionList, StepDiagram, Toast, diagramSteps, parseJson } from '@once/ui';
import { useDeps } from '../context';
import { foregroundCheck } from '../studio/foreground';
import { webHost } from '../studio/web-host';

const STARTER = {
  specVersion: 1, id: 'my-recipe', version: '0.1.0', kind: 'transform', category: 'productivity',
  title: 'Page title', description: 'Reads the sample page and shows its title.',
  trigger: { type: 'manual' }, permissions: ['page.read'], inputs: [],
  steps: [
    { id: 'page', kind: 'code.read_page', with: {} },
    { id: 'out', kind: 'code.show', with: { text: 'Title: {{steps.page.title}}' } },
  ],
};
const pretty = (v: unknown) => JSON.stringify(v, null, 2);

function useRemix(remixId: string | null, onRecipe: (r: Recipe) => void) {
  const { api } = useDeps();
  const [note, setNote] = useState('');
  const cb = useRef(onRecipe);
  cb.current = onRecipe;
  useEffect(() => {
    if (!remixId) return;
    let live = true;
    void api.listing(remixId).then((r) => {
      if (!live) return;
      if (!r.ok || !r.value.version.ok) return setNote(`Could not load ${remixId} to remix.`);
      const src = r.value.version.value.recipe;
      cb.current({ ...src, id: `${src.id}-remix`.slice(0, 64), version: '0.1.0' });
      setNote(`Remix of ${src.id} ${src.version}. Publishing (from the extension) records it as the parent.`);
    });
    return () => { live = false; };
  }, [api, remixId]);
  return note;
}

export function Studio() {
  const { env, runner } = useDeps();
  const [params] = useSearchParams();
  const [text, setText] = useState(() => pretty(STARTER));
  const [sample, setSample] = useState('Paste the text of a sample page here.');
  const [inputsText, setInputsText] = useState('{}');
  const [shown, setShown] = useState<string[]>([]);
  const [result, setResult] = useState<RunResult>();
  const [confirm, setConfirm] = useState<{ req: ConfirmRequest; resolve: (ok: boolean) => void }>();
  const [running, setRunning] = useState(false);
  const remixNote = useRemix(params.get('remix'), (r) => setText(pretty(r)));

  const validation = useMemo(() => {
    const p = parseJson(text);
    return p.ok ? validateRecipe(p.value, { allowLocalhost: env.allowLocalhost }) : null;
  }, [text, env.allowLocalhost]);
  const recipe = validation?.ok ? validation.value : undefined;
  const check = recipe ? foregroundCheck(recipe) : undefined;
  const inputs = parseJson(inputsText);
  const why = !recipe ? 'Fix the recipe first.'
    : !check?.ok ? 'This recipe needs the Once extension.'
    : !runner ? 'This page has no runner. Run it in the Once extension.'
    : !inputs.ok || typeof inputs.value !== 'object' || inputs.value === null ? 'Inputs must be a JSON object.'
    : '';

  const run = async () => {
    if (!recipe || !runner || why) return;
    setRunning(true);
    setShown([]);
    setResult(undefined);
    const host = webHost({
      recipeId: recipe.id,
      page: () => ({ text: sample, html: `<pre>${sample.replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))}</pre>`, title: 'Sample page', url: 'about:blank' }),
      ui: {
        confirm: (req) => new Promise<boolean>((resolve) => setConfirm({ req, resolve })),
        show: (c) => setShown((s) => [...s, typeof c === 'string' ? c : pretty(c)]),
        notify: (n) => setShown((s) => [...s, `Notification: ${n.title}. ${n.body}`]),
      },
    });
    const res = await runner({ recipe, inputs: (inputs.ok ? inputs.value : {}) as Record<string, Json>, host, signal: new AbortController().signal });
    setResult(res);
    setRunning(false);
  };
  const answer = (ok: boolean) => { confirm?.resolve(ok); setConfirm(undefined); };

  return (
    <>
      <h1>Studio</h1>
      <p className="web-notice">
        <strong>Studio fallback.</strong> The full Studio (describe, record, test bench, debugger, publish) is in the Once extension.
        Here you can edit and validate a recipe, and run it in this page when it needs no tabs. Runs here are foreground only.
      </p>
      {remixNote && <Toast tone="info">{remixNote}</Toast>}
      <div className="web-studio">
        <div>
          <JsonEditor label="Recipe JSON" value={text} onChange={(t) => setText(t)} rows={22} />
        </div>
        <div>
          <Card title="Check" headingLevel={2}>
            {!validation && <p>Not valid JSON yet.</p>}
            {validation && !validation.ok && (
              <>
                <p role="status">{validation.error.length} issue{validation.error.length === 1 ? '' : 's'}</p>
                <ul className="web-issues">
                  {validation.error.map((i, n) => <li key={n}><code>{i.path || '(recipe)'}</code> rule {i.rule}: {i.message}</li>)}
                </ul>
              </>
            )}
            {recipe && (
              <>
                <p role="status">Valid recipe</p>
                <StepDiagram steps={diagramSteps(recipe)} />
                <h3>Permissions</h3>
                <PermissionList permissions={recipe.permissions} sites={recipe.sites ?? []} />
                {check?.blockers.map((b) => <p key={b} className="once-field__error">{b}</p>)}
                {check?.notes.map((n) => <p key={n} className="once-muted">{n}</p>)}
              </>
            )}
          </Card>
        </div>
      </div>
      <Card title="Run in the foreground" headingLevel={2}>
        <div className="once-field">
          <label htmlFor="studio-sample">Sample page text</label>
          <textarea id="studio-sample" rows={4} value={sample} onChange={(e) => setSample(e.target.value)} />
        </div>
        <JsonEditor label="Inputs" value={inputsText} onChange={(t) => setInputsText(t)} rows={4} />
        <Button variant="primary" disabled={!!why || running} onClick={() => void run()}>Run in this page</Button>
        {why && <p className="once-muted">{why}</p>}
        {shown.length > 0 && <pre className="web-output" aria-label="Output">{shown.join('\n')}</pre>}
        {result && (
          <p role="status">
            Run {result.status}{result.error ? `: ${result.error.message}` : ''} in {result.ms} ms.
          </p>
        )}
      </Card>
      <ConfirmDialog
        open={!!confirm} title={confirm ? `Allow: ${confirm.req.summary}?` : ''} confirmLabel="Allow" cancelLabel="Don't allow"
        onConfirm={() => answer(true)} onCancel={() => answer(false)}
      >
        {confirm?.req.preview && <pre className="once-preview">{confirm.req.preview}</pre>}
      </ConfirmDialog>
    </>
  );
}
