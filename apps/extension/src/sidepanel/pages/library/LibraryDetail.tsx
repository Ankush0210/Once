// One installed automation (E7, LLD §11.7 #/library/:id): run now and dry run, settings, schedule, unattended,
// driver, cloud AI consent per purpose, setup (re-configure) and uninstall.
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CONSENT_PURPOSES, type ConsentChoice, type ConsentPurpose } from '@once/ai';
import type { Binding, Json } from '@once/spec';
import { Badge, Button, ConfirmDialog, EmptyState, LevelBadge, Skeleton } from '@once/ui';
import { chromeConsentStore } from '../../../shared/consent-store';
import { bindingsKey, type InstalledRecipe } from '../../../shared/keys';
import { useServices } from '../../state/services';
import { canUnattended, initialValues, inputDefs, parseInputs, scheduleText, when, type RawInputs } from '../install/install-flow';
import { originsFor, requestPermissions } from '../install/permissions';
import { ConfigureStep, InputsForm, RunPanel } from '../install/steps';
import {
  lastRuns, saveBindings, saveInputs, setDriver, setUnattended, uninstall, useInstalled, useLocalKey,
} from './installed';
import { LastResult, nextRunText, OnOff } from './Library';
import './lib.css';

const PURPOSE_TEXT: Record<ConsentPurpose, string> = {
  run: 'Steps during a run', configure: 'Setting up', heal: 'Repairing setup', relocate: 'Finding a moved button or field',
};
const CHOICE_TEXT: Record<ConsentChoice, string> = { ask: 'Ask each time', always: 'Always allow', never: 'Never' };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="lib-item" aria-label={title}><h2>{title}</h2>{children}</section>;
}

export function LibraryDetail() {
  const { id = '' } = useParams();
  const installed = useInstalled();
  const inst = installed.value?.[id];
  if (!installed.loaded) return <section className="sp-page lib-page"><h1>Library</h1><Skeleton lines={4} label="Loading" /></section>;
  if (!inst) {
    return (
      <section className="sp-page lib-page">
        <h1>Installed automation</h1>
        <EmptyState title="This automation is not installed" action={<Link to="/library">Back to the Library</Link>} />
      </section>
    );
  }
  return <Detail key={id} inst={inst} />;
}

