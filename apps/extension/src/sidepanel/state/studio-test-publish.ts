// Publish flow logic (card D13, LLD §14.3): client-side gate pre-checks, the publishRecipe request, and server gate
// errors mapped to what the creator should do. The server re-checks everything; these checks only save a round trip.
import { CATEGORIES, contentHash, validateRecipe, type Recipe, type TestCase, type TestReport } from '@once/spec';
import { priceCents, priceLockedReason, splitTags } from '@once/store-client/listing-form';
import { retestableCases } from '@once/store-client/retest-cases';
import { ICON_MAX_BYTES, type PublishRecipeRequest, type StoreError, type UserProfile } from '@once/store-client/types';
import { passRate } from './studio-test-runner';

export interface ListingForm {
  title: string;
  description: string;
  category: string;
  /** Comma-separated in the form; split here. */
  tags: string;
  /** Dollars as typed, e.g. "2.50"; empty or 0 is free. */
  price: string;
  changelog: string;
}

export type StudioTab = 'edit' | 'json' | 'tests' | 'publish' | 'account';
export interface PublishIssue { message: string; fix: string; tab: StudioTab; field?: keyof ListingForm | 'icon' }

export interface Account { uid: string | null; googleLinked: boolean; profile?: UserProfile }

export const formFromRecipe = (r: Recipe): ListingForm => ({
  title: r.title, description: r.description, category: r.category, tags: (r.tags ?? []).join(', '), price: '', changelog: '',
});

// Shared with the web Once page; re-exported so the Studio's imports stay as they were.
export { priceCents, priceLockedReason, splitTags };

export interface PrecheckInput {
  recipe: Recipe;
  report?: TestReport;
  form: ListingForm;
  account: Account;
  minPassRate: number;
  icon?: { size: number; type: string };
  allowLocalhost?: boolean;
}

export async function precheck(p: PrecheckInput): Promise<PublishIssue[]> {
  const out: PublishIssue[] = [];
  const { form, account } = p;
  if (!account.uid) out.push({ message: 'You are not signed in.', fix: 'Sign in from Settings.', tab: 'account' });
  else if (!account.googleLinked) out.push({ message: 'Publishing needs a Google-linked account.', fix: 'Sign in with Google from Settings.', tab: 'account' });

  const v = validateRecipe(p.recipe, { allowLocalhost: p.allowLocalhost === true });
  if (!v.ok) for (const i of v.error.slice(0, 5)) out.push({ message: `${i.path || 'recipe'}: ${i.message}`, fix: 'Fix it in the editor.', tab: 'edit' });

  const title = form.title.trim();
  const description = form.description.trim();
  if (!title || title.length > 60) out.push({ message: 'The title must be 1 to 60 characters.', fix: 'Edit the title.', tab: 'publish', field: 'title' });
  if (!description || description.length > 400) out.push({ message: 'The description must be 1 to 400 characters.', fix: 'Edit the description.', tab: 'publish', field: 'description' });
  if (!(CATEGORIES as readonly string[]).includes(form.category)) out.push({ message: 'Pick a category.', fix: 'Choose one from the list.', tab: 'publish', field: 'category' });
  const tags = splitTags(form.tags);
  if (tags.length > 5 || tags.some((t) => t.length > 30)) out.push({ message: 'Use at most 5 tags of up to 30 characters.', fix: 'Shorten the tags.', tab: 'publish', field: 'tags' });
  if (form.changelog.length > 1000) out.push({ message: 'The changelog is longer than 1,000 characters.', fix: 'Shorten it.', tab: 'publish', field: 'changelog' });

  const cents = priceCents(form.price);
  if (cents === null) out.push({ message: 'The price is not a valid amount.', fix: 'Type an amount like 2.50, or leave it empty for free.', tab: 'publish', field: 'price' });
  else if (cents > 0) {
    const locked = priceLockedReason(account);
    if (locked) out.push({ message: locked, fix: 'Publish it free for now.', tab: 'publish', field: 'price' });
  }

  if (p.icon && (p.icon.type !== 'image/png' || p.icon.size > ICON_MAX_BYTES)) {
    out.push({ message: 'The icon must be a PNG of at most 256 KB.', fix: 'Choose a smaller PNG.', tab: 'publish', field: 'icon' });
  }

  if (!p.report) out.push({ message: 'There is no test report yet.', fix: 'Run all tests on the Tests tab.', tab: 'tests' });
  else {
    if (p.report.contentHash !== await contentHash(p.recipe)) {
      out.push({ message: 'The recipe changed after the last test run.', fix: 'Run all tests again.', tab: 'tests' });
    }
    const rate = passRate(p.report);
    if (rate < p.minPassRate) {
      out.push({ message: `${Math.round(rate * 100)}% of tests pass; the store needs ${Math.round(p.minPassRate * 100)}%.`, fix: 'Fix the failing cases (try "Fix this").', tab: 'tests' });
    }
  }
  return out;
}


