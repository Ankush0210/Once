// Install and update (E6, HLD §5.3, LLD §11.7 #/install/:id): permissions in plain words (or, for an update, what
// changed) → inputs → configure (per binding, consent for cloud through the dialog host) → dry run → enable → done.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Binding, Json, Recipe } from '@once/spec';
import type { StoreError, Version } from '@once/store-client';
import { Button, EmptyState, PermissionList, Skeleton } from '@once/ui';
import type { InstalledRecipe } from '../../../shared/keys';
import { useServices } from '../../state/services';
import { getInstalled } from '../library/installed';
import {
  canUnattended, finishInstall, initialValues, inputDefs, installMode, parseInputs, saveInstalled, scheduleText,
  type InstallMode, type RawInputs,
} from './install-flow';
import { hasBundled, loadVersion } from './bundled';
import { askFor, fetchHosts, originsFor, permissionDiff, permissionText, requestPermissions, urlInputs } from './permissions';
import { ConfigureStep, InputsForm, RunPanel } from './steps';
import '../library/lib.css';

type Step = 'permissions' | 'inputs' | 'configure' | 'dryrun' | 'enable' | 'done';
const STEPS: { id: Step; label: string }[] = [
  { id: 'permissions', label: 'Permissions' }, { id: 'inputs', label: 'Settings' }, { id: 'configure', label: 'Set up' },
  { id: 'dryrun', label: 'Dry run' }, { id: 'enable', label: 'Turn on' }, { id: 'done', label: 'Done' },
];

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; error: StoreError }
  | { status: 'ok'; version: Version; prev: InstalledRecipe | undefined; mode: InstallMode };

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return <section className="sp-page lib-page"><h1>{title}</h1>{children}</section>;
}

export function Install() {
  const { id = '' } = useParams();
  const { store, storeReason } = useServices();
  const [state, setState] = useState<Loaded>({ status: 'loading' });
  const [n, setN] = useState(0);

  useEffect(() => {
    if (!store && !hasBundled(id)) return;
    let live = true;
    setState({ status: 'loading' });
    void (async () => {
      const [v, prev] = await Promise.all([loadVersion(store, id), getInstalled(id)]);
      if (!live) return;
      setState(v.ok ? { status: 'ok', version: v.value, prev, mode: installMode(prev, v.value.version) } : { status: 'error', error: v.error });
    })();
    return () => { live = false; };
  }, [store, id, n]);

  if (!store && !hasBundled(id)) return <Frame title="Install"><EmptyState title="The store is unavailable">{storeReason ?? 'The store is not connected in this build.'}</EmptyState></Frame>;
  if (state.status === 'loading') return <Frame title="Install"><Skeleton lines={4} label="Loading" /></Frame>;
  if (state.status === 'error') {
    const e = state.error;
    if (e.code === 'NOT_ENTITLED') {
      return <Frame title="Install"><EmptyState title="Buy it first" action={<Link className="once-btn once-btn--primary" to={`/store/buy/${id}`}>Buy (test mode)</Link>}>{e.message}</EmptyState></Frame>;
    }
    if (e.code === 'NOT_FOUND') return <Frame title="Install"><EmptyState title="Not found" action={<Link to="/store">Back to the store</Link>}>{e.message}</EmptyState></Frame>;
    return <Frame title="Install"><EmptyState title="Something went wrong" action={<Button onClick={() => setN((x) => x + 1)}>Try again</Button>}>{e.message}</EmptyState></Frame>;
  }
  const { version, prev, mode } = state;
  if (prev && (mode === 'same' || mode === 'newer_installed')) {
    return (
      <Frame title={version.recipe.title}>
        <EmptyState title="Already installed" action={<Link to={`/library/${id}`}>Open in Library</Link>}>
          Version {prev.version} is installed{mode === 'newer_installed' ? `, which is newer than ${version.version}` : ''}.
        </EmptyState>
      </Frame>
    );
  }
  return <Wizard key={`${id}@${version.version}`} version={version} prev={prev} />;
}

