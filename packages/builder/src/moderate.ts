import { err, isPlainObject, ok, onceError, type Recipe, type Result } from '@once/spec';
import { cloudCaller, type BuilderDeps } from './call';
import { buildModerationPrompt, MODERATION_OUT } from './prompts/moderate';

/** The listing details from the Publish form (LLD §14.3 publishRecipe `listing`, without the icon). */
export interface ListingDraft { title: string; description: string; category: string; tags?: string[]; price?: number; changelog?: string }

export interface ModerationVerdict { ok: boolean; reasons: string[] }

/** Fail closed: anything but a well-formed verdict is an error the caller may retry. Same reading as the server. */
export function readVerdict(reply: unknown): Result<ModerationVerdict> {
  if (!isPlainObject(reply) || typeof reply.ok !== 'boolean' || !Array.isArray(reply.reasons) || !reply.reasons.every((x) => typeof x === 'string')) {
    return err(onceError('VERIFY_FAILED', 'The moderation reply was malformed. Try again.'));
  }
  if (reply.ok) return ok({ ok: true, reasons: [] });
  const reasons = (reply.reasons as string[]).map((s) => s.slice(0, 200)).slice(0, 10);
  return ok({ ok: false, reasons: reasons.length ? reasons : ['policy: rejected without a stated reason'] });
}

/** Client-side moderation preview (LLD §10). publishRecipe runs the same prompt again on the server. */
export async function moderate(deps: BuilderDeps, listing: ListingDraft, recipe: Recipe): Promise<Result<ModerationVerdict>> {
  const ask = cloudCaller(deps, 'moderate', 'Check your listing against the store policy before you publish');
  const reply = await ask(buildModerationPrompt(listing, recipe), MODERATION_OUT);
  return reply.ok ? readVerdict(reply.value) : reply;
}
