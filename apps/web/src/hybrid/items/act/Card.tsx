// The installed card line of a web-app task: where it may act, what it never does without you, and the hand-off.
import { Button } from '@once/ui';
import { useState } from 'react';
import { OIcon } from '../../components/icons';
import { openActInstall } from './handoff';
import { ACT_TASKS, type ActRecipeId } from './tasks';

// The extension falls back to a new tab when the side panel cannot open, and replies ok either way.
export const OPENED = 'Once opened its install screen, in the side panel or a new tab. Finish there.';

export function ActCard({ recipeId }: { recipeId: ActRecipeId }) {
  const task = ACT_TASKS[recipeId];
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState('');

  async function open() {
    setBusy(true);
    const r = await openActInstall(recipeId);
    setSay(r.ok ? OPENED : r.error);
    setBusy(false);
  }

  return (
    <div>
      <p className="o-small o-iconline"><OIcon name="shield" size={14} />Runs in the Once extension, only on {task.recipe.sites!.join(', ')}</p>
      <p className="o-small">Install takes it through a dry run first. {task.guard}</p>
      <details>
        <summary className="o-small">What you do in the side panel</summary>
        <ol className="o-small">{task.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      </details>
      <p>
        <Button size="sm" aria-disabled={busy || undefined} onClick={() => { if (!busy) void open(); }}>
          <OIcon name="external" />Open in the Once side panel
        </Button>
      </p>
      <p role="status" className="o-small">{say}</p>
    </div>
  );
}
