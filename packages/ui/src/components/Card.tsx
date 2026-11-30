import type { ReactNode } from 'react';

export interface CardProps {
  title?: ReactNode;
  headingLevel?: 2 | 3 | 4;
  children?: ReactNode;
  className?: string;
}

export function Card({ title, headingLevel = 3, children, className }: CardProps) {
  const H = `h${headingLevel}` as const;
  return (
    <div className={className ? `once-card ${className}` : 'once-card'}>
      {title !== undefined && <H className="once-card__title">{title}</H>}
      {children}
    </div>
  );
}
