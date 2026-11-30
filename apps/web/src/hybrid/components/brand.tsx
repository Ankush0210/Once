// Pieces the marketing site and the app share, so the two read as one product: the run plan of a store item, its
// spec table, and the three levels as a type scale. Styled by marketing/site.css (always loaded with the page).
import type { BuiltinId, CatalogId } from '../catalog';
import { itemFor } from '../items';
import { LevelTag } from './bits';
import { LEVEL_SCALE, RUN_PLAN, STORE_SPECS } from './look';

// Any id that is not a registered item is a built-in (CatalogId has only the two kinds).
const planOf = (id: CatalogId) => itemFor(id)?.plan ?? RUN_PLAN[id as BuiltinId];
const specsOf = (id: CatalogId) => itemFor(id)?.specs ?? STORE_SPECS[id as BuiltinId];

/** Setup → every run → if the page changes, each with the level it uses ("—" when that moment never happens). */
export function RunPlan({ id }: { id: CatalogId }) {
  const plan = planOf(id);
  const cells: [string, typeof plan.setup][] = [['Setup', plan.setup], ['Every run', plan.every], ['If the page changes', plan.changed]];
  return (
    <dl className="s-plan" aria-hidden="true">
      {cells.map(([k, l]) => (
        <div key={k} className={l ? undefined : 's-plan--none'}>
          <dt>{k}</dt>
          <dd>{l ? <LevelTag level={l} size="sm" /> : <span className="s-plan__none">None</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function StoreSpecs({ id }: { id: CatalogId }) {
  return (
    <dl className="s-item__spec">
      {specsOf(id).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

/** The three levels, biggest word first. `compact` is the app's Store header; the site shows the full rows. */
export function LevelScale({ compact = false }: { compact?: boolean }) {
  return (
    <ol className={`s-scale${compact ? ' s-scale--compact' : ''}`} aria-label={compact ? 'Run levels, in the order Once tries them' : undefined}>
      {LEVEL_SCALE.map((s) => (
        <li key={s.level} className={`s-scale__row s-scale__row--${s.level.toLowerCase()}`}>
          <p className="s-scale__cap"><b>{s.level}</b> {s.when}</p>
          <p className="s-scale__word">{s.word}</p>
          {!compact && <p className="s-scale__what">{s.what}</p>}
          <p className={`s-scale__fee${s.fee.length > 3 ? ' s-scale__fee--words' : ''}`}><span>Model fees</span>{s.fee}</p>
        </li>
      ))}
    </ol>
  );
}
