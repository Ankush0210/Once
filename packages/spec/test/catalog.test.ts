import { describe, expect, it } from 'vitest';
import {
  ACT_KINDS, AI_KINDS, CATALOG, CODE_KINDS, PERMISSION_IDS, PERMISSIONS, STEP_KINDS, catalogEntry, describePermission,
  isKnownKind, type CatalogEntry, type Permission,
} from '../src/index';

// LLD §3.1, row by row: [kind, permissions, SE, BG].
const CODE_TABLE: [string, Permission[], boolean, CatalogEntry['background']][] = [
  ['code.read_page', ['page.read'], false, 'page_visit'],
  ['code.read_selection', ['page.read'], false, 'no'],
  ['code.fetch_page', ['net.fetch'], false, 'yes'],
  ['code.diff', ['storage.local'], false, 'yes'],
  ['code.compare', [], false, 'yes'],
  ['code.template', [], false, 'yes'],
  ['code.regex', [], false, 'yes'],
  ['code.store_get', ['storage.local'], false, 'yes'],
  ['code.store_set', ['storage.local'], false, 'yes'],
  ['code.notify', ['notify'], false, 'yes'],
  ['code.inbox', ['storage.local'], false, 'yes'],
  ['code.show', [], false, 'no'],
  ['code.make_ics', ['download'], true, 'no'],
  ['code.download_csv', ['download'], true, 'no'],
  ['code.copy', ['clipboard.write'], true, 'no'],
  ['code.list_tabs', ['tabs.read'], false, 'yes'],
  ['code.close_tabs', ['tabs.manage'], true, 'no'],
  ['code.capture_tab', ['page.read'], false, 'no'],
];
const AI_TABLE: [string, string, boolean][] = [
  ['ai.extract', 'local_first', true], ['ai.classify', 'local_first', true], ['ai.rewrite', 'local_first', false],
  ['ai.summarize', 'local_first', false], ['ai.decide', 'local_first', false], ['ai.generate', 'cloud_first', false],
];
const ACT_TABLE: [string, string, string][] = [
  ['act.open', 'read', 'none'], ['act.navigate', 'read', 'none'], ['act.wait', 'read', 'optional'],
  ['act.read', 'read', 'optional'], ['act.assert', 'read', 'optional'], ['act.click', 'interact', 'required'],
  ['act.type', 'interact', 'required'], ['act.select', 'interact', 'required'], ['act.check', 'interact', 'required'],
  ['act.press', 'interact', 'none'], ['act.scroll', 'read', 'optional'], ['act.download', 'interact', 'required'],
  ['act.screenshot', 'read', 'none'], ['act.sequence', 'read', 'none'], ['act.close', 'read', 'none'],
];

describe('CATALOG', () => {
  it('covers exactly the LLD kinds', () => {
    expect([...STEP_KINDS].sort()).toEqual([...CODE_TABLE.map((r) => r[0]), ...AI_TABLE.map((r) => r[0]), ...ACT_TABLE.map((r) => r[0])].sort());
    expect(STEP_KINDS).toHaveLength(CODE_KINDS.length + AI_KINDS.length + ACT_KINDS.length);
  });

  it.each(CODE_TABLE)('%s', (kind, permissions, se, bg) => {
    const e = CATALOG[kind as keyof typeof CATALOG];
    expect(e).toMatchObject({ kind, family: 'code', permissions, sideEffect: se, background: bg });
    expect(e.params).not.toBeNull();
    expect(typeof e.output).toBe('object');
    expect(e.risk).toBeUndefined();
  });

  it.each(AI_TABLE)('%s', (kind, route, compilable) => {
    expect(CATALOG[kind as keyof typeof CATALOG]).toMatchObject({
      kind, family: 'ai', params: null, output: 'schema', permissions: [], sideEffect: false, background: 'yes', route, compilable,
    });
  });

  it.each(ACT_TABLE)('%s', (kind, risk, target) => {
    const e = CATALOG[kind as keyof typeof CATALOG];
    expect(e).toMatchObject({ kind, family: 'act', risk, target, sideEffect: false, background: 'unattended', compilable: false });
    expect(e.permissions).toContain('act.sites');
    expect(e.params).not.toBeNull();
  });

  it('act.download also needs the download permission', () => {
    expect(CATALOG['act.download'].permissions).toEqual(['act.sites', 'download']);
  });

  it('params schemas accept the LLD examples and reject unknown params', () => {
    expect(CATALOG['code.fetch_page'].params!.safeParse({ url: '{{inputs.url}}' }).success).toBe(true);
    expect(CATALOG['code.compare'].params!.safeParse({ left: '{{steps.facts.price}}', op: 'lt', right: '{{inputs.target}}' }).success).toBe(true);
    expect(CATALOG['code.compare'].params!.safeParse({ left: 1, op: 'eval', right: 2 }).success).toBe(false);
    expect(CATALOG['act.type'].params!.safeParse({ text: '{{item}}', submit: true }).success).toBe(true);
    expect(CATALOG['act.press'].params!.safeParse({ key: 'F12' }).success).toBe(false);
    expect(CATALOG['code.notify'].params!.safeParse({ title: 't', body: 'b', exec: 'x' }).success).toBe(false);
    expect(CATALOG['code.show'].params!.safeParse({ text: 'a', json: {} }).success).toBe(false);
    expect(CATALOG['code.show'].params!.safeParse({ json: { a: 1 } }).success).toBe(true);
    expect(CATALOG['act.sequence'].params!.safeParse({ steps: [{ kind: 'act.click', target: 'addToCart' }] }).success).toBe(true);
  });

  it('output shapes type the fields forEach and references need', () => {
    expect(CATALOG['code.list_tabs'].output).toEqual({ tabs: 'array' });
    expect(CATALOG['code.regex'].output).toEqual({ matches: 'array' });
    expect(CATALOG['act.sequence'].output).toEqual({ items: 'array' });
  });

  it('looks up untrusted kinds safely', () => {
    expect(isKnownKind('code.diff')).toBe(true);
    expect(isKnownKind('code.eval')).toBe(false);
    expect(catalogEntry('constructor')).toBeUndefined();
    expect(catalogEntry('__proto__')).toBeUndefined();
  });
});

describe('PERMISSIONS', () => {
  it.each(PERMISSION_IDS.map((p) => [p]))('%s has plain words and a Chrome mapping', (p) => {
    expect(PERMISSIONS[p].text.length).toBeGreaterThan(5);
    expect(Array.isArray(PERMISSIONS[p].chrome)).toBe(true);
  });

  it('every permission a step uses is a known permission', () => {
    for (const e of Object.values(CATALOG)) for (const p of e.permissions) expect(PERMISSION_IDS).toContain(p);
  });

  it('fills host lists into the text', () => {
    expect(describePermission('net.fetch', ['shop.example.org'])).toBe('Check these sites: shop.example.org');
    expect(describePermission('act.sites')).toBe('Open and use these sites for you: the sites you enter');
    expect(describePermission('notify', ['x'])).toBe('Show notifications');
  });
});