function Wizard({ version, prev }: { version: Version; prev: InstalledRecipe | undefined }) {
  const { configurer, configurerReason, runs, store, toasts } = useServices();
  const recipe: Recipe = version.recipe;
  const defs = inputDefs(recipe, 'install');
  const runDefs = inputDefs(recipe, 'run');
  const [step, setStep] = useState<Step>('permissions');
  const [runRaw, setRunRaw] = useState<RawInputs>(() => initialValues(runDefs));
  const [raw, setRaw] = useState<RawInputs>(() => initialValues(defs, prev?.inputs));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [inputs, setInputs] = useState<Record<string, Json>>({});
  const [problem, setProblem] = useState<string>();
  const [enabled, setEnabledChoice] = useState(prev?.enabled ?? true);
  const [unattended, setUnattendedChoice] = useState(prev?.unattended ?? false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { if (step !== 'permissions') heading.current?.focus(); }, [step]);
  const go = (s: Step) => { setProblem(undefined); setStep(s); };

  // Chrome needs the click's user gesture, so the request is the first await. An update re-asks for everything the
  // new version needs (already granted parts return at once).
  const allowPermissions = async () => {
    const ask = prev ? { permissions: askFor(recipe).permissions, origins: originsFor(recipe, prev.inputs) } : askFor(recipe);
    if (await requestPermissions(ask)) go('inputs');
    else setProblem("Chrome didn't grant the permissions, so it can't be installed. You can try again.");
  };

  const submitInputs = async () => {
    const r = parseInputs(defs, raw);
    if (!r.ok) { setErrors(r.error); setProblem('Check the highlighted settings.'); return; }
    setErrors({});
    if (!(await requestPermissions({ permissions: [], origins: originsFor(recipe, r.value) }))) {
      setProblem(`Chrome didn't allow access to ${urlInputs(recipe, r.value).join(', ') || 'these sites'}. It's needed to read the page.`);
      return;
    }
    setInputs(r.value);
    go('configure');
  };

  const configured = async (bindings: Record<string, Binding>) => {
    await saveInstalled({ recipe, hash: version.contentHash, inputs, bindings });
    go('dryrun');
  };

  const finish = async () => {
    await finishInstall(recipe.id, { enabled, unattended });
    const rec = await store?.recordInstall({ recipeId: recipe.id, version: version.version });
    if (rec && !rec.ok) console.warn(`[once] install not counted: ${rec.error.message}`);
    toasts.show(prev ? `${recipe.title} updated to ${version.version}` : `${recipe.title} installed`, { tone: 'success' });
    go('done');
  };

  // Run-scope inputs (polite-reply's draft, form-helper's notes) are asked for here too: a dry run without them is empty.
  const runInputs = parseInputs(runDefs, runRaw);
  const diff = prev ? permissionDiff(prev.recipe, recipe) : undefined;
  const stepLabel = (s: Step) => (s === 'permissions' && prev ? "What's new" : STEPS.find((x) => x.id === s)!.label);

  return (
    <section className="sp-page lib-page">
      <h1>{prev ? `Update ${recipe.title}` : `Install ${recipe.title}`}</h1>
      <ol className="lib-steps" aria-label="Steps">
        {STEPS.map((s) => <li key={s.id} aria-current={s.id === step ? 'step' : undefined}>{stepLabel(s.id)}</li>)}
      </ol>
      <h2 ref={heading} tabIndex={-1}>{step === 'permissions' && prev ? `What's new in ${version.version}` : stepLabel(step)}</h2>
      {problem && <p className="lib-error" role="alert">{problem}</p>}

      {step === 'permissions' && !prev && (
        <>
          <p>{recipe.description}</p>
          <p>It will be able to:</p>
          <PermissionList permissions={recipe.permissions} sites={recipe.sites ?? []} urlInputs={fetchHosts(recipe)} />
          <p className="once-row">
            <Button variant="primary" onClick={() => void allowPermissions()}>Allow and continue</Button>
            <Link to={`/store/l/${recipe.id}`}>Cancel</Link>
          </p>
        </>
      )}

      {step === 'permissions' && prev && diff && (
        <>
          <p className="lib-meta">Installed: {prev.version}. New: {version.version}.</p>
          {version.changelog && <p data-testid="changelog">{version.changelog}</p>}
          {diff.needsApproval ? (
            <div data-testid="permission-diff">
              <p>This version needs more access:</p>
              <ul className="once-perms">
                {diff.added.map((p) => <li key={p}>New: {permissionText(p, recipe)}</li>)}
                {diff.addedSites.map((s) => <li key={s}>New site: {s}</li>)}
              </ul>
            </div>
          ) : <p>No new permissions.</p>}
          {(diff.removed.length > 0 || diff.removedSites.length > 0) && (
            <ul className="once-perms" aria-label="No longer needed">
              {diff.removed.map((p) => <li key={p}>No longer: {permissionText(p, prev.recipe)}</li>)}
              {diff.removedSites.map((s) => <li key={s}>No longer uses {s}</li>)}
            </ul>
          )}
          <p className="once-row">
            <Button variant="primary" onClick={() => void allowPermissions()}>{diff.needsApproval ? 'Approve and continue' : 'Continue'}</Button>
            <Link to={`/library/${recipe.id}`}>Not now</Link>
          </p>
        </>
      )}

      {step === 'inputs' && (
        <form className="lib-form" noValidate onSubmit={(e) => { e.preventDefault(); void submitInputs(); }}>
          <InputsForm defs={defs} values={raw} errors={errors} onChange={(k, v) => setRaw((x) => ({ ...x, [k]: v }))} />
          <p className="once-row"><Button type="submit" variant="primary">Continue</Button></p>
        </form>
      )}

      {step === 'configure' && (
        <>
          <p className="lib-meta">Finding the parts of the page this automation uses, on this device first. Cloud AI is used only if you allow it.</p>
          <ConfigureStep recipe={recipe} inputs={inputs} configurer={configurer} reason={configurerReason} onDone={(b) => void configured(b)} />
        </>
      )}

      {step === 'dryrun' && (
        <>
          <p>A dry run goes through every step and shows what it would do. Nothing is clicked, sent or bought.</p>
          {runDefs.length > 0 && (
            <InputsForm idPrefix="run" defs={runDefs} values={runRaw} onChange={(k, v) => setRunRaw((x) => ({ ...x, [k]: v }))}
              errors={runInputs.ok ? {} : runInputs.error} />
          )}
          {runInputs.ok
            ? <RunPanel recipeId={recipe.id} runs={runs} label="Start dry run"
                opts={{ mode: 'foreground', dryRun: true, ...(runDefs.length ? { inputs: runInputs.value } : {}) }} />
            : <p className="lib-meta">Fill in the run settings to start a dry run.</p>}
          <p className="once-row"><Button onClick={() => go('enable')}>Continue</Button></p>
        </>
      )}

      {step === 'enable' && (
        <>
          <p>Runs: {scheduleText(recipe.trigger)}.</p>
          {recipe.trigger.type !== 'manual' && (
            <label className="lib-check"><input type="checkbox" checked={enabled} onChange={(e) => setEnabledChoice(e.target.checked)} /> Turn it on now</label>
          )}
          {canUnattended(recipe) && (
            <>
              <label className="lib-check"><input type="checkbox" checked={unattended} onChange={(e) => setUnattendedChoice(e.target.checked)} /> Run unattended on its schedule</label>
              <p className="lib-warn" role="note">Unattended runs open the site in a minimized window while you are away. Before anything irreversible (an order, a payment, a message) it stops and waits for your approval in the Inbox.</p>
            </>
          )}
          <p className="once-row"><Button variant="primary" onClick={() => void finish()}>{prev ? 'Finish update' : 'Finish'}</Button></p>
        </>
      )}

      {step === 'done' && (
        <>
          <p>{recipe.title} is ready{enabled || recipe.trigger.type === 'manual' ? '' : ' and turned off'}.</p>
          <p className="once-row">
            <Link className="once-btn once-btn--primary" to={`/library/${recipe.id}`}>Open in Library</Link>
            <Link to="/store">Back to the store</Link>
          </p>
        </>
      )}
    </section>
  );
}
