// Studio JSON view (card D9): the draft recipe as JSON, in two-way sync with the visual editor (both edit the
// stored draft). Live validation with line markers, Format and Copy. Text that isn't JSON or doesn't have the
// Recipe shape is never saved, so the last valid recipe stays in the draft.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { RecipeSchema, type Issue } from '@once/spec';
import { Button, EmptyState, JsonEditor, parseJson } from '@once/ui';
import { saveRecipe, useAutosave, useDraft } from '../../state/studio-drafts';
import { checkRecipe, issueLine, pathLines, prettyJson } from '../../state/studio-editor';
import { useStudioShell } from '../../state/studio-shell';
import { useStudioServices } from '../../state/studio-test-services';

type Check = { parseError: string } | { parseError?: undefined; value: unknown; issues: Issue[]; shapeOk: boolean };

export function Json({ draftId }: { draftId?: string }) {
  const params = useParams();
  const id = draftId ?? params.draftId ?? '';
  const s = useStudioServices();
  const { toasts } = useStudioShell();
  const { draft, loaded } = useDraft(id);
  const [text, setText] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  // The stored recipe the text was last in sync with; a newer stored version replaces untouched text.
  const synced = useRef<string | null>(null);

  useEffect(() => {
    if (!draft) return;
    const stored = prettyJson(draft.recipe);
    if (text === null || (!dirty && synced.current !== stored && text === synced.current)) setText(stored);
    synced.current = stored;
  }, [draft, text, dirty]);

  const check: Check | null = useMemo(() => {
    if (text === null) return null;
    const p = parseJson(text);
    if (!p.ok) return { parseError: p.error };
    return { value: p.value, issues: checkRecipe(p.value, { allowLocalhost: s.allowLocalhost }), shapeOk: RecipeSchema.safeParse(p.value).success };
  }, [text, s.allowLocalhost]);

  const savable = check && check.parseError === undefined && check.shapeOk ? check.value : undefined;
  useAutosave(dirty ? savable : undefined, async (v) => { await saveRecipe(id, v); setDirty(false); });

  const lines = useMemo(() => (check && check.parseError === undefined && text === prettyJson(check.value) ? pathLines(check.value) : null), [check, text]);

  if (!loaded) return <p role="status">Loading…</p>;
  if (!draft || text === null || !check) return <EmptyState title="Draft not found">It may have been deleted.</EmptyState>;

  const status = check.parseError !== undefined
    ? 'Not saved: this is not valid JSON. The last valid recipe is kept.'
    : !check.shapeOk ? 'Not saved: this is not a recipe yet (see the problems). The last valid recipe is kept.'
      : dirty ? 'Saving…' : check.issues.length ? 'Saved, with problems to fix.' : 'Saved. No problems found.';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toasts.show('Recipe JSON copied.', { tone: 'success' });
    } catch (e) {
      toasts.show(`Could not copy: ${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    }
  };

  return (
    <section aria-labelledby="json-title">
      <h1 id="json-title">JSON</h1>
      <p role="status" data-testid="json-status">{status}</p>
      <div className="once-row" role="group" aria-label="JSON actions">
        <Button onClick={() => { if (check.parseError === undefined) { setText(prettyJson(check.value)); setDirty(true); } }} disabled={check.parseError !== undefined}>Format</Button>
        <Button onClick={() => void copy()}>Copy</Button>
      </div>
      <JsonEditor label="Recipe JSON" value={text} rows={24} onChange={(t) => { setText(t); setDirty(true); }} />
      {check.parseError === undefined && check.issues.length > 0 && (
        <ul aria-label="Validation problems" className="once-issues">
          {check.issues.map((x, k) => {
            const line = lines ? issueLine(lines, x.path) : undefined;
            return <li key={k} data-path={x.path}>{line !== undefined ? <strong>Line {line}: </strong> : null}<code>{x.path || 'recipe'}</code> {x.message}</li>;
          })}
          {!lines && <li className="once-muted">Press Format to see line numbers.</li>}
        </ul>
      )}
    </section>
  );
}
