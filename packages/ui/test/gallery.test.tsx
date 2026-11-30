import { fireEvent, render, screen } from '@testing-library/react';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { GalleryPage } from '../src/index';

// axe-core ships with @axe-core/playwright (a root dev dependency); resolve it from there.
const req = createRequire(createRequire(import.meta.url).resolve('@axe-core/playwright'));
const axe = req('axe-core') as {
  run: (ctx: Element, opts: object) => Promise<{ violations: { id: string; impact: string; nodes: { html: string }[] }[] }>;
};

async function seriousIssues(): Promise<string[]> {
  // color-contrast needs real layout; tokens.test.ts checks contrast from the tokens instead.
  const r = await axe.run(document.body, { resultTypes: ['violations'], rules: { 'color-contrast': { enabled: false } } });
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`);
}

describe('GalleryPage', () => {
  it('renders every component section', () => {
    render(<GalleryPage />);
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    for (const name of ['Buttons', 'Badges', 'Step diagram', 'Dialogs', 'Tabs', 'JSON editor', 'Listing cards', 'Quota meter']) {
      expect(headings).toContain(name);
    }
  });

  it('has 0 serious or critical axe issues', async () => {
    render(<GalleryPage />);
    expect(await seriousIssues()).toEqual([]);
  });

  it.each(['Open dialog', 'Open confirm', 'Open consent'])('has 0 serious axe issues with "%s" open', async (button) => {
    render(<GalleryPage />);
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(screen.getByRole(button === 'Open confirm' ? 'alertdialog' : 'dialog')).toBeTruthy();
    expect(await seriousIssues()).toEqual([]);
  });

  it('theme toggle switches data-theme on the root element', () => {
    render(<GalleryPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Dark theme' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    fireEvent.click(screen.getByRole('button', { name: 'Light theme' }));
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
