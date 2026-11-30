import type { Level, StepLevel } from '@once/spec';
import { Badge, type Look } from './Badge';

/** Words for each level (HLD §9: text plus icon, never color alone). */
export const LEVEL_LOOK: Record<StepLevel, Look> = {
  L0: { text: 'No model', tone: 'success', icon: 'code', title: 'Plain code, no AI model' },
  code: { text: 'No model', tone: 'success', icon: 'code', title: 'Plain code, no AI model' },
  L1: { text: 'On device', tone: 'info', icon: 'device', title: 'Gemini Nano on this computer' },
  L2: { text: 'Cloud', tone: 'cloud', icon: 'cloud', title: 'Cloud AI, only with your consent' },
  skipped: { text: 'Skipped', tone: 'neutral', icon: 'skip', title: 'This step did not run' },
};

export function LevelBadge({ level }: { level: StepLevel }) {
  const l = LEVEL_LOOK[level];
  return <Badge tone={l.tone} icon={l.icon} title={l.title}>{l.text}</Badge>;
}

/** Share of runs per level, as fractions or counts (listing badge `levelShare`, run totals). */
export function LevelShare({ share }: { share: Record<Level, number> }) {
  const total = share.L0 + share.L1 + share.L2;
  if (total <= 0) return null;
  const pct = (n: number) => `${Math.round((n / total) * 100)}%`;
  return (
    <span className="once-muted">
      {(['L0', 'L1', 'L2'] as const).map((l) => `${LEVEL_LOOK[l].text} ${pct(share[l])}`).join(' · ')}
    </span>
  );
}
