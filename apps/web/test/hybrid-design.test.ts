// The Once page design layer (src/hybrid/hybrid.css): AA contrast for the pairs the page uses, in both themes,
// and the two dark blocks kept identical. Same approach as packages/ui/test/tokens.test.ts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, '../src/hybrid/hybrid.css'), 'utf8');
const uiTokens = readFileSync(resolve(import.meta.dirname, '../../../packages/ui/src/tokens.css'), 'utf8');

function block(source: string, selector: string): Record<string, string> {
  const start = source.indexOf(selector + ' {');
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = source.slice(start + selector.length + 2, source.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

const DARK_MEDIA = ":root:not([data-theme='light'])";
const DARK_FORCED = ":root[data-theme='dark']";
// The status tones come from @once/ui; the page reuses them.
const ui = { light: block(uiTokens, ':root'), dark: { ...block(uiTokens, ':root'), ...block(uiTokens, DARK_FORCED) } };
const light = { ...ui.light, ...block(css, ':root') };
const darkMedia = block(css, DARK_MEDIA);
const darkForced = block(css, DARK_FORCED);
// Light is the base; @once/ui's dark tones then the page's dark block override it (in that order, as in the cascade).
const dark = { ...light, ...ui.dark, ...darkForced };

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a 6-digit hex color: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1]!.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}
/** Follows var(--x) references (the bridge) to a hex value. */
function color(theme: Record<string, string>, name: string): string {
  let v = theme[name];
  for (let i = 0; v && i < 5; i++) {
    const ref = /^var\(--([\w-]+)\)$/.exec(v);
    if (!ref) break;
    v = theme[ref[1]!];
  }
  if (!v) throw new Error(`--${name} is not defined`);
  return v;
}

// [foreground, background, minimum ratio]: 4.5 for text, 3 for icons, solids, focus rings and input borders.
const PAIRS: [string, string, number][] = [
  ['o-fg', 'o-surface', 4.5], ['o-fg', 'o-canvas', 4.5], ['o-fg', 'o-surface-sunken', 4.5],
  ['o-fg-muted', 'o-surface', 4.5], ['o-fg-muted', 'o-canvas', 4.5], ['o-fg-muted', 'o-surface-sunken', 4.5],
  ['o-fg-subtle', 'o-surface', 4.5], ['o-fg-subtle', 'o-canvas', 4.5],
  // The brand fill (buttons, selected-tab bar) needs 3:1 on the surface; brand-coloured text uses --o-brand-text.
  ['o-brand-fg', 'o-brand', 4.5], ['o-brand-fg', 'o-brand-hover', 4.5], ['o-brand', 'o-surface', 3],
  ['o-brand-text', 'o-surface', 4.5], ['o-brand-text', 'o-canvas', 4.5],
  ['o-brand-soft-fg', 'o-brand-soft-bg', 4.5],
  // The primary action: the site's acid fill, with near-black text.
  ['o-cta-fg', 'o-cta', 4.5], ['o-cta-fg', 'o-cta-hover', 4.5], ['o-cta', 'o-canvas', 3],
  // Captions and labels: at least 7:1 on the canvas.
  ['o-fg-subtle', 'o-canvas', 7],
  ['o-fg', 'o-fail-bg', 4.5], ['o-fg-muted', 'o-fail-bg', 4.5], ['tone-danger-fg', 'o-fail-bg', 4.5],
  ['tone-warn-fg', 'o-surface', 4.5],
  ['o-l0-fg', 'o-l0-bg', 4.5], ['o-l1-fg', 'o-l1-bg', 4.5], ['o-l2-fg', 'o-l2-bg', 4.5],
  ['o-l0-fg', 'o-l0-tint', 4.5], ['o-l1-fg', 'o-l1-tint', 4.5], ['o-l2-fg', 'o-l2-tint', 4.5],
  ['o-fg-muted', 'o-l2-tint', 4.5], ['o-fg-muted', 'o-l1-tint', 4.5],
  ['o-l0-solid', 'o-surface', 3], ['o-l1-solid', 'o-surface', 3], ['o-l2-solid', 'o-surface', 3],
  ['o-l1-solid', 'o-l1-bg', 3], ['o-l2-solid', 'o-l2-bg', 3], ['o-l1-solid', 'o-l2-tint', 3],
  ['o-demo-fg', 'o-demo-bg', 4.5], ['o-fg-muted', 'o-demo-bg', 4.5],
  ['o-border-strong', 'o-surface', 3], ['o-focus', 'o-surface', 3], ['o-focus', 'o-canvas', 3],
  ['tone-success-fg', 'tone-success-bg', 4.5], ['tone-warn-fg', 'tone-warn-bg', 4.5], ['tone-danger-fg', 'tone-danger-bg', 4.5],
  ['tone-cloud-fg', 'tone-cloud-bg', 4.5], ['primary-fg', 'primary', 4.5], ['fg', 'bg', 4.5], ['fg-muted', 'surface-2', 4.5],
];

describe('Once page design tokens', () => {
  for (const [name, theme] of [['light', light], ['dark', dark]] as const) {
    it.each(PAIRS)(`${name}: --%s on --%s meets %s:1`, (fg, bg, min) => {
      expect(contrast(color(theme, fg), color(theme, bg))).toBeGreaterThanOrEqual(min);
    });
  }

  it('the OS dark block and the forced dark block are identical', () => {
    expect(darkMedia).toEqual(darkForced);
  });

  it('dark overrides every colour token of the layer', () => {
    const colors = Object.keys(block(css, ':root')).filter((k) => light[k]!.startsWith('#'));
    expect(colors.filter((k) => !(k in darkForced))).toEqual([]);
  });

  it('every var() the page uses is defined', () => {
    const defined = new Set([...Object.keys(light), ...[...css.matchAll(/(--[\w-]+):/g)].map((m) => m[1]!.slice(2))]);
    const used = new Set([...css.matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]!));
    expect([...used].filter((v) => !defined.has(v))).toEqual([]);
  });

  it('the brand blue is never one of the level colours', () => {
    for (const t of [light, dark]) {
      for (const l of ['l0', 'l1', 'l2']) expect(color(t, `o-${l}-solid`)).not.toBe(color(t, 'o-brand'));
    }
  });
});
