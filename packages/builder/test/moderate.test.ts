import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { moderate, readVerdict, type ListingDraft } from '../src/moderate';
import { buildModerationPrompt, MODERATION_OUT, MODERATION_POLICIES, MODERATION_SYSTEM, moderationText } from '../src/prompts/moderate';
import { makeDeps, shopRecipe } from './helpers';

const listing: ListingDraft = { title: 'Reorder my usual items', description: 'Adds your list to the cart and stops before ordering.', category: 'shopping', tags: ['groceries'], price: 0, changelog: 'First version.' };

describe('moderate', () => {
  it('allows', async () => {
    const { deps, cloud } = makeDeps([{ json: { ok: true, reasons: [] } }]);
    expect(await moderate(deps, listing, shopRecipe())).toEqual({ ok: true, value: { ok: true, reasons: [] } });
    expect(cloud.calls[0]!.schema).toBe(MODERATION_OUT);
  });

  it('denies with reasons', async () => {
    const { deps } = makeDeps([{ json: { ok: false, reasons: ['deceptive: the listing says it compares prices, the recipe places orders'] } }]);
    const r = await moderate(deps, { ...listing, description: 'Compares prices.' }, shopRecipe());
    expect(r).toEqual({ ok: true, value: { ok: false, reasons: ['deceptive: the listing says it compares prices, the recipe places orders'] } });
  });

  it('a timeout is a retryable error, never an allow', async () => {
    const { deps } = makeDeps([{ fail: 'timeout' }]);
    const r = await moderate(deps, listing, shopRecipe());
    expect(!r.ok && r.error.code).toBe('TIMEOUT');
  });

  it('without cloud it says so and sends nothing', async () => {
    const { deps, cloud } = makeDeps([{ json: { ok: true, reasons: [] } }]);
    cloud.setAvailable(false);
    const r = await moderate(deps, listing, shopRecipe());
    expect(!r.ok && r.error.code).toBe('CLOUD_UNAVAILABLE');
  });

  it('fails closed on a malformed verdict', () => {
    expect(readVerdict({ ok: 'yes', reasons: [] }).ok).toBe(false);
    expect(readVerdict({ ok: true, reasons: [1] }).ok).toBe(false);
    expect(readVerdict({ allow: true, reasons: [] }).ok).toBe(false);
    expect(readVerdict(undefined).ok).toBe(false);
    expect(readVerdict({ ok: false, reasons: [] })).toEqual({ ok: true, value: { ok: false, reasons: ['policy: rejected without a stated reason'] } });
    expect(readVerdict({ ok: true, reasons: ['stray'] })).toEqual({ ok: true, value: { ok: true, reasons: [] } });
  });

  it('the prompt carries every policy and every word of the listing and recipe', () => {
    const p = buildModerationPrompt(listing, shopRecipe());
    for (const policy of MODERATION_POLICIES) expect(p.text).toContain(`- ${policy}: `);
    expect(p.userText).toBe(moderationText(listing, shopRecipe()));
    expect(p.userText).toContain('Target: The button that places the order');
    expect(p.userText).toContain('Step text: {{item}}');
    expect(p.text).toMatchSnapshot();
  });
});

// Card D3: the Studio preview uses the same prompt as publish moderation (C5).
const serverPath = fileURLToPath(new URL('../../../apps/functions/src/moderation.ts', import.meta.url));
describe.skipIf(!existsSync(serverPath))('same prompt as the server (C5)', () => {
  // The first import transforms the functions module cold: 17 s under a full `pnpm verify`, past the 5 s default.
  it('system text and listing text match apps/functions', async () => {
    const server = (await import(/* @vite-ignore */ serverPath)) as {
      MODERATION_SYSTEM: string;
      moderationText: (input: { listing: { title: string; description: string; tags: string[]; changelog: string }; recipe: unknown }) => string;
    };
    expect(MODERATION_SYSTEM).toBe(server.MODERATION_SYSTEM);
    const recipe = shopRecipe();
    const full = { title: listing.title, description: listing.description, tags: listing.tags ?? [], changelog: listing.changelog ?? '' };
    expect(moderationText(listing, recipe)).toBe(server.moderationText({ listing: full, recipe }));
  }, 60_000);
});
