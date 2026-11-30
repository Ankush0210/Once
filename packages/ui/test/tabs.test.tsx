import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Tabs } from '../src/index';

const TABS = [
  { id: 'build', label: 'Build', content: 'Build panel' },
  { id: 'tests', label: 'Tests', content: 'Tests panel' },
  { id: 'debug', label: 'Debug', content: 'Debug panel' },
];

describe('Tabs', () => {
  it('renders a labelled tablist with one selected tab and its panel', () => {
    render(<Tabs label="Studio" tabs={TABS} />);
    expect(screen.getByRole('tablist', { name: 'Studio' })).toBeTruthy();
    const build = screen.getByRole('tab', { name: 'Build' });
    expect(build.getAttribute('aria-selected')).toBe('true');
    expect(build.tabIndex).toBe(0);
    expect(screen.getByRole('tab', { name: 'Tests' }).tabIndex).toBe(-1);
    const panel = screen.getByRole('tabpanel', { name: 'Build' });
    expect(panel.textContent).toBe('Build panel');
    expect(build.getAttribute('aria-controls')).toBe(panel.id);
  });

  it('arrow keys move focus and selection, wrapping at the ends', () => {
    const onChange = vi.fn();
    render(<Tabs label="Studio" tabs={TABS} onChange={onChange} />);
    const build = screen.getByRole('tab', { name: 'Build' });
    build.focus();
    fireEvent.keyDown(build, { key: 'ArrowRight' });
    const tests = screen.getByRole('tab', { name: 'Tests' });
    expect(document.activeElement).toBe(tests);
    expect(tests.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').textContent).toBe('Tests panel');
    expect(onChange).toHaveBeenLastCalledWith('tests');
    fireEvent.keyDown(tests, { key: 'ArrowLeft' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Debug' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(build);
  });

  it('Home and End jump to the first and last tab', () => {
    render(<Tabs label="Studio" tabs={TABS} />);
    const build = screen.getByRole('tab', { name: 'Build' });
    fireEvent.keyDown(build, { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Debug' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(build.getAttribute('aria-selected')).toBe('true');
  });

  it('click selects; a controlled value is respected', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Tabs label="Studio" tabs={TABS} value="debug" onChange={onChange} />);
    expect(screen.getByRole('tabpanel').textContent).toBe('Debug panel');
    fireEvent.click(screen.getByRole('tab', { name: 'Tests' }));
    expect(onChange).toHaveBeenCalledWith('tests');
    expect(screen.getByRole('tabpanel').textContent).toBe('Debug panel');
    rerender(<Tabs label="Studio" tabs={TABS} value="tests" onChange={onChange} />);
    expect(screen.getByRole('tabpanel').textContent).toBe('Tests panel');
  });

  it('the panel is focusable so keyboard users can reach its content', () => {
    render(<Tabs label="Studio" tabs={TABS} />);
    expect(screen.getByRole('tabpanel').tabIndex).toBe(0);
  });
});
