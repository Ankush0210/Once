// Studio visual editor (card D8): step list (add, remove, reorder, duplicate), a form per step kind generated from
// the catalog's params schemas, targets, inputs, trigger and setup editors, validator issues inline at their path,
// and level and risk badges per step. Edits autosave to the draft whenever the recipe has the Recipe shape.
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  CATALOG, RecipeSchema, ROUTES, RISKS, STEP_KINDS, isAIStep, isActStep, isKnownKind, type AIStep, type ActStep, type Issue,
  type Json, type Recipe, type Step, type StepKind,
} from '@once/spec';
import { Button, EmptyState, LevelBadge, RiskBadge, StepDiagram, diagramSteps, type DiagramStep } from '@once/ui';
import { saveRecipe, useAutosave, useDraft } from '../../state/studio-drafts';
import {
  addStep, asText, changeKind, checkRecipe, duplicateStep, issuesAt, measuredLevels, moveStep, paramFields, recipeIssues,
  removeStep, replaceStep, setField, setParam, type FieldSpec,
} from '../../state/studio-editor';
import { useStudioServices } from '../../state/studio-test-services';
import {
  BoolField, CheckField, DetailsSection, InputsSection, JsonField, NumberField, SelectField, SetupSection, TargetsSection,
  TextField, TriggerSection,
} from './editor-parts';

const FAMILIES = [
  { label: 'Code (no model)', kinds: STEP_KINDS.filter((k) => CATALOG[k].family === 'code') },
  { label: 'AI', kinds: STEP_KINDS.filter((k) => CATALOG[k].family === 'ai') },
  { label: 'Act on a page', kinds: STEP_KINDS.filter((k) => CATALOG[k].family === 'act') },
];

function KindOptions() {
  return <>{FAMILIES.map((f) => <optgroup key={f.label} label={f.label}>{f.kinds.map((k) => <option key={k} value={k}>{k}</option>)}</optgroup>)}</>;
}

function ParamField({ f, step, path, issues, onChange }: { f: FieldSpec; step: Step; path: string; issues: Issue[]; onChange: (s: Step) => void }) {
  const v = (step as { with?: Record<string, Json> }).with?.[f.name];
  const label = `${f.name}${f.optional ? ' (optional)' : ''}`;
  const put = (x: Json | undefined) => onChange(setParam(step, f.name, x));
  switch (f.type) {
    case 'number': return <NumberField label={label} path={path} issues={issues} value={v} onChange={put} />;
    case 'bool': return <BoolField label={label} path={path} issues={issues} value={v} optional={f.optional} onChange={put} />;
    case 'enum': return <SelectField label={label} path={path} issues={issues} value={v === undefined ? undefined : String(v)} options={f.options ?? []} {...(f.optional ? { blank: 'Not set' } : {})} onChange={put} />;
    case 'json': return <JsonField label={label} path={path} issues={issues} value={v} loose={step.kind !== 'act.sequence'} rows={step.kind === 'act.sequence' ? 8 : 2} onChange={put} />;
    default: return <TextField label={label} path={path} issues={issues} value={asText(v)} onChange={(t) => put(t === '' && f.optional ? undefined : t)} />;
  }
}

interface StepCardProps {
  step: Step; index: number; count: number; recipe: Recipe; issues: Issue[]; badge?: DiagramStep;
  onChange: (s: Step) => void; onMove: (d: -1 | 1) => void; onDuplicate: () => void; onRemove: () => void;
}

/** Fields a step card renders itself; other issues at the step are listed at its top. */
const STEP_FIELDS = ['id', 'kind', 'if', 'forEach', 'confirm', 'target', 'risk', 'timeoutMs', 'instruction', 'input', 'image', 'route',
  'output', 'checks', 'examples', 'compile', 'maxInputChars'];

