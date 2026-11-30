import { describe, expect, it } from 'vitest';
import { COMMIT_WORDS, RecipeSchema, commitWords, hasCommitWord, isSideEffect, maxRisk, staticRisk, type ActStep } from '../src/index';
import shopReorder from './fixtures/shop-reorder.json';

const recipe = RecipeSchema.parse(shopReorder);
const step = (id: string) => recipe.steps.find((s) => s.id === id) as ActStep;

describe('staticRisk', () => {
  it('uses the catalog default', () => {
    expect(staticRisk(step('open'), recipe)).toBe('read');
    expect(staticRisk(step('review'), recipe)).toBe('read');
    expect(staticRisk(step('toCart'), recipe)).toBe('interact');
  });

  it('forces commit when the target is marked commit', () => {
    expect(staticRisk(step('order'), recipe)).toBe('commit');
    expect(staticRisk({ kind: 'act.read', target: 'placeOrder', with: { as: 'text' } }, recipe)).toBe('commit');
  });

  it('step.risk can raise but never lower the risk', () => {
    expect(staticRisk({ ...step('open'), risk: 'commit' }, recipe)).toBe('commit');
    expect(staticRisk({ ...step('order'), risk: 'read' }, recipe)).toBe('commit');
    expect(staticRisk({ ...step('toCart'), risk: 'read' }, recipe)).toBe('interact');
  });

  it('act.sequence takes the max of its children', () => {
    expect(staticRisk(step('find'), recipe)).toBe('interact');
    const withCommit: ActStep = { id: 'seq', kind: 'act.sequence', with: { steps: [{ kind: 'act.wait', with: { state: 'visible' } }, { kind: 'act.click', target: 'placeOrder' }] } };
    expect(staticRisk(withCommit, recipe)).toBe('commit');
    expect(staticRisk({ id: 'seq', kind: 'act.sequence', with: { steps: [{ kind: 'act.read', with: { css: 'main', as: 'text' } }] } }, recipe)).toBe('read');
  });

  it('treats unknown or non-act kinds as commit', () => {
    expect(staticRisk({ kind: 'act.teleport' }, recipe)).toBe('commit');
    expect(staticRisk({ kind: 'code.copy' }, recipe)).toBe('commit');
  });

  it('maxRisk orders read < interact < commit', () => {
    expect(maxRisk()).toBe('read');
    expect(maxRisk('interact', undefined, 'read')).toBe('interact');
    expect(maxRisk('read', 'commit', 'interact')).toBe('commit');
  });
});

describe('COMMIT_WORDS', () => {
  it('has the LLD list', () => {
    expect(COMMIT_WORDS).toHaveLength(19);
    expect(COMMIT_WORDS).toContain('place order');
  });

  it.each(['Place order', 'Buy now', 'PAY', 'Send', 'Delete account', 'Proceed to checkout', 'Place\norder', 'Confirm booking', 'Unsubscribe'])('%s is a commit', (t) => {
    expect(hasCommitWord(t)).toBe(true);
  });

  it.each(['Add to cart', 'Search', 'Sender details', 'Payment history', 'Ordering tips', 'Find products', ''])('%s is not a commit', (t) => {
    expect(hasCommitWord(t)).toBe(false);
  });
});

// Review finding: Remote Config `commit_words` must reach run-time detection.
describe('configured commit words', () => {
  it('extra words from Remote Config are detected', () => {
    expect(hasCommitWord('Donate $5')).toBe(false);
    expect(hasCommitWord('Donate $5', ['donate', 'withdraw'])).toBe(true);
    expect(hasCommitWord('Withdraw funds', ['donate', 'withdraw'])).toBe(true);
    expect(hasCommitWord('Quick   Reply', ['quick reply'])).toBe(true);
  });

  it('can only add words, never drop the compiled ones', () => {
    expect(hasCommitWord('Place order', ['donate'])).toBe(true);
    expect(commitWords(['donate'])).toEqual([...COMMIT_WORDS, 'donate']);
  });

  it('matches whole words only and ignores entries that are not plain words', () => {
    expect(hasCommitWord('Donations page', ['donate'])).toBe(false);
    expect(commitWords(['.*', '', '  ', 'a|b', 42, '  Reply  '])).toEqual([...COMMIT_WORDS, 'reply']);
    expect(hasCommitWord('anything', ['.*'])).toBe(false);
  });

  it('switches lists between calls (cache is keyed by the list)', () => {
    expect(hasCommitWord('Reply', ['reply'])).toBe(true);
    expect(hasCommitWord('Reply', ['donate'])).toBe(false);
    expect(hasCommitWord('Reply')).toBe(false);
  });
});

describe('isSideEffect', () => {
  it('flags only the SE code steps', () => {
    for (const kind of ['code.make_ics', 'code.download_csv', 'code.copy', 'code.close_tabs']) expect(isSideEffect({ kind })).toBe(true);
    for (const kind of ['code.notify', 'code.fetch_page', 'code.inbox', 'ai.extract', 'act.click']) expect(isSideEffect({ kind })).toBe(false);
  });
  it('treats unknown kinds as side effects', () => {
    expect(isSideEffect({ kind: 'code.rm_rf' })).toBe(true);
  });
});
