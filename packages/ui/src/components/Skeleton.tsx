export interface SkeletonProps {
  lines?: number;
  width?: string;
  height?: string;
  /** Announced to screen readers while loading; leave out when a parent already announces it. */
  label?: string;
}

export function Skeleton({ lines = 1, width = '100%', height = '1em', label }: SkeletonProps) {
  return (
    <div>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="once-skeleton" aria-hidden="true" style={{ width: i === lines - 1 && lines > 1 ? '60%' : width, height }} />
      ))}
      {label && <span role="status" className="once-sr-only">{label}</span>}
    </div>
  );
}
