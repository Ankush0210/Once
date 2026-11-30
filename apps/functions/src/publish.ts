// publishRecipe (card C4, LLD §14.3, PLAN §8.3). Checks run in the LLD order: validator, hostile scan,
// minimal permissions, test report, moderation, then in one transaction: near-duplicate, seller
// eligibility, id ownership and version uniqueness, followed by the writes with server timestamps.
import { z } from 'zod';
import { contentHash, RecipeSchema, structureHash, validateRecipe, type Issue, type Recipe } from '@once/spec';
import { listingTokens } from '@once/store-client/tokenize';
import {
  EMPTY_STATS, PublishRecipeRequestSchema, type BadgeSource, type PublishRecipeResponse, type ReportProvenance, type VersionTestReport,
} from '@once/store-client/types';
import { db, FieldValue, isEmulator, Timestamp, type Firestore } from './lib/admin';
import { serverConfig, type ServerConfig } from './lib/config';
import { fail } from './lib/errors';
import { geminiFromEnv, geminiSecrets } from './lib/gemini';
import { assertNotBanned, callable, type Caller } from './lib/guards';
import { attachIcon, checkIconUpload } from './icons';
import { moderate, type ModerationVerdict } from './moderation';
import { rankScore } from './rank';

// Provenance (ReportProvenanceSchema) is part of the client request schema in @once/store-client.
export { ReportProvenanceSchema, type BadgeSource, type ReportProvenance } from '@once/store-client/types';

/** The recipe is checked by the validator (rule 1 is the schema), so a bad one is INVALID_RECIPE. */
export const PublishInputSchema = PublishRecipeRequestSchema.extend({ recipe: z.unknown() });
export type PublishInput = z.infer<typeof PublishInputSchema>;

export const FAKE_BADGE_MODEL = 'fake AI (local)';
export const UNLABELED_BADGE_MODEL = 'an unlabeled test report';

/** badge.source and badge.model, the text the store shows after "tests with". */
export function badgeProvenance(p: ReportProvenance | undefined): { source: BadgeSource; model: string } {
  switch (p?.source) {
    case undefined: return { source: 'unlabeled', model: UNLABELED_BADGE_MODEL };
    case 'fake-ai-local': return { source: p.source, model: FAKE_BADGE_MODEL };
    case 'eval': return { source: p.source, model: p.model ? `${p.model} (eval)` : 'the eval' };
    case 'studio': return { source: p.source, model: p.model ? `${p.model} (Studio tests)` : 'Studio tests' };
  }
}

/** Validator rules that catch hostile recipes (escalation, side effects, background, hosts, secrets, ReDoS). */
export const HOSTILE_RULES: ReadonlySet<number> = new Set([5, 7, 8, 9, 13, 14]);
/** Declared ⊆ used: the minimal-permissions check. */
export const PERMISSION_RULE = 6;

export interface Gated {
  recipe: Recipe;
  contentHash: string;
  structureHash: string;
  report: VersionTestReport;
  provenance: { source: BadgeSource; model: string };
}

/** Store-side localhost policy: same as test builds (VITE_ALLOW_LOCALHOST), only off a real deploy. */
const allowLocalhost = (): boolean => isEmulator() || process.env.ONCE_ALLOW_LOCALHOST === '1';

/** Everything that needs no database: validator, hostile scan, permissions, test report. */
export async function gate(input: PublishInput, cfg: ServerConfig, localhost = allowLocalhost(), allowFake = isEmulator()): Promise<Gated> {
  if (input.provenance?.source === 'fake-ai-local' && !allowFake) {
    fail('INVALID_ARGUMENT', 'Fake-AI test reports are for the local emulator only. Publish a real test report.');
  }
  const v = validateRecipe(input.recipe, { minScheduleMinutes: cfg.minScheduleMinutes, allowLocalhost: localhost });
  if (!v.ok) failIssues(v.error);
  const recipe = v.value;

  const hash = await contentHash(recipe);
  const r = input.testReport;
  if (r.id !== recipe.id || r.version !== recipe.version || r.contentHash !== hash) {
    fail('REPORT_MISMATCH', 'The test report is for a different recipe or version. Run the tests again.', {
      expected: { id: recipe.id, version: recipe.version, contentHash: hash },
      got: { id: r.id, version: r.version, contentHash: r.contentHash ?? null },
    });
  }
  const passed = r.cases.filter((c) => c.pass).length;
  if (r.cases.length !== r.n || passed !== r.pass) {
    fail('REPORT_MISMATCH', "The test report's totals don't match its cases.", { n: r.n, cases: r.cases.length, pass: r.pass, passed });
  }
  if (recipe.kind === 'act' && r.n === 0) {
    fail('DRY_RUN_REQUIRED', 'Act recipes need a dry-run test report before publishing.');
  }
  const passRate = r.n ? r.pass / r.n : 0;
  if (passRate < cfg.publishMinPassRate) {
    fail('LOW_PASS_RATE', `Pass rate ${Math.round(passRate * 100)}% is below the ${Math.round(cfg.publishMinPassRate * 100)}% needed to publish.`, {
      passRate, min: cfg.publishMinPassRate,
    });
  }
  return {
    recipe,
    contentHash: hash,
    structureHash: await structureHash(recipe),
    report: { contentHash: hash, n: r.n, pass: r.pass, passRate, levels: r.levels, ...(r.at !== undefined ? { at: r.at } : {}) },
    provenance: badgeProvenance(input.provenance),
  };
}