function StepCard({ step, index: i, count, recipe, issues, badge, onChange, onMove, onDuplicate, onRemove }: StepCardProps) {
  const p = `steps.${i}`;
  const entry = isKnownKind(step.kind) ? CATALOG[step.kind] : undefined;
  const ai = isAIStep(step) ? step : undefined;
  const act = isActStep(step) ? (step as ActStep) : undefined;
  const fields = ai ? [] : paramFields(step.kind);
  const rendered = [...STEP_FIELDS, ...fields.map((f) => `with.${f.name}`)].map((x) => `${p}.${x}`);
  const rest = issuesAt(issues, p).filter((x) => !rendered.some((r) => x.path === r || x.path.startsWith(`${r}.`)));
  const setAI = (k: keyof AIStep, v: Json | undefined) => onChange(setField(step, k, v));
  const label = `Step ${i + 1}: ${step.id}`;

  return (
    <li className="once-card" data-step={step.id} aria-label={label}>
      <div className="once-row">
        <strong>{i + 1}. {step.id}</strong> <span className="once-muted">{step.kind}</span>
        {badge && <><LevelBadge level={badge.level} /><RiskBadge risk={badge.risk} /></>}
      </div>
      <div className="once-row" role="group" aria-label={`Actions for ${label}`}>
        <Button size="sm" variant="ghost" onClick={() => onMove(-1)} disabled={i === 0} aria-label={`Move ${step.id} up`}>Up</Button>
        <Button size="sm" variant="ghost" onClick={() => onMove(1)} disabled={i === count - 1} aria-label={`Move ${step.id} down`}>Down</Button>
        <Button size="sm" variant="ghost" onClick={onDuplicate} aria-label={`Duplicate ${step.id}`}>Duplicate</Button>
        <Button size="sm" variant="ghost" onClick={onRemove} disabled={count === 1} aria-label={`Remove ${step.id}`}>Remove</Button>
      </div>
      {rest.length > 0 && <ul aria-label={`Problems in ${step.id}`}>{rest.map((x, k) => <li key={k} className="once-field__error">{x.path}: {x.message}</li>)}</ul>}
      <div className="once-row">
        <TextField label="Step id" path={`${p}.id`} issues={issues} value={step.id} onChange={(v) => onChange({ ...step, id: v } as Step)} />
        <div className="once-field">
          <label htmlFor={`kind-${i}`}>Kind</label>
          <select id={`kind-${i}`} value={step.kind} onChange={(e) => onChange(changeKind(step, e.target.value as StepKind, recipe))}>
            {!entry && <option value={step.kind}>{step.kind} (unknown)</option>}
            <KindOptions />
          </select>
        </div>
      </div>

      {ai && <>
        <TextField label="Instruction" path={`${p}.instruction`} issues={issues} long value={ai.instruction} onChange={(v) => onChange({ ...ai, instruction: v })} />
        <TextField label="Input" path={`${p}.input`} issues={issues} value={ai.input} hint="A template, e.g. {{steps.page.text}}" onChange={(v) => onChange({ ...ai, input: v })} />
        <div className="once-row">
          <SelectField label="Route" path={`${p}.route`} issues={issues} value={ai.route} options={ROUTES} onChange={(v) => onChange({ ...ai, route: (v ?? 'local_first') as AIStep['route'] })} />
          <NumberField label="Max input characters" path={`${p}.maxInputChars`} issues={issues} value={ai.maxInputChars} onChange={(v) => setAI('maxInputChars', v)} />
        </div>
        <TextField label="Image (optional)" path={`${p}.image`} issues={issues} value={ai.image} onChange={(v) => setAI('image', v)} />
        <JsonField label="Output schema (JSON)" path={`${p}.output`} issues={issues} value={ai.output as unknown as Json} rows={6} onChange={(v) => setAI('output', v)} />
        <JsonField label="Checks (JSON)" path={`${p}.checks`} issues={issues} value={ai.checks as unknown as Json} onChange={(v) => setAI('checks', v ?? [])} />
        <JsonField label="Examples (JSON, up to 3)" path={`${p}.examples`} issues={issues} value={ai.examples as unknown as Json | undefined} onChange={(v) => setAI('examples', v)} />
        <JsonField label="Compile to rules (JSON, optional)" path={`${p}.compile`} issues={issues} value={ai.compile as unknown as Json | undefined} onChange={(v) => setAI('compile', v)} />
      </>}

      {act && entry?.target && entry.target !== 'none' && (
        <SelectField label="Target" path={`${p}.target`} issues={issues} value={act.target} options={Object.keys(recipe.targets ?? {})}
          {...(entry.target === 'optional' ? { blank: 'None' } : {})} onChange={(v) => onChange(setField(act, 'target', v))} />
      )}
      {!ai && (fields.length
        ? fields.map((f) => <ParamField key={f.name} f={f} step={step} path={`${p}.with.${f.name}`} issues={issues} onChange={onChange} />)
        : <p className="once-muted">This step has no settings.</p>)}
      {act && (
        <div className="once-row">
          <SelectField label="Risk" path={`${p}.risk`} issues={issues} value={act.risk} options={RISKS} blank="From the catalog" onChange={(v) => onChange(setField(act, 'risk', v))} />
          <NumberField label="Timeout (ms)" path={`${p}.timeoutMs`} issues={issues} value={act.timeoutMs} onChange={(v) => onChange(setField(act, 'timeoutMs', v))} />
        </div>
      )}
      {entry?.family === 'code' && entry.sideEffect && (
        <CheckField label="Ask before this step runs (needed for side effects)" checked={(step as { confirm?: boolean }).confirm === true}
          onChange={(v) => onChange(setField(step, 'confirm', v || undefined))} />
      )}
      <div className="once-row">
        <TextField label="Only if (template, optional)" path={`${p}.if`} issues={issues} value={step.if} onChange={(v) => onChange(setField(step, 'if', v))} />
        <TextField label="For each (template, optional)" path={`${p}.forEach`} issues={issues} value={step.forEach} onChange={(v) => onChange(setField(step, 'forEach', v))} />
      </div>
    </li>
  );
}

