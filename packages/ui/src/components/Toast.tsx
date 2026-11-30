import { useEffect, type ReactNode } from 'react';
import type { Tone } from './Badge';

export interface ToastProps {
  tone?: Tone;
  children: ReactNode;
  onDismiss?: () => void;
  /** Auto-dismiss after this many ms (needs onDismiss). Errors should stay until dismissed. */
  timeoutMs?: number;
}

export function Toast({ tone = 'info', children, onDismiss, timeoutMs }: ToastProps) {
  useEffect(() => {
    if (!timeoutMs || !onDismiss) return;
    const t = setTimeout(onDismiss, timeoutMs);
    return () => clearTimeout(t);
  }, [timeoutMs, onDismiss]);

  return (
    <div className={`once-toast once-tone-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <span>{children}</span>
      {onDismiss && (
        <button type="button" className="once-btn once-btn--ghost once-btn--sm" aria-label="Dismiss" onClick={onDismiss}>
          <span aria-hidden="true">×</span>
        </button>
      )}
    </div>
  );
}
