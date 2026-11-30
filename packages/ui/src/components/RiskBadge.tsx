import type { Risk } from '@once/spec';
import { Badge, type Look } from './Badge';

export const RISK_LOOK: Record<Risk, Look> = {
  read: { text: 'Read', tone: 'neutral', icon: 'eye', title: 'Only reads; changes nothing' },
  interact: { text: 'Acts', tone: 'warn', icon: 'pointer', title: 'Clicks or types on a page you allowed' },
  commit: { text: 'Asks first', tone: 'danger', icon: 'shield', title: 'Irreversible; always asks you first' },
};

export function RiskBadge({ risk }: { risk: Risk }) {
  const r = RISK_LOOK[risk];
  return <Badge tone={r.tone} icon={r.icon} title={r.title}>{r.text}</Badge>;
}
