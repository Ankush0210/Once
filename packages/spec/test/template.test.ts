import { describe, expect, it } from 'vitest';
import { isTemplate, parseTemplate, refsOf, resolve, resolveParams, truthy, type Json, type TemplateScope } from '../src/index';

const scope: TemplateScope = {
  inputs: { url: 'http://localhost:5174/demo-pages/product', target: 25, items: ['kettle', 'mug'], name: 'Ada', empty: '' },
  steps: {
    page: { text: 'Blue kettle\nNow 24.99\nIn stock', html: '<p>Blue kettle</p>', status: 200 },
    facts: { price: 24.99, inStock: true, nested: { a: { b: 'deep' } } },
    tabs: { tabs: [{ id: 1, title: 'One' }, { id: 2, title: 'Two' }] },
    find: [{ ok: true }, { ok: false }],
  },
  item: { name: 'kettle', qty: 2 },
  index: 3,
  trigger: { url: 'http://localhost:5174/demo-pages/article' },
  run: { now: 1_700_000_000_000, id: 'run-1' },
};

const param = (t: string) => resolve(t, scope, 'param').value;

describe('parseTemplate and refsOf', () => {
  it('splits text and expressions', () => {
    const r = parseTemplate('Now {{steps.facts.price}} for {{ inputs.name | lower }}!');
    expect(r.ok && r.value).toEqual([
      'Now ', { raw: '{{steps.facts.price}}', path: ['steps', 'facts', 'price'], filters: [] },
      ' for ', { raw: '{{inputs.name | lower}}', path: ['inputs', 'name'], filters: [{ name: 'lower' }] }, '!',
    ]);
  });

  it('plain text has no refs', () => {
    expect(refsOf('just text')).toEqual([]);
    expect(isTemplate('just text')).toBe(false);
    expect(isTemplate('{{item}}')).toBe(true);
  });

  it('reports roots and keys', () => {
    expect(refsOf('{{inputs.url}} {{steps.page.text | trim:10}} {{item.name}} {{index}} {{trigger.url}} {{run.now}} {{run.id}}')).toEqual([
      { raw: '{{inputs.url}}', root: 'inputs', key: 'url', path: ['inputs', 'url'] },
      { raw: '{{steps.page.text | trim:10}}', root: 'steps', key: 'page', path: ['steps', 'page', 'text'] },
      { raw: '{{item.name}}', root: 'item', path: ['item', 'name'] },
      { raw: '{{index}}', root: 'index', path: ['index'] },
      { raw: '{{trigger.url}}', root: 'trigger', path: ['trigger', 'url'] },
      { raw: '{{run.now}}', root: 'run', path: ['run', 'now'] },
      { raw: '{{run.id}}', root: 'run', path: ['run', 'id'] },
    ]);
  });

  it('chains filters', () => {
    const r = parseTemplate('{{steps.page.text | lines:2 | trim:5 | lower}}');
    expect(r.ok && r.value[0]).toMatchObject({ filters: [{ name: 'lines', arg: 2 }, { name: 'trim', arg: 5 }, { name: 'lower' }] });
  });

  const bad: [string, RegExp][] = [
    ['{{inputs.url | upper}}', /unknown filter "upper"/],
    ['{{inputs.url | trim}}', /needs a number/],
    ['{{inputs.url | json:3}}', /takes no argument/],
    ['{{inputs.url | trim:0}}', /argument must be/],
    ['{{inputs.url | trim:-1}}', /unknown filter/],
    ['{{secrets.key}}', /unknown root "secrets"/],
    ['{{inputs}}', /inputs needs a name/],
    ['{{steps}}', /steps needs a name/],
    ['{{index.x}}', /index has no fields/],
    ['{{trigger.title}}', /only trigger.url/],
    ['{{run.token}}', /only run.now and run.id/],
    ['{{steps.page["text"]}}', /bad path/],
    ['{{steps..text}}', /bad path/],
    ['{{}}', /bad path/],
    ['{{constructor.prototype}}', /unknown root/],
    ['{{inputs.url', /unclosed/],
    ['{{inputs.{{x}}}}', /nested/],
  ];
  it.each(bad)('rejects %s', (t, msg) => {
    const r = parseTemplate(t);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.join(' ')).toMatch(msg);
    expect(refsOf(t)).toEqual([]);
  });

  it('collects every bad expression', () => {
    const r = parseTemplate('{{a.b}} ok {{inputs.x | nope}}');
    expect(!r.ok && r.error).toHaveLength(2);
  });
});

