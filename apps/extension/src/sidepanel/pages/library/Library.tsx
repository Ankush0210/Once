// Library (E7, LLD §11.7 #/library): installed automations with on/off, next run and the last result's level.
import { Link, useNavigate } from 'react-router-dom';
import { Badge, Button, EmptyState, LevelBadge, Skeleton } from '@once/ui';
import type { InstalledRecipe, ScheduleEntry, UpdateFlag } from '../../../shared/keys';
import { useServices } from '../../state/services';
import { initialValues, inputDefs, parseInputs, scheduleText, when } from '../install/install-flow';
import { lastRuns, setEnabled, useInstalled, useLocalKey, type LastRun } from './installed';
import './lib.css';

export function nextRunText(inst: InstalledRecipe, s: ScheduleEntry | undefined): string {
  if (inst.recipe.trigger.type !== 'schedule') return scheduleText(inst.recipe.trigger);
  if (!inst.enabled) return 'Off: it will not run on its schedule';
  if (inst.recipe.kind === 'act' && !inst.unattended) return 'Runs when you start it (unattended is off)';
  return s ? `Next run ${when(s.nextAt)}` : scheduleText(inst.recipe.trigger);
}

export function LastResult({ last }: { last: LastRun | undefined }) {
  if (!last) return <span className="lib-meta">Not run yet</span>;
  return (
    <span className="once-row lib-meta">
      Last run {when(last.at)}{last.dryRun ? ' (dry run)' : ''}
      {last.level && <LevelBadge level={last.level} />}
      {last.failed && <Badge tone="danger">Had a failure</Badge>}
    </span>
  );
}

/** The recipe asks for something each run (a required run input without a default), so it starts from its page. */
export function needsRunInputs(inst: InstalledRecipe): boolean {
  const defs = inputDefs(inst.recipe, 'run');
  return defs.length > 0 && !parseInputs(defs, initialValues(defs)).ok;
}

/** Labels of required install settings that are not filled in (e.g. a starter recipe that was never set up). */
export function missingSettings(inst: InstalledRecipe): string[] {
  const defs = inputDefs(inst.recipe, 'install');
  const r = parseInputs(defs, initialValues(defs, inst.inputs));
  return r.ok ? [] : defs.filter((d) => r.error[d.key]).map((d) => d.label);
}

/** A store update that waits for the person (more access, new settings or a new setup). */
export function UpdateNote({ id, flag }: { id: string; flag: UpdateFlag | undefined }) {
  if (!flag) return null;
  return (
    <p className="once-row lib-meta" data-testid="update-available">
      <Badge tone="warn">Update {flag.version} needs your OK</Badge> <Link to={`/install/${id}`}>Review update</Link>
    </p>
  );
}

export function OnOff({ inst }: { inst: InstalledRecipe }) {
  const { toasts } = useServices();
  const navigate = useNavigate();
  const toggle = () => {
    const missing = inst.enabled ? [] : missingSettings(inst);
    if (missing.length) {
      // Turning it on would start scheduled runs that can only fail: fill in the settings first.
      toasts.show(`Set up ${inst.recipe.title} first: ${missing.join(', ')}`, { tone: 'danger' });
      navigate(`/library/${inst.recipe.id}`);
      return;
    }
    void setEnabled(inst.recipe.id, !inst.enabled);
  };
  return (
    <button type="button" role="switch" aria-checked={inst.enabled} className="once-btn once-btn--sm"
      aria-label={`${inst.recipe.title} is ${inst.enabled ? 'on' : 'off'}`} onClick={toggle}>
      {inst.enabled ? 'On' : 'Off'}
    </button>
  );
}

export function Library() {
  const { runs, toasts } = useServices();
  const navigate = useNavigate();
  const installed = useInstalled();
  const schedules = useLocalKey('schedules');
  const ledger = useLocalKey('ledger');
  const updates = useLocalKey('updates');
  const list = Object.values(installed.value ?? {}).sort((a, b) => a.recipe.title.localeCompare(b.recipe.title));
  const last = lastRuns(ledger.value);

  const runNow = async (inst: InstalledRecipe) => {
    if (needsRunInputs(inst)) {
      toasts.show(`${inst.recipe.title} needs a few details for each run`, { tone: 'info' });
      navigate(`/library/${inst.recipe.id}`);
      return;
    }
    const r = await runs.start(inst.recipe.id, { mode: 'foreground' });
    toasts.show(r.ok ? `${inst.recipe.title} started` : r.error.message, { tone: r.ok ? 'info' : 'danger' });
  };

  return (
    <section className="sp-page lib-page">
      <h1>Library</h1>
      {!installed.loaded ? <Skeleton lines={3} label="Loading" />
        : list.length === 0 ? <EmptyState title="Nothing installed yet" action={<Link to="/store">Browse the store</Link>}>Automations you install show up here.</EmptyState>
          : (
            <ul className="lib-list">
              {list.map((inst) => (
                <li key={inst.recipe.id} className="lib-item" data-recipe={inst.recipe.id}>
                  <h2><Link to={`/library/${inst.recipe.id}`}>{inst.recipe.title}</Link></h2>
                  <p className="lib-meta">Version {inst.version} · {nextRunText(inst, schedules.value?.[inst.recipe.id])}</p>
                  <LastResult last={last[inst.recipe.id]} />
                  <UpdateNote id={inst.recipe.id} flag={updates.value?.flagged[inst.recipe.id]} />
                  <p className="once-row">
                    <OnOff inst={inst} />
                    <Button size="sm" onClick={() => void runNow(inst)}>Run now</Button>
                  </p>
                </li>
              ))}
            </ul>
          )}
    </section>
  );
}
