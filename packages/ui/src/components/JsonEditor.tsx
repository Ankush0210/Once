import { useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { err, ok, type Result } from '@once/spec';
import { Button } from './Button';

export type JsonParse = Result<unknown, string>;

export interface JsonEditorProps {
  label: string;
  value: string;
  onChange: (text: string, parsed: JsonParse) => void;
  readOnly?: boolean;
  rows?: number;
}

export function parseJson(text: string): JsonParse {
  try {
    return ok(JSON.parse(text) as unknown);
  } catch (e) {
    return err(`Invalid JSON: ${(e as Error).message}`);
  }
}

const INDENT = '  ';

/**
 * Plain textarea for JSON. Tab indents; Esc then Tab (or Shift+Tab) leaves, so keyboard users are never trapped.
 * Empty text counts as "nothing yet", not an error.
 */
export function JsonEditor({ label, value, onChange, readOnly = false, rows = 14 }: JsonEditorProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const ref = useRef<HTMLTextAreaElement>(null);
  const released = useRef(false);
  const caret = useRef<number | null>(null);
  const parsed = value.trim() ? parseJson(value) : null;
  const invalid = parsed !== null && !parsed.ok;

  useLayoutEffect(() => {
    if (caret.current === null || !ref.current) return;
    ref.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);

  const emit = (text: string) => onChange(text, parseJson(text));

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      released.current = true;
      return;
    }
    const release = released.current;
    released.current = false;
    if (e.key !== 'Tab' || e.shiftKey || release || readOnly) return;
    e.preventDefault();
    const el = e.currentTarget;
    const { selectionStart: s, selectionEnd: end } = el;
    caret.current = s + INDENT.length;
    emit(value.slice(0, s) + INDENT + value.slice(end));
  };

  const format = () => {
    if (parsed?.ok) emit(JSON.stringify(parsed.value, null, 2));
  };

  return (
    <div className="once-field">
      <label htmlFor={id}>{label}</label>
      <textarea
        ref={ref} id={id} className="once-json" value={value} rows={rows} readOnly={readOnly} spellCheck={false}
        aria-invalid={invalid} aria-describedby={invalid ? `${hintId} ${errorId}` : hintId}
        onChange={(e) => emit(e.target.value)} onKeyDown={onKeyDown}
      />
      <span id={hintId} className="once-field__hint">
        {readOnly ? 'Read only.' : 'Tab indents. Press Esc then Tab to move on.'}
      </span>
      {invalid && <span id={errorId} role="alert" className="once-field__error">{parsed.error}</span>}
      {!readOnly && (
        <div className="once-row">
          <Button size="sm" onClick={format} disabled={!parsed?.ok}>Format</Button>
        </div>
      )}
    </div>
  );
}
