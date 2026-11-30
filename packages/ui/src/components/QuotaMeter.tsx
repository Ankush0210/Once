import { useId } from 'react';

export interface QuotaMeterProps {
  label: string;
  used: number;
  limit: number;
}

export function QuotaMeter({ label, used, limit }: QuotaMeterProps) {
  const id = useId();
  const left = Math.max(limit - used, 0);
  return (
    <div className="once-quota">
      <div className="once-row" style={{ justifyContent: 'space-between' }}>
        <label htmlFor={id}>{label}</label>
        <span className="once-muted">{left} of {limit} left</span>
      </div>
      <meter id={id} min={0} max={limit} value={Math.min(used, limit)} low={limit * 0.7} high={limit * 0.9} optimum={0} />
    </div>
  );
}
