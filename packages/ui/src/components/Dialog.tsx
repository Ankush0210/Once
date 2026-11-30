import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

export interface DialogProps {
  open: boolean;
  title: string;
  /** Short text linked with aria-describedby. */
  description?: ReactNode;
  /** Called on Escape and backdrop click. */
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  /** Element focused on open; defaults to the first focusable element. */
  initialFocus?: RefObject<HTMLElement | null>;
  role?: 'dialog' | 'alertdialog';
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const focusables = (el: HTMLElement | null) => (el ? Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)) : []);

/** Modal dialog: focus moves in on open, Tab is trapped, Escape closes, focus returns to the opener. */
export function Dialog({ open, title, description, onClose, children, footer, initialFocus, role = 'dialog' }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const focusIn = () => (initialFocus?.current ?? focusables(ref.current)[0] ?? ref.current)?.focus();
    focusIn();
    // Pull focus back if anything outside (a click, a script) takes it while the dialog is open.
    const onFocus = (e: FocusEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) focusIn();
    };
    document.addEventListener('focusin', onFocus);
    return () => {
      document.removeEventListener('focusin', onFocus);
      opener?.focus?.();
    };
  }, [open, initialFocus]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = focusables(ref.current);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return e.preventDefault();
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div className="once-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref} className="once-dialog" role={role} aria-modal="true" aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined} tabIndex={-1} onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className="once-dialog__title">{title}</h2>
        {description && <p id={descId}>{description}</p>}
        {children}
        {footer && <div className="once-dialog__footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
