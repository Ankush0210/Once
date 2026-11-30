import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({ title, children, action }: EmptyStateProps) {
  return (
    <div className="once-empty">
      <h3 className="once-empty__title">{title}</h3>
      {children && <p className="once-muted">{children}</p>}
      {action}
    </div>
  );
}
