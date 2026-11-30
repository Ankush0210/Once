import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Badge, LevelBadge, LevelShare, RiskBadge } from '../src/index';

describe('LevelBadge', () => {
  it.each([
    ['L0', 'No model'],
    ['code', 'No model'],
    ['L1', 'On device'],
    ['L2', 'Cloud'],
    ['skipped', 'Skipped'],
  ] as const)('%s reads "%s" with a hidden icon (text, not color alone)', (level, text) => {
    const { container } = render(<LevelBadge level={level} />);
    const badge = container.firstElementChild as HTMLElement;
    expect(badge.textContent).toBe(text);
    const svg = badge.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(badge.getAttribute('title')).toBeTruthy();
  });

  it('levels use different tones', () => {
    const tone = (l: 'L0' | 'L1' | 'L2') => (render(<LevelBadge level={l} />).container.firstElementChild as HTMLElement).className;
    expect(new Set([tone('L0'), tone('L1'), tone('L2')]).size).toBe(3);
  });
});

describe('RiskBadge', () => {
  it.each([
    ['read', 'Read'],
    ['interact', 'Acts'],
    ['commit', 'Asks first'],
  ] as const)('%s reads "%s"', (risk, text) => {
    const { container } = render(<RiskBadge risk={risk} />);
    expect(container.textContent).toBe(text);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Badge', () => {
  it('renders children with the tone class', () => {
    const { container } = render(<Badge tone="warn">Stale</Badge>);
    expect(container.firstElementChild!.className).toContain('once-tone-warn');
    expect(container.textContent).toBe('Stale');
  });
});

describe('LevelShare', () => {
  it('shows each level as a rounded percent with words', () => {
    const { container } = render(<LevelShare share={{ L0: 0.824, L1: 0.15, L2: 0.026 }} />);
    expect(container.textContent).toBe('No model 82% · On device 15% · Cloud 3%');
  });
  it('accepts counts as well as fractions', () => {
    const { container } = render(<LevelShare share={{ L0: 8, L1: 2, L2: 0 }} />);
    expect(container.textContent).toBe('No model 80% · On device 20% · Cloud 0%');
  });
  it('renders nothing for an empty share', () => {
    const { container } = render(<LevelShare share={{ L0: 0, L1: 0, L2: 0 }} />);
    expect(container.textContent).toBe('');
  });
});
