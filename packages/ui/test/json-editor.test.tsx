import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { JsonEditor, type JsonParse } from '../src/index';

function Harness({ initial, onParsed = () => {} }: { initial: string; onParsed?: (p: JsonParse) => void }) {
  const [text, setText] = useState(initial);
  return <JsonEditor label="Recipe JSON" value={text} onChange={(t, p) => { setText(t); onParsed(p); }} />;
}
const box = () => screen.getByLabelText('Recipe JSON') as HTMLTextAreaElement;

describe('JsonEditor', () => {
  it('is a labelled textarea with a keyboard hint', () => {
    render(<Harness initial="{}" />);
    const hint = document.getElementById(box().getAttribute('aria-describedby')!.split(' ')[0]!);
    expect(hint?.textContent).toMatch(/Esc then Tab/);
  });

  it('shows a parse error and marks the field invalid', () => {
    const onParsed = vi.fn();
    render(<Harness initial="{}" onParsed={onParsed} />);
    fireEvent.change(box(), { target: { value: '{"a": }' } });
    expect(box().getAttribute('aria-invalid')).toBe('true');
    const err = screen.getByRole('alert');
    expect(err.textContent).toMatch(/Invalid JSON/);
    expect(box().getAttribute('aria-describedby')).toContain(err.id);
    expect(onParsed.mock.lastCall![0].ok).toBe(false);
  });

  it('reports parsed values when valid', () => {
    const onParsed = vi.fn();
    render(<Harness initial="" onParsed={onParsed} />);
    fireEvent.change(box(), { target: { value: '{"a": [1, 2]}' } });
    expect(onParsed).toHaveBeenLastCalledWith({ ok: true, value: { a: [1, 2] } });
    expect(box().getAttribute('aria-invalid')).toBe('false');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Tab inserts two spaces at the caret', () => {
    render(<Harness initial="{}" />);
    const el = box();
    el.focus();
    el.setSelectionRange(1, 1);
    const notPrevented = fireEvent.keyDown(el, { key: 'Tab' });
    expect(notPrevented).toBe(false);
    expect(box().value).toBe('{  }');
    expect(box().selectionStart).toBe(3);
  });

  it('Esc then Tab leaves the editor (no keyboard trap); Shift+Tab always leaves', () => {
    render(<Harness initial="{}" />);
    const el = box();
    fireEvent.keyDown(el, { key: 'Escape' });
    expect(fireEvent.keyDown(el, { key: 'Tab' })).toBe(true);
    expect(box().value).toBe('{}');
    expect(fireEvent.keyDown(el, { key: 'Tab', shiftKey: true })).toBe(true);
    // The release lasts for one Tab only.
    expect(fireEvent.keyDown(el, { key: 'Tab' })).toBe(false);
  });

  it('Format pretty-prints valid JSON and is disabled for invalid JSON', () => {
    render(<Harness initial='{"a":1}' />);
    fireEvent.click(screen.getByRole('button', { name: 'Format' }));
    expect(box().value).toBe('{\n  "a": 1\n}');
    fireEvent.change(box(), { target: { value: '{' } });
    expect((screen.getByRole('button', { name: 'Format' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('read-only mode does not edit on Tab and hides Format', () => {
    render(<JsonEditor label="Recipe JSON" value="{}" readOnly onChange={() => {}} />);
    expect(fireEvent.keyDown(box(), { key: 'Tab' })).toBe(true);
    expect(box().readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Format' })).toBeNull();
  });
});