function failIssues(issues: Issue[]): never {
  const other = issues.filter((i) => i.rule !== PERMISSION_RULE && !HOSTILE_RULES.has(i.rule));
  if (other.length) fail('INVALID_RECIPE', `The recipe is invalid: ${summary(other)}`, issues);
  const hostile = issues.filter((i) => HOSTILE_RULES.has(i.rule));
  if (hostile.length) fail('HOSTILE', `The recipe breaks a safety rule: ${summary(hostile)}`, issues);
  fail('UNUSED_PERMISSION', `The recipe declares permissions it doesn't use: ${summary(issues)}`, issues);
}

const summary = (issues: Issue[]): string => issues.slice(0, 3).map((i) => `${i.path || 'recipe'}: ${i.message}`).join('; ');

/** Numeric semver order; a pre-release sorts before its release. */
export function compareSemver(a: string, b: string): number {
  const parse = (s: string) => {
    const [core = '', pre = ''] = s.split('-', 2);
    return { nums: core.split('.').map(Number), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

const share = (levels: VersionTestReport['levels']) => {
  const total = levels.L0 + levels.L1 + levels.L2;
  return total ? { L0: levels.L0 / total, L1: levels.L1 / total, L2: levels.L2 / total } : { L0: 0, L1: 0, L2: 0 };
};

/** True when a stored parent recipe has this structure hash (a remix of a remix keeps its shape). */
async function sameStructure(parentRecipe: unknown, hash: string): Promise<boolean> {
  const r = RecipeSchema.safeParse(parentRecipe);
  return r.success && (await structureHash(r.data)) === hash;
}

/** The transaction: database checks, then the version, listing and profile writes. */
async function commit(store: Firestore, caller: Caller, input: PublishInput, g: Gated, verdict: ModerationVerdict): Promise<void> {
  const { recipe } = g;
  const listingRef = store.collection('listings').doc(recipe.id);
  const versionRef = listingRef.collection('versions').doc(recipe.version);
  const userRef = store.collection('users').doc(caller.uid);
  const parentRef = input.parent
    ? store.collection('listings').doc(input.parent.id).collection('versions').doc(input.parent.version)
    : undefined;
  if (input.parent?.id === recipe.id) fail('INVALID_ARGUMENT', 'A recipe cannot be its own parent.');

  await store.runTransaction(async (tx) => {
    const [listing, version, user, sameShape, parent] = await Promise.all([
      tx.get(listingRef),
      tx.get(versionRef),
      tx.get(userRef),
      tx.get(store.collection('listings').where('structureHash', '==', g.structureHash).limit(20)),
      parentRef ? tx.get(parentRef) : Promise.resolve(undefined),
    ]);

    if (parent && !parent.exists) fail('NOT_FOUND', `Parent ${input.parent?.id}@${input.parent?.version} does not exist.`);
    const others = sameShape.docs.filter((d) => d.id !== recipe.id && d.get('ownerUid') !== caller.uid).map((d) => d.id);
    // A copy must name the listing it copies: one of the matches, or a parent version with the same structure.
    const credited = input.parent !== undefined
      && (others.includes(input.parent.id) || (await sameStructure(parent?.get('recipe'), g.structureHash)));
    if (others.length && !credited) {
      fail('DUPLICATE', 'A listing by someone else does the same thing. Publish it as a remix with its parent.', { matches: others });
    }
    if (input.listing.price.amount > 0 && user.get('sellerEligible') !== true) {
      fail('SELLER_NOT_ELIGIBLE', 'Selling needs a free listing with verified runs and an 80% pass rate first.');
    }
    if (listing.exists && listing.get('ownerUid') !== caller.uid) {
      fail('ID_TAKEN', `The id "${recipe.id}" belongs to another creator. Choose a different id.`);
    }
    if (version.exists) fail('VERSION_EXISTS', `Version ${recipe.version} is already published. Bump the version.`);
    const latest = listing.get('latestVersion') as string | undefined;
    if (latest && compareSemver(recipe.version, latest) <= 0) {
      fail('VERSION_EXISTS', `Version ${recipe.version} must be newer than the latest (${latest}).`, { latest });
    }

    const now = FieldValue.serverTimestamp();
    const displayName = (user.get('displayName') as string | undefined) ?? (caller.token.name as string | undefined) ?? 'Creator';
    const at = g.report.at ?? Date.now();
    tx.set(versionRef, {
      recipe,
      contentHash: g.contentHash,
      changelog: input.listing.changelog,
      permissions: recipe.permissions,
      createdAt: now,
      testReport: g.report,
      testCases: input.testCases,
      parent: input.parent,
      moderation: { source: verdict.source, model: verdict.model },
    });
    // badge and setupCost belong to this version: written whole, so a new version drops the old
    // badge.stale, setupCost and retest result instead of merging into them.
    const setupCost = input.testReport.configure ? { L2Calls: input.testReport.configure.L2Calls } : undefined;
    const current = {
      ownerUid: caller.uid,
      authorName: displayName,
      title: input.listing.title,
      description: input.listing.description,
      kind: recipe.kind,
      category: input.listing.category,
      tags: input.listing.tags,
      trigger: recipe.trigger,
      permissions: recipe.permissions,
      sites: recipe.sites ?? [],
      price: input.listing.price,
      latestVersion: recipe.version,
      updatedAt: now,
      latestHash: g.contentHash,
      structureHash: g.structureHash,
      badge: { levelShare: share(g.report.levels), passRate: g.report.passRate, measuredAt: at, n: g.report.n, ...g.provenance },
      searchTokens: listingTokens(input.listing),
    };
    if (listing.exists) {
      tx.update(listingRef, { ...current, setupCost: setupCost ?? FieldValue.delete(), retest: FieldValue.delete() });
    } else {
      tx.set(listingRef, {
        ...current,
        ...(setupCost ? { setupCost } : {}),
        status: 'published',
        firstPublishedAt: now,
        firstHash: g.contentHash,
        parent: input.parent,
        stats: EMPTY_STATS,
        rating: { count: 0, sum: 0 },
        // What the next rankListings pass gives an empty listing, so a new one isn't sorted below every other.
        rankScore: rankScore({ stats: EMPTY_STATS, rating: { count: 0, sum: 0 }, updatedAt: Date.now() }, Date.now()),
        trending7d: 0,
      });
    }
    if (!user.exists) {
      tx.set(userRef, {
        displayName,
        ...(caller.token.picture ? { photoURL: caller.token.picture } : {}),
        createdAt: now,
        roles: [],
        trusted: false,
        sellerEligible: false,
        stats: { listings: 1, installs: 0, ratingAvg: 0 },
      });
    } else if (!listing.exists) {
      tx.update(userRef, { 'stats.listings': FieldValue.increment(1) });
    }
  });
}

export const publishRecipe = callable(
  { name: 'publishRecipe', schema: PublishInputSchema, auth: 'google', secrets: geminiSecrets() },
  async ({ data, caller }): Promise<PublishRecipeResponse> => {
    const store = db();
    await assertNotBanned(store, caller.uid);
    const g = await gate(data, serverConfig());

    const verdict = await moderate({ listing: data.listing, recipe: g.recipe }, geminiFromEnv());
    if (!verdict.ok) fail(verdict.error.code, verdict.error.message, verdict.error.detail);
    if (!verdict.value.ok) {
      fail('MODERATION_REJECTED', 'This listing breaks the store policy.', { reasons: verdict.value.reasons, source: verdict.value.source });
    }

    const icon = data.listing.iconUploadId ? await checkIconUpload(store, data.listing.iconUploadId, caller.uid, g.recipe.id) : undefined;
    await commit(store, caller, data, g, verdict.value);
    if (icon) await attachIcon(store, icon);
    const first = (await store.collection('listings').doc(g.recipe.id).get()).get('firstPublishedAt') as Timestamp | undefined;
    return {
      id: g.recipe.id, version: g.recipe.version, contentHash: g.contentHash, firstPublishedAt: first?.toMillis() ?? Date.now(),
      moderation: { source: verdict.value.source, ...(verdict.value.model ? { model: verdict.value.model } : {}) },
    };
  },
);
