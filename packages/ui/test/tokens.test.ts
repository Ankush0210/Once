import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, '../src/tokens.css'), 'utf8');
const uiCss = readFileSync(resolve(import.meta.dirname, '../src/ui.css'), 'utf8');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector + ' {');
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start + selector.length + 2, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

const light = block(':root');
const darkMedia = block(":root:not([data-theme='light'])");
const darkForced = block(":root[data-theme='dark']");
const dark = { ...light, ...darkForced };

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

// [foreground, background, minimum ratio]: 4.5 for text, 3 for focus rings and input borders.
const PAIRS: [string, string, number][] = [
  ['fg', 'bg', 4.5], ['fg', 'surface', 4.5], ['fg', 'surface-2', 4.5],
  ['fg-muted', 'bg', 4.5], ['fg-muted', 'surface', 4.5], ['fg-muted', 'surface-2', 4.5],
  ['primary', 'bg', 4.5], ['primary', 'surface', 4.5],
  ['primary-fg', 'primary', 4.5], ['primary-fg', 'primary-hover', 4.5],
  ['danger-fg', 'danger', 4.5], ['danger-fg', 'danger-hover', 4.5],
  ['fg', 'diff-add-bg', 4.5], ['fg', 'diff-del-bg', 4.5],
  ['star', 'bg', 3], ['focus', 'bg', 3], ['focus', 'surface', 3], ['border-strong', 'bg', 3],
  ...['neutral', 'info', 'success', 'warn', 'danger', 'cloud'].map(
    (t): [string, string, number] => [`tone-${t}-fg`, `tone-${t}-bg`, 4.5],
  ),
  ['tone-success-fg', 'surface', 3], ['tone-info-fg', 'surface', 3], ['tone-cloud-fg', 'surface', 3],
];

describe('tokens', () => {
  for (const [name, theme] of [['light', light], ['dark', dark]] as const) {
    it.each(PAIRS)(`${name}: --%s on --%s meets %s:1`, (fg, bg, min) => {
      expect(contrast(theme[fg]!, theme[bg]!)).toBeGreaterThanOrEqual(min);
    });
  }

  it('the OS dark block and the forced dark block are identical', () => {
    expect(darkMedia).toEqual(darkForced);
  });

  it('dark overrides every color token', () => {
    const colors = Object.keys(light).filter((k) => light[k]!.startsWith('#'));
    expect(colors.filter((k) => !(k in darkForced))).toEqual([]);
  });

  it('every var() used in the styles is defined', () => {
    const used = new Set([...(css + uiCss).matchAll(/var\(--([\w-]+)\)/g)].map((m) => m[1]!));
    expect([...used].filter((v) => !(v in light))).toEqual([]);
  });
});