export function Editor({ draftId }: { draftId?: string }) {
  const params = useParams();
  const id = draftId ?? params.draftId ?? '';
  const s = useStudioServices();
  const { draft, loaded } = useDraft(id);
  const [work, setWork] = useState<Recipe | null>(null);
  const [dirty, setDirty] = useState(false);
  const [newKind, setNewKind] = useState<StepKind>('code.fetch_page');

  useEffect(() => { if (draft && !work) setWork(draft.recipe); }, [draft, work]);

  const issues = useMemo(() => (work ? checkRecipe(work, { allowLocalhost: s.allowLocalhost }) : []), [work, s.allowLocalhost]);
  const shapeOk = useMemo(() => !!work && RecipeSchema.safeParse(work).success, [work]);
  useAutosave(dirty && shapeOk && work ? work : undefined, async (r) => { await saveRecipe(id, r); setDirty(false); });

  const badges = useMemo(() => {
    if (!work) return [];
    try { return diagramSteps(work, measuredLevels(draft?.lastReport?.cases)); } catch { return []; }
  }, [work, draft?.lastReport]);

  if (!loaded) return <p role="status">Loading…</p>;
  if (!draft || !work) return <EmptyState title="Draft not found">It may have been deleted.</EmptyState>;

  const edit = (fn: (r: Recipe) => Recipe) => { setWork((w) => (w ? fn(w) : w)); setDirty(true); };
  const top = recipeIssues(issues);
  const status = !shapeOk
    ? 'Not saved: fix the problems marked below. The last saved version is kept.'
    : dirty ? 'Saving…' : issues.length ? 'Saved. Fix the problems below before testing or publishing.' : 'Saved. No problems found.';

  return (
    <section aria-labelledby="edit-title">
      <h1 id="edit-title">Edit</h1>
      <p role="status" data-testid="save-status">{status}</p>
      {issues.length > 0 && (
        <details open={top.length > 0}>
          <summary>{issues.length === 1 ? '1 problem' : `${issues.length} problems`}</summary>
          <ul aria-label="All problems">{issues.map((x, k) => <li key={k}><code>{x.path || 'recipe'}</code> {x.message}</li>)}</ul>
        </details>
      )}
      {badges.length > 0 && <StepDiagram steps={badges} />}

      <fieldset>
        <legend>Steps</legend>
        <ol aria-label="Steps">
          {work.steps.map((st, i) => (
            <StepCard
              key={i} step={st} index={i} count={work.steps.length} recipe={work} issues={issues} badge={badges.find((b) => b.id === st.id)}
              onChange={(next) => edit((r) => replaceStep(r, i, next))}
              onMove={(d) => edit((r) => moveStep(r, i, d))}
              onDuplicate={() => edit((r) => duplicateStep(r, i))}
              onRemove={() => edit((r) => removeStep(r, i))}
            />
          ))}
        </ol>
        <div className="once-row">
          <div className="once-field">
            <label htmlFor="new-step-kind">New step kind</label>
            <select id="new-step-kind" value={newKind} onChange={(e) => setNewKind(e.target.value as StepKind)}><KindOptions /></select>
          </div>
          <Button onClick={() => edit((r) => addStep(r, newKind))}>Add step</Button>
        </div>
      </fieldset>

      <DetailsSection r={work} issues={issues} edit={edit} />
      <TriggerSection r={work} issues={issues} edit={edit} />
      <InputsSection r={work} issues={issues} edit={edit} />
      <TargetsSection r={work} issues={issues} edit={edit} />
      <SetupSection r={work} issues={issues} edit={edit} />
    </section>
  );
}
