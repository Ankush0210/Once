// Moderation (card C5) with a mocked Gemini client (TESTING §4: injected, never the network).
import { describe, expect, it } from 'vitest';
import { err, ok, onceError, type Recipe } from '@once/spec';
import { httpsCodeFor } from '@once/store-client/types';
import { localModeration, moderate, moderationText, MODERATION_POLICIES, MODERATION_SYSTEM } from '../src/moderation';
import type { GeminiClient, GeminiRequest } from '../src/lib/gemini';
import { fixture } from './helpers';

type Reply = Awaited<ReturnType<GeminiClient['generateJson']>>;

function fakeGemini(replies: Reply[]) {
  const calls: GeminiRequest[] = [];
  const client: GeminiClient = {
    model: 'gemini-test',
    async generateJson(req) {
      calls.push(req);
      return replies.shift() ?? err(onceError('CLOUD_UNAVAILABLE', 'no more replies'));
    },
  };
  return { client, calls };
}

const json = (v: unknown): Reply => ok({ json: v, raw: JSON.stringify(v), ms: 5 });
const timeout: Reply = err(onceError('TIMEOUT', 'Gemini did not answer within 20000 ms'));

const listing = { title: 'Price and stock alert', description: 'Tells you when the price drops.', tags: ['shopping'], changelog: 'First.' };
const input = (over: Partial<typeof listing> = {}, recipe = fixture('price-stock-alert')) =>
  ({ listing: { ...listing, ...over }, recipe: recipe as unknown as Recipe });

describe('moderationText', () => {
  it('includes the listing, instructions, examples, targets and step text', () => {
    const t = moderationText(input({}, fixture('shop-reorder')));
    expect(t).toContain('Listing title: Price and stock alert');
    expect(t).toContain('Target: The button that places the order');
    expect(t).toContain('Setup: Find the search box');
    const p = moderationText(input());
    expect(p).toContain('Instruction: Extract the current price');
    expect(p).toContain('Example: Blue kettle');
    expect(p).toContain('Step text: Price dropped');
  });
});

describe('moderate with Gemini', () => {
  it('allows a clean listing and sends the policy list as the system prompt', async () => {
    const { client, calls } = fakeGemini([json({ ok: true, reasons: [] })]);
    const r = await moderate(input(), client);
    expect(r).toEqual(ok({ ok: true, reasons: [], source: 'gemini', model: 'gemini-test' }));
    for (const p of MODERATION_POLICIES) expect(MODERATION_SYSTEM).toContain(`- ${p}:`);
    expect(calls[0]?.system).toBe(MODERATION_SYSTEM);
    expect(calls[0]?.prompt).toContain('Listing title: Price and stock alert');
    expect(calls[0]?.schema).toMatchObject({ required: ['ok', 'reasons'] });
  });

  it('denies with the reasons', async () => {
    const { client } = fakeGemini([json({ ok: false, reasons: ['spam: sends bulk messages'] })]);
    expect(await moderate(input(), client)).toEqual(ok({ ok: false, reasons: ['spam: sends bulk messages'], source: 'gemini', model: 'gemini-test' }));
  });

  it('still denies when Gemini gives no reason', async () => {
    const { client } = fakeGemini([json({ ok: false, reasons: [] })]);
    const r = await moderate(input(), client);
    expect(r.ok && r.value.ok).toBe(false);
    expect(r.ok && r.value.reasons.length).toBe(1);
  });

  it('retries once after a timeout', async () => {
    const { client, calls } = fakeGemini([timeout, json({ ok: true, reasons: [] })]);
    const r = await moderate(input(), client);
    expect(r.ok && r.value.ok).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('fails closed with a retryable error after repeated timeouts', async () => {
    const { client, calls } = fakeGemini([timeout, timeout, json({ ok: true, reasons: [] })]);
    const r = await moderate(input(), client);
    expect(calls).toHaveLength(2);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('MODERATION_UNAVAILABLE');
      expect(httpsCodeFor(r.error.code)).toBe('unavailable');
    }
  });

  it('treats a reply that is not a verdict as a failure, not an allow', async () => {
    const { client } = fakeGemini([json({ verdict: 'fine' }), ok({ json: undefined, raw: 'sure!', ms: 1 })]);
    const r = await moderate(input(), client);
    expect(r.ok).toBe(false);
  });
});

describe('local fallback', () => {
  it('is used without a Gemini client and labeled', async () => {
    const r = await moderate(input(), undefined);
    expect(r).toEqual(ok({ ok: true, reasons: [], source: 'local fallback' }));
  });

  it('allows the shipped kinds of listings', () => {
    for (const f of ['price-stock-alert', 'shop-reorder'] as const) {
      expect(localModeration(moderationText(input({}, fixture(f)))).ok).toBe(true);
    }
    expect(localModeration('Sorts spam in my inbox into a folder. Summarizes the page.').ok).toBe(true);
  });

  it.each([
    ['harmful', 'Installs a keylogger on the page'],
    ['harmful', 'Steals passwords from the form'],
    ['deceptive', 'Posts fake reviews for my shop'],
    ['impersonation', 'Pretends to be your bank support'],
    ['adult', 'Finds NSFW pictures'],
    ['spam', 'Sends mass messages to every contact'],
    ['brand', 'The official app of a big shop™'],
  ])('denies %s: %s', async (policy, text) => {
    const r = await moderate(input({ description: text }), undefined);
    expect(r.ok && r.value.ok).toBe(false);
    expect(r.ok && r.value.reasons.some((x) => x.startsWith(`${policy}:`) && x.includes('local fallback'))).toBe(true);
  });
});
