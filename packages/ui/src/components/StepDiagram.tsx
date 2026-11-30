import { isActStep, isAIStep, staticRisk, type Recipe, type Risk, type StepLevel } from '@once/spec';
import { LEVEL_LOOK } from './LevelBadge';
import { RISK_LOOK } from './RiskBadge';

export interface DiagramStep {
  id: string;
  kind: string;
  level: StepLevel;
  risk: Risk;
  /** Shown instead of "id · kind". */
  label?: string;
}

/**
 * Steps for the diagram. `levels` (measured, e.g. from a run or test report) win; otherwise the
 * expected level: code → no model, act → L0 locators, AI → L0 when compiled, else by route.
 * Only act steps act on pages, so every other step is "read" here.
 */
export function diagramSteps(recipe: Pick<Recipe, 'steps' | 'targets'>, levels: Record<string, StepLevel> = {}): DiagramStep[] {
  return recipe.steps.map((s) => {
    let level: StepLevel = 'code';
    if (isActStep(s)) level = 'L0';
    else if (isAIStep(s)) level = s.compile ? 'L0' : s.route.startsWith('local') ? 'L1' : 'L2';
    return { id: s.id, kind: s.kind, level: levels[s.id] ?? level, risk: isActStep(s) ? staticRisk(s, recipe) : 'read' };
  });
}

const ROW = 64;
const GAP = 20;
const W = 320;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function StepDiagram({ steps }: { steps: DiagramStep[] }) {
  if (!steps.length) return <p className="once-muted">No steps yet.</p>;
  const name = (s: DiagramStep) => s.label ?? `${s.id} · ${s.kind}`;
  const summary = `${steps.length} steps. ` + steps.map((s, i) => `${i + 1}. ${name(s)}: ${LEVEL_LOOK[s.level].text}, ${RISK_LOOK[s.risk].text}`).join('; ');
  const height = steps.length * ROW + (steps.length - 1) * GAP;
  return (
    <div className="once-steps">
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={summary}>
        {steps.map((s, i) => {
          const y = i * (ROW + GAP);
          const level = LEVEL_LOOK[s.level];
          const risk = RISK_LOOK[s.risk];
          return (
            <g key={s.id}>
              {i > 0 && <line className="once-steps__line" x1={W / 2} x2={W / 2} y1={y - GAP} y2={y} strokeWidth={2} />}
              <rect className="once-steps__box" x={1} y={y + 1} width={W - 2} height={ROW - 2} rx={8} strokeWidth={s.risk === 'commit' ? 2.5 : 1} />
              <text className="once-steps__title" x={14} y={y + 24}>{clip(`${i + 1}. ${name(s)}`, 40)}</text>
              <circle className={`once-steps__dot--${level.tone}`} cx={18} cy={y + 44} r={4} />
              <text className="once-steps__meta" x={28} y={y + 48}>{level.text}</text>
              <circle className={`once-steps__dot--${risk.tone}`} cx={W / 2 + 4} cy={y + 44} r={4} />
              <text className="once-steps__meta" x={W / 2 + 14} y={y + 48}>{risk.text}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
