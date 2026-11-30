import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Recipe } from '@once/spec';
import { whereItRuns } from '../src/hybrid/store/placement';

const RECIPES = join(__dirname, '../../../recipes');
const all = readdirSync(RECIPES, { withFileTypes: true }).filter((d) => existsSync(join(RECIPES, d.name, 'recipe.json')))
  .map((d) => JSON.parse(readFileSync(join(RECIPES, d.name, 'recipe.json'), 'utf8')) as Recipe);
const byId = (id: string) => all.find((r) => r.id === id)!;

const base = byId('polite-reply');
const make = (over: Partial<Recipe>): Recipe => ({ ...base, ...over } as Recipe);

describe('whereItRuns', () => {
  it.each(['polite-reply', 'page-to-notes', 'article-30s', 'bill-to-calendar'])('%s runs on this page', (id) => {
    expect(whereItRuns(byId(id))).toEqual({ where: 'page' });
  });

  it('sends image and tab transforms to the extension', () => {
    expect(whereItRuns(byId('receipt-to-expense'))).toEqual({ where: 'extension', why: 'reads an image' });
    expect(whereItRuns(byId('weekly-tab-tidy'))).toEqual({ where: 'extension', why: 'reads your tabs' });
  });

  it('sends every watch and act recipe to the extension', () => {
    const watch = all.filter((r) => r.kind === 'watch');
    const act = all.filter((r) => r.kind === 'act');
    expect(watch.length).toBeGreaterThan(0);
    expect(act.length).toBeGreaterThan(0);
    for (const r of watch) expect(whereItRuns(r)).toEqual({ where: 'extension', why: 'checks a page on a schedule in the background' });
    for (const r of act) expect(whereItRuns(r)).toEqual({ where: 'extension', why: 'acts on a site with confirmations' });
  });

  it('needs every required install setting to have a default', () => {
    const inputs = [...base.inputs, { key: 'site', label: 'Site', kind: 'url', required: true, scope: 'install' }] as Recipe['inputs'];
    expect(whereItRuns(make({ inputs }))).toMatchObject({ where: 'extension' });
    const withDefault = [...base.inputs, { key: 'site', label: 'Site', kind: 'url', required: true, scope: 'install', default: 'https://example.com' }] as Recipe['inputs'];
    expect(whereItRuns(make({ inputs: withDefault }))).toEqual({ where: 'page' });
  });

  it('needs text to work on', () => {
    expect(whereItRuns(make({ inputs: [] }))).toMatchObject({ where: 'extension' });
    const steps = [{ id: 'sel', kind: 'code.read_selection', with: {} }, ...base.steps] as Recipe['steps'];
    expect(whereItRuns(make({ inputs: [], steps }))).toEqual({ where: 'page' });
  });

  it('refuses steps the page cannot do, and transforms with targets', () => {
    for (const kind of ['code.store_get', 'code.store_set', 'code.inbox', 'code.close_tabs', 'code.list_tabs', 'code.capture_tab']) {
      const steps = [...base.steps, { id: 'x', kind, with: {} }] as Recipe['steps'];
      expect(whereItRuns(make({ steps })).where, kind).toBe('extension');
    }
    const ai = base.steps.find((s) => s.kind.startsWith('ai.'))!;
    expect(whereItRuns(make({ steps: [{ ...ai, image: '{{inputs.draft}}' }] as Recipe['steps'] }))).toEqual({ where: 'extension', why: 'reads an image' });
    expect(whereItRuns(make({ targets: byId('form-helper').targets }))).toEqual({ where: 'extension', why: 'acts on a site with confirmations' });
  });
});
