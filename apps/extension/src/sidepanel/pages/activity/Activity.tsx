// Activity (E8, LLD §4.3, §11.7 #/activity): the ledger grouped by run, each step with its level, risk, the element it
// used and why; screenshots from IndexedDB; and "Left this device", which shows exactly what was sent (E2E-04).
import { useState } from 'react';
import type { ImageRef } from '@once/spec';
import { Badge, Button, EmptyState, LevelBadge, RiskBadge, Screenshot, Skeleton } from '@once/ui';
import type { LedgerEntry } from '../../../shared/messages';
import { useServices } from '../../state/services';
import { when } from '../install/install-flow';
import { useInstalled, useLocalKey } from '../library/installed';
import { groupRuns, leftDeviceOnly, type RunGroup } from './run-watch';
import '../library/lib.css';

const PAGE = 30;

function Shot({ id }: { id: string }) {
  const { screens } = useServices();
  const [img, setImg] = useState<ImageRef | null>();
  if (!screens) return null;
  if (img) return <Screenshot image={img} alt="Screenshot taken during this step" />;
  if (img === null) return <span className="lib-meta">The screenshot is no longer stored.</span>;
  return <Button size="sm" variant="ghost" onClick={() => void screens.get(id).then((x) => setImg(x ?? null))}>Show screenshot</Button>;
}

function Entry({ e }: { e: LedgerEntry }) {
  return (
    <li className="lib-entry" data-step={e.stepId}>
      <span className="once-row">
        <code>{e.stepId}{e.item !== undefined ? ` #${e.item + 1}` : ''}</code>
        <span className="lib-meta">{e.kind}</span>
        <LevelBadge level={e.level} />
        {e.risk && <RiskBadge risk={e.risk} />}
        {e.dryRun && <Badge tone="info">Dry run</Badge>}
        {e.verdict === 'fail' && <Badge tone="danger">Failed checks</Badge>}
        {e.leftDevice && <Badge tone="cloud">Left this device</Badge>}
      </span>
      <span>{e.reason}</span>
      {e.located && <span className="lib-meta">Element: “{e.located.name}” (found by {e.located.level === 'L0' ? 'saved setup' : e.located.level === 'L1' ? 'on-device AI' : 'cloud AI'}, match {Math.round(e.located.score * 100)}%)</span>}
      {e.failedChecks?.length ? <span className="lib-meta">Failed: {e.failedChecks.join(', ')}</span> : null}
      {e.leftDevice && (
        <div>
          <span className="lib-meta">Sent to cloud AI{e.inputChars !== undefined ? ` (${e.inputChars} characters; the first 500 are shown)` : ''}:</span>
          <pre className="once-preview" data-testid="sent-preview">{e.sentPreview ?? ''}</pre>
        </div>
      )}
      {e.screenshotId && <Shot id={e.screenshotId} />}
    </li>
  );
}

function Run({ g, title }: { g: RunGroup; title: string }) {
  const failed = g.entries.some((e) => e.verdict === 'fail');
  return (
    <li className="lib-item" data-run={g.runId}>
      <h2>{title}</h2>
      <p className="once-row lib-meta">
        {when(g.at)} · {g.entries.length} step{g.entries.length === 1 ? '' : 's'}
        {g.dryRun && <Badge tone="info">Dry run</Badge>}
        {g.leftDevice && <Badge tone="cloud">Used cloud AI</Badge>}
        {failed && <Badge tone="danger">Had a failure</Badge>}
      </p>
      <ol className="lib-entries">{g.entries.map((e, i) => <Entry key={`${e.stepId}-${e.item ?? ''}-${i}`} e={e} />)}</ol>
    </li>
  );
}

export function Activity() {
  const ledger = useLocalKey('ledger');
  const installed = useInstalled();
  const [onlyLeft, setOnlyLeft] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const all = groupRuns(ledger.value);
  const groups = onlyLeft ? leftDeviceOnly(all) : all;
  const titleOf = (g: RunGroup) => installed.value?.[g.recipeId]?.recipe.title ?? g.recipeId;

  return (
    <section className="sp-page lib-page">
      <h1>Activity</h1>
      <label className="lib-check">
        <input type="checkbox" checked={onlyLeft} onChange={(e) => setOnlyLeft(e.target.checked)} /> Only what left this device
      </label>
      {!ledger.loaded ? <Skeleton lines={4} label="Loading" />
        : groups.length === 0 ? (
          <EmptyState title={onlyLeft ? 'Nothing left this device' : 'No runs yet'}>
            {onlyLeft ? 'No step has sent anything to cloud AI.' : 'Every step of every run is listed here.'}
          </EmptyState>
        ) : (
          <>
            <ol className="lib-list" aria-label="Runs, newest first">{groups.slice(0, shown).map((g) => <Run key={g.runId} g={g} title={titleOf(g)} />)}</ol>
            {groups.length > shown && <p className="once-row"><Button onClick={() => setShown((n) => n + PAGE)}>Show more</Button></p>}
          </>
        )}
    </section>
  );
}