function Detail({ inst }: { inst: InstalledRecipe }) {
  const { runs, toasts, configurer, configurerReason } = useServices();
  const navigate = useNavigate();
  const recipe = inst.recipe;
  const id = recipe.id;
  const schedules = useLocalKey('schedules');
  const ledger = useLocalKey('ledger');
  const bindings = useLocalKey(bindingsKey(id));
  const update = useLocalKey('updates').value?.flagged[id];
  const installDefs = inputDefs(recipe, 'install');
  const runDefs = inputDefs(recipe, 'run');
  const [settings, setSettings] = useState<RawInputs>(() => initialValues(installDefs, inst.inputs));
  const [settingsErrors, setSettingsErrors] = useState<Record<string, string>>({});
  const [runRaw, setRunRaw] = useState<RawInputs>(() => initialValues(runDefs));
  const [reconfigure, setReconfigure] = useState(false);
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const [consent, setConsent] = useState<Partial<Record<ConsentPurpose, ConsentChoice>>>({});
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let live = true;
    const store = chromeConsentStore();
    void Promise.all(CONSENT_PURPOSES.map(async (p) => [p, await store.get(id, p)] as const))
      .then((xs) => { if (live) setConsent(Object.fromEntries(xs)); });
    return () => { live = false; };
  }, [id]);

  const runInputs = parseInputs(runDefs, runRaw);
  const runOpts = (dryRun: boolean) => ({ mode: 'foreground' as const, ...(dryRun ? { dryRun } : {}), ...(runInputs.ok && runDefs.length ? { inputs: runInputs.value } : {}) });

  const saveSettings = async () => {
    const r = parseInputs(installDefs, settings);
    if (!r.ok) { setSettingsErrors(r.error); return; }
    setSettingsErrors({});
    if (!(await requestPermissions({ permissions: [], origins: originsFor(recipe, r.value) }))) {
      setProblem("Chrome didn't allow access to the new address, so the settings were not saved.");
      return;
    }
    await saveInputs(id, r.value);
    toasts.show('Settings saved. Set it up again if the page is different.', { tone: 'success' });
  };

  const chooseDriver = async (driver: InstalledRecipe['driver']) => {
    setProblem(undefined);
    if (driver === 'cdp') {
      let granted = false;
      try { granted = await chrome.permissions.request({ permissions: ['debugger'] }); } catch { granted = false; }
      if (!granted) { setProblem("Chrome didn't allow its automation mode, so the standard driver stays on."); return; }
    }
    await setDriver(id, driver);
  };

  const setChoice = async (p: ConsentPurpose, c: ConsentChoice) => {
    await chromeConsentStore().set(id, p, c);
    setConsent((x) => ({ ...x, [p]: c }));
  };

  const saveSetup = async (fresh: Record<string, Binding>) => {
    await saveBindings(id, { ...(bindings.value ?? {}), ...fresh });
    setReconfigure(false);
    toasts.show('Setup saved', { tone: 'success' });
  };

  const doUninstall = async () => {
    setConfirmUninstall(false);
    await uninstall(id);
    toasts.show(`${recipe.title} uninstalled`, { tone: 'success' });
    navigate('/library');
  };

  const last = lastRuns(ledger.value)[id];
  const defs = recipe.setup?.bindings ?? [];

  return (
    <section className="sp-page lib-page">
      <h1>{recipe.title}</h1>
      <p className="lib-meta">Version {inst.version} · installed {when(inst.installedAt)} · <Link to={`/store/l/${id}`}>Store page</Link> · <Link to={`/install/${id}`}>{update ? `Review update to ${update.version}` : 'Check for updates'}</Link></p>
      {update && <p className="lib-warn" role="note" data-testid="update-reasons">This update needs your OK: {update.reasons.join('. ')}.</p>}
      {problem && <p className="lib-error" role="alert">{problem}</p>}
      <div className="lib-sections">
        <Section title="Run">
          <p className="once-row"><OnOff inst={inst} /> <LastResult last={last} /></p>
          {runDefs.length > 0 && (
            <InputsForm idPrefix="run" defs={runDefs} values={runRaw} onChange={(k, v) => setRunRaw((x) => ({ ...x, [k]: v }))}
              errors={runInputs.ok ? {} : runInputs.error} />
          )}
          {runInputs.ok ? (
            <>
              <RunPanel recipeId={id} runs={runs} opts={runOpts(false)} label="Run now" />
              <RunPanel recipeId={id} runs={runs} opts={runOpts(true)} label="Dry run" />
            </>
          ) : <p className="lib-meta">Fill in the run settings to start it.</p>}
        </Section>

        <Section title="Settings">
          <form className="lib-form" noValidate onSubmit={(e) => { e.preventDefault(); void saveSettings(); }}>
            <InputsForm defs={installDefs} values={settings} errors={settingsErrors} onChange={(k, v) => setSettings((x) => ({ ...x, [k]: v }))} />
            {installDefs.length > 0 && <p className="once-row"><Button type="submit">Save settings</Button></p>}
          </form>
        </Section>

        <Section title="Schedule">
          <p>{scheduleText(recipe.trigger)}. {nextRunText(inst, schedules.value?.[id])}.</p>
          {canUnattended(recipe) && (
            <>
              <label className="lib-check">
                <input type="checkbox" checked={inst.unattended} onChange={(e) => void setUnattended(id, e.target.checked)} /> Run unattended on its schedule
              </label>
              <p className="lib-warn" role="note">Unattended runs open the site in a minimized window while you are away. Before anything irreversible it stops and waits for your approval in the Inbox.</p>
            </>
          )}
        </Section>

        {recipe.kind === 'act' && (
          <Section title="Driver">
            <fieldset className="lib-form">
              <legend className="once-sr-only">How it uses pages</legend>
              <label className="lib-check">
                <input type="radio" name="driver" checked={inst.driver === 'dom'} onChange={() => void chooseDriver('dom')} /> Standard (works inside the page)
              </label>
              <label className="lib-check">
                <input type="radio" name="driver" checked={inst.driver === 'cdp'} disabled={!recipe.permissions.includes('act.driver.cdp')}
                  onChange={() => void chooseDriver('cdp')} /> Chrome automation mode (shows a banner while it runs)
              </label>
              {!recipe.permissions.includes('act.driver.cdp') && <p className="lib-meta">This automation does not ask for automation mode.</p>}
            </fieldset>
          </Section>
        )}

        <Section title="Cloud AI">
          {!recipe.permissions.includes('cloud.ai') && <p className="lib-meta">This automation does not use cloud AI, so nothing leaves this device.</p>}
          {recipe.permissions.includes('cloud.ai') && (
            <div className="lib-form">
              {CONSENT_PURPOSES.map((p) => (
                <div className="once-field" key={p}>
                  <label htmlFor={`consent-${p}`}>{PURPOSE_TEXT[p]}</label>
                  <select id={`consent-${p}`} value={consent[p] ?? 'ask'} onChange={(e) => void setChoice(p, e.target.value as ConsentChoice)}>
                    {(Object.keys(CHOICE_TEXT) as ConsentChoice[]).map((c) => <option key={c} value={c}>{CHOICE_TEXT[c]}</option>)}
                  </select>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title="Setup">
          {defs.length === 0 ? <p className="lib-meta">Nothing to set up.</p> : (
            <ul className="lib-entries">
              {defs.map((d) => {
                const b = bindings.value?.[d.id];
                return (
                  <li key={d.id} className="lib-entry" data-binding={d.id}>
                    <span>{d.purpose}</span>
                    {b ? (
                      <span className="once-row lib-meta">
                        <LevelBadge level={b.createdBy} /> {b.status === 'stale' ? <Badge tone="warn">Needs repair</Badge> : <Badge tone="success">Ready</Badge>}
                        Tested {when(b.tested.at)}
                      </span>
                    ) : <span className="lib-meta">Not set up. On-device AI finds these on each run.</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {defs.length > 0 && !reconfigure && <p className="once-row"><Button onClick={() => setReconfigure(true)}>Set up again</Button></p>}
          {reconfigure && <ConfigureStep recipe={recipe} inputs={inst.inputs as Record<string, Json>} configurer={configurer} reason={configurerReason} doneLabel="Save setup" onDone={(b) => void saveSetup(b)} />}
        </Section>

        <Section title="Uninstall">
          <p className="lib-meta">Removes it from this device with its setup, saved data, schedule and permissions. Your activity history stays.</p>
          <p className="once-row"><Button variant="danger" onClick={() => setConfirmUninstall(true)}>Uninstall</Button></p>
        </Section>
      </div>
      <ConfirmDialog open={confirmUninstall} title={`Uninstall ${recipe.title}?`} confirmLabel="Uninstall" onConfirm={() => void doUninstall()} onCancel={() => setConfirmUninstall(false)}>
        <p>Its setup, saved data, schedule and permissions are removed from this device.</p>
      </ConfirmDialog>
    </section>
  );
}
