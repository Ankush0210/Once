import { useId } from 'react';

export interface RatingProps {
  label: string;
  /** 0 means not chosen yet. */
  value: number;
  onChange: (value: number) => void;
}

/** Star input built on native radios, so arrow keys and screen readers work without extra code. */
export function Rating({ label, value, onChange }: RatingProps) {
  const name = useId();
  return (
    <fieldset className="once-rating">
      <legend>{label}</legend>
      <span className="once-rating__stars">
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n}>
            <input
              className="once-sr-only" type="radio" id={`${name}-${n}`} name={name} value={n}
              aria-label={`${n} star${n === 1 ? '' : 's'}`} checked={value === n} onChange={() => onChange(n)}
            />
            <label htmlFor={`${name}-${n}`} className={n <= value ? 'is-on' : undefined}>
              <span aria-hidden="true">★</span>
            </label>
          </span>
        ))}
      </span>
    </fieldset>
  );
}
