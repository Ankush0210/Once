import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons';

export type Tone = 'neutral' | 'info' | 'success' | 'warn' | 'danger' | 'cloud';

export interface BadgeProps {
  tone?: Tone;
  icon?: IconName;
  title?: string;
  children: ReactNode;
}

export function Badge({ tone = 'neutral', icon, title, children }: BadgeProps) {
  return (
    <span className={`once-badge once-tone-${tone}`} title={title}>
      {icon && <Icon name={icon} />}
      {children}
    </span>
  );
}

export interface Look { text: string; tone: Tone; icon: IconName; title: string }