/** The report was made in the Studio; a test build's scripted fake models say so on the badge. */
export function publishRequest(a: {
  recipe: Recipe; form: ListingForm; report: TestReport; testCases: TestCase[]; iconUploadId?: string;
  parent?: { id: string; version: string }; fakeAi?: boolean;
}): PublishRecipeRequest {
  // Text data cases go along so the store's weekly retest can re-run them (retestListings).
  const cases = retestableCases(a.testCases);
  return {
    recipe: a.recipe,
    listing: {
      title: a.form.title.trim(), description: a.form.description.trim(), category: a.form.category as Recipe['category'],
      tags: splitTags(a.form.tags), price: { amount: priceCents(a.form.price) ?? 0, currency: 'USD' }, changelog: a.form.changelog.trim(),
      ...(a.iconUploadId ? { iconUploadId: a.iconUploadId } : {}),
    },
    testReport: a.report,
    ...(cases.length ? { testCases: cases } : {}),
    ...(a.parent ? { parent: a.parent } : {}),
    provenance: { source: a.fakeAi ? 'fake-ai-local' : 'studio' },
  };
}

const FIXES: Partial<Record<StoreError['code'], Omit<PublishIssue, 'message'>>> = {
  UNAUTHENTICATED: { fix: 'Sign in from Settings.', tab: 'account' },
  GOOGLE_REQUIRED: { fix: 'Sign in with Google from Settings.', tab: 'account' },
  BANNED: { fix: 'This account cannot publish. Contact the store team.', tab: 'account' },
  INVALID_RECIPE: { fix: 'Fix the listed problems in the editor.', tab: 'edit' },
  INVALID_ARGUMENT: { fix: 'Check the listing details and the recipe.', tab: 'publish' },
  HOSTILE: { fix: 'Remove or change the flagged step in the editor.', tab: 'edit' },
  UNUSED_PERMISSION: { fix: 'Remove permissions the recipe does not use.', tab: 'edit' },
  REPORT_MISMATCH: { fix: 'Run all tests again, then publish.', tab: 'tests' },
  LOW_PASS_RATE: { fix: 'Fix the failing cases (try "Fix this") and run the tests again.', tab: 'tests' },
  DRY_RUN_REQUIRED: { fix: 'Run the act tests on the Tests tab (they always run as a dry run).', tab: 'tests' },
  MODERATION_REJECTED: { fix: 'Change the title, description or steps so they follow the store policy.', tab: 'publish' },
  MODERATION_UNAVAILABLE: { fix: 'The policy check is down. Try again in a few minutes.', tab: 'publish' },
  DUPLICATE: { fix: 'This matches an existing listing. Remix it from the store so the lineage is recorded, or make yours different.', tab: 'edit' },
  ID_TAKEN: { fix: 'Another creator owns this id. Change the recipe id in the JSON view.', tab: 'json' },
  VERSION_EXISTS: { fix: 'Raise the version number (for example 1.0.1) in the JSON view.', tab: 'json' },
  SELLER_NOT_ELIGIBLE: { fix: 'Publish it free for now.', tab: 'publish' },
  RATE_LIMITED: { fix: 'You have published a lot this hour. Try again later.', tab: 'publish' },
  APP_CHECK: { fix: 'The store could not verify this extension. Reload it and try again.', tab: 'publish' },
};

/** A publish gate error as something the creator can act on. */
export function gateIssue(e: StoreError): PublishIssue {
  const f = FIXES[e.code] ?? { fix: 'Try again. If it keeps failing, check the store status.', tab: 'publish' as const };
  return { message: e.message, ...f };
}