describe('resolve in string mode', () => {
  const cases: [string, string][] = [
    ['{{inputs.url}}', 'http://localhost:5174/demo-pages/product'],
    ['Below {{inputs.target}}', 'Below 25'],
    ['{{steps.facts.inStock}}', 'true'],
    ['{{steps.facts.nested.a.b}}', 'deep'],
    ['{{steps.tabs.tabs.1.title}}', 'Two'],
    ['{{steps.find.0.ok}}', 'true'],
    ['{{item.name}} x{{item.qty}}', 'kettle x2'],
    ['#{{index}}', '#3'],
    ['{{trigger.url}}', 'http://localhost:5174/demo-pages/article'],
    ['{{run.id}}', 'run-1'],
    ['{{inputs.items}}', '["kettle","mug"]'],
    ['{{inputs.items | json}}', '["kettle","mug"]'],
    ['{{inputs.name | json}}', '"Ada"'],
    ['{{steps.page.text | trim:11}}', 'Blue kettle'],
    ['{{steps.page.text | lines:2}}', 'Blue kettle\nNow 24.99'],
    ['{{steps.page.text | lines:1 | lower}}', 'blue kettle'],
    ['{{inputs.name|lower}}', 'ada'],
    ['no templates', 'no templates'],
    ['}} stray', '}} stray'],
  ];
  it.each(cases)('%s', (t, expected) => {
    expect(resolve(t, scope)).toEqual({ value: expected, warnings: [] });
  });

  it('missing values become empty strings with a warning', () => {
    expect(resolve('Hi {{inputs.nope}}!', scope)).toEqual({ value: 'Hi !', warnings: ['missing value: {{inputs.nope}}'] });
    expect(resolve('{{steps.later.text}}', scope).value).toBe('');
    expect(resolve('{{steps.facts.price.cents}}', scope).warnings).toHaveLength(1);
  });

  it('does not walk into prototype members', () => {
    expect(resolve('{{inputs.constructor}}', scope)).toEqual({ value: '', warnings: ['missing value: {{inputs.constructor}}'] });
    expect(resolve('{{inputs.items.length}}', scope).value).toBe('');
  });

  it('item and index are missing outside forEach', () => {
    expect(resolve('{{item}}{{index}}', { inputs: {} }).warnings).toHaveLength(2);
  });

  it('invalid templates resolve to empty with the error as a warning', () => {
    expect(resolve('{{secrets.key}}', scope)).toEqual({ value: '', warnings: ['invalid template: {{secrets.key}}: unknown root "secrets"'] });
    expect(resolve('{{secrets.key}}', scope, 'param').value).toBeNull();
  });
});

describe('resolve in param mode', () => {
  it('keeps the type of a whole-template expression', () => {
    expect(param('{{inputs.items}}')).toEqual(['kettle', 'mug']);
    expect(param('{{inputs.target}}')).toBe(25);
    expect(param('{{steps.facts.inStock}}')).toBe(true);
    expect(param(' {{ index }} ')).toBe(' 3 ');
    expect(param('{{index}}')).toBe(3);
  });

  it('missing whole values become null; mixed text stays a string', () => {
    expect(resolve('{{inputs.nope}}', scope, 'param')).toEqual({ value: null, warnings: ['missing value: {{inputs.nope}}'] });
    expect(param('x{{inputs.nope}}')).toBe('x');
  });

  it('number filter parses prices and thousands separators', () => {
    expect(param('{{steps.page.text | number}}')).toBe(24.99);
    expect(resolve('{{x | number}}', { item: undefined }, 'param').value).toBeNull();
    expect(resolve('{{item | number}}', { item: 'Total: 1,299.50 due' }, 'param').value).toBe(1299.5);
    expect(resolve('{{item | number}}', { item: 'none' }, 'param')).toEqual({ value: null, warnings: ['not a number: {{item | number}}'] });
  });

  it('resolveParams walks objects and arrays, not keys', () => {
    const params: Json = { left: '{{steps.facts.price}}', op: 'lt', right: '{{inputs.target}}', list: ['{{item.name}}', 1], '{{inputs.name}}': true };
    expect(resolveParams(params, scope)).toEqual({
      value: { left: 24.99, op: 'lt', right: 25, list: ['kettle', 1], '{{inputs.name}}': true },
      warnings: [],
    });
    expect(resolveParams({ a: '{{inputs.nope}}' }, scope)).toEqual({ value: { a: null }, warnings: ['missing value: {{inputs.nope}}'] });
  });
});

describe('truthy', () => {
  it.each([[null], [''], [false], [0], [[]], [undefined]] as [Json | undefined][])('%j is falsy', (v) => expect(truthy(v)).toBe(false));
  it.each([['0'], ['x'], [true], [1], [-1], [[0]], [{}]] as [Json][])('%j is truthy', (v) => expect(truthy(v)).toBe(true));
});
