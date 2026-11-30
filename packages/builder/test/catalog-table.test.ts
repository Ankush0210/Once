import { COMMIT_WORDS, STEP_KINDS } from '@once/spec';
import { describe, expect, it } from 'vitest';
import { catalogTable, hardRules } from '../src/catalog-table';

describe('catalogTable', () => {
  const table = catalogTable();
  const line = (kind: string) => table.split('\n').find((l) => l.startsWith(`${kind} |`));

  it('has one line per catalog kind', () => {
    for (const k of STEP_KINDS) expect(line(k), k).toBeDefined();
    expect(table.split('\n')).toHaveLength(STEP_KINDS.length + 1);
  });

  it('lists params with optional marks and enum values', () => {
    expect(line('code.fetch_page')).toBe('code.fetch_page | url, selector? | text, html, title, status | net.fetch | background ok');
    expect(line('code.compare')).toContain('left, op(eq|ne|lt|gt|lte|gte|contains), right');
    expect(line('code.show')).toContain('| text?, json? |');
    expect(line('act.type')).toBe('act.type | text, clear?, submit? | - | act.sites | risk interact; target required');
    expect(line('act.read')).toContain('as(text|value|list)');
  });

  it('flags side effects, background and AI routes', () => {
    expect(line('code.copy')).toContain('SE: needs confirm, never in background');
    expect(line('code.read_page')).toContain('background only for page_visit');
    expect(line('ai.extract')).toContain('route local_first, compilable');
    expect(line('ai.generate')).toContain('route cloud_first');
  });

  it('matches the snapshot', () => {
    expect(table).toMatchSnapshot();
    expect(hardRules()).toMatchSnapshot();
  });

  it('lists every COMMIT_WORDS entry in the commit rule', () => {
    const rule = hardRules().split('\n').find((l) => l.startsWith('4. '));
    for (const w of COMMIT_WORDS) expect(rule, w).toMatch(new RegExp(`[:,] ${w}[,.]`));
    expect(rule).toContain('remove, ');
    expect(rule).toContain('cancel.');
  });

  it('uses the configured schedule minimum', () => {
    expect(hardRules(30)).toContain('at most every 30 minutes');
  });
});
