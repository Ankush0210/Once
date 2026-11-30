// Store contract shared by the client and apps/functions (LLD §14). Pure: zod + @once/spec only, so
// functions can import '@once/store-client/types' without pulling in the Firebase web SDK.
import { z } from 'zod';
import {
  CategorySchema, PermissionSchema, RecipeIdSchema, RecipeSchema, SemverSchema, TestCaseSchema, TestReportSchema,
  TriggerSchema,
} from '@once/spec';

// ---- Errors ---------------------------------------------------------------
// Functions throw HttpsError(httpsCodeFor(code), message, { code }); the client maps it back to StoreError.
export const STORE_ERROR_CODES = [
  'INVALID_ARGUMENT', 'UNAUTHENTICATED', 'GOOGLE_REQUIRED', 'PERMISSION_DENIED', 'NOT_ENTITLED', 'NOT_FOUND',
  'APP_CHECK', 'RATE_LIMITED', 'BANNED',
  // publishRecipe gate (LLD §14.3, card C4)
  'INVALID_RECIPE', 'HOSTILE', 'UNUSED_PERMISSION', 'REPORT_MISMATCH', 'LOW_PASS_RATE', 'DRY_RUN_REQUIRED',
  'MODERATION_REJECTED', 'MODERATION_UNAVAILABLE', 'DUPLICATE', 'ID_TAKEN', 'VERSION_EXISTS', 'SELLER_NOT_ELIGIBLE',
  // reviews, orders
  'NO_VERIFIED_RUN', 'NOT_FOR_SALE',
  'FAILED_PRECONDITION', 'UNAVAILABLE', 'INTERNAL',
] as const;
export const StoreErrorCodeSchema = z.enum(STORE_ERROR_CODES);
export type StoreErrorCode = z.infer<typeof StoreErrorCodeSchema>;

export interface StoreError { code: StoreErrorCode; message: string; detail?: unknown }

/** The `details` payload functions attach to an HttpsError. */
export const StoreErrorDetailsSchema = z.object({ code: StoreErrorCodeSchema, detail: z.unknown().optional() });

export type HttpsCode =
  | 'invalid-argument' | 'unauthenticated' | 'permission-denied' | 'not-found' | 'already-exists'
  | 'resource-exhausted' | 'failed-precondition' | 'unavailable' | 'internal';

/** Callable error code (firebase-functions `FunctionsErrorCode`) to use when throwing a StoreErrorCode. */
export function httpsCodeFor(code: StoreErrorCode): HttpsCode {
  switch (code) {
    case 'INVALID_ARGUMENT': case 'INVALID_RECIPE': case 'HOSTILE': case 'UNUSED_PERMISSION':
    case 'REPORT_MISMATCH': case 'LOW_PASS_RATE': case 'DRY_RUN_REQUIRED': case 'MODERATION_REJECTED':
      return 'invalid-argument';
    case 'UNAUTHENTICATED': case 'APP_CHECK': return 'unauthenticated';
    case 'PERMISSION_DENIED': case 'NOT_ENTITLED': case 'ID_TAKEN': case 'BANNED': return 'permission-denied';
    case 'NOT_FOUND': return 'not-found';
    case 'DUPLICATE': case 'VERSION_EXISTS': return 'already-exists';
    case 'RATE_LIMITED': return 'resource-exhausted';
    case 'GOOGLE_REQUIRED': case 'SELLER_NOT_ELIGIBLE': case 'NO_VERIFIED_RUN': case 'NOT_FOR_SALE':
    case 'FAILED_PRECONDITION':
      return 'failed-precondition';
    case 'MODERATION_UNAVAILABLE': case 'UNAVAILABLE': return 'unavailable';
    case 'INTERNAL': return 'internal';
  }
}

// ---- Shared pieces --------------------------------------------------------
export const HashSchema = z.string().regex(/^[0-9a-f]{64}$/);
/** Price in minor units. Test mode only (no real payments). */
export const PriceSchema = z.object({ amount: z.number().int().min(0).max(100_000), currency: z.literal('USD') }).strict();
export type Price = z.infer<typeof PriceSchema>;
export const RecipeKindSchema = z.enum(['watch', 'transform', 'act']);
export type RecipeKind = z.infer<typeof RecipeKindSchema>;
const count = z.number().int().nonnegative();
export const LevelCountsSchema = z.object({ L0: count, L1: count, L2: count }).strict();
export type LevelCounts = z.infer<typeof LevelCountsSchema>;
const uid = z.string().min(1).max(128);
const ms = z.number(); // epoch ms; reads convert Firestore Timestamps

export const entitlementId = (uid: string, recipeId: string): string => `${uid}_${recipeId}`;
export const runMarkId = entitlementId;
/** `listings/{id}/daily/{yyyymmdd}` key, UTC. */
export const dayKey = (at: number): string => new Date(at).toISOString().slice(0, 10).replace(/-/g, '');
export const iconPath = (recipeId: string): string => `icons/${recipeId}.png`;
export const ICON_MAX_BYTES = 256 * 1024;

// ---- Firestore documents (read view: `id` from the doc id, timestamps as epoch ms) ----
export const LISTING_STATUSES = ['published', 'unlisted', 'removed'] as const;
export const ListingStatusSchema = z.enum(LISTING_STATUSES);
export type ListingStatus = z.infer<typeof ListingStatusSchema>;

/**
 * Where a test report's numbers come from, shown on the badge (LLD §14.3). The server can't verify it, so a
 * missing one is stored as 'unlabeled'. Fake-model reports are refused outside the emulator.
 */
export const ReportProvenanceSchema = z.object({
  source: z.enum(['eval', 'studio', 'fake-ai-local']),
  model: z.string().trim().min(1).max(60).optional(),
}).strict();
export type ReportProvenance = z.infer<typeof ReportProvenanceSchema>;
export type BadgeSource = ReportProvenance['source'] | 'unlabeled';

export const BadgeSchema = z.object({
  levelShare: z.object({ L0: z.number(), L1: z.number(), L2: z.number() }),
  passRate: z.number().min(0).max(1),
  measuredAt: ms,
  model: z.string(),
  source: z.enum(['eval', 'studio', 'fake-ai-local', 'unlabeled']).optional(),
  n: count,
  stale: z.boolean().optional(), // set by retestListings
});
export type Badge = z.infer<typeof BadgeSchema>;

export const ListingStatsSchema = z.object({
  installs: count, activeUsers7d: count, runs7d: count, success7d: count,
  L0_7d: count, L1_7d: count, L2_7d: count, reports: count,
});
export type ListingStats = z.infer<typeof ListingStatsSchema>;
export const EMPTY_STATS: ListingStats = { installs: 0, activeUsers7d: 0, runs7d: 0, success7d: 0, L0_7d: 0, L1_7d: 0, L2_7d: 0, reports: 0 };

export const ListingSchema = z.object({
  id: RecipeIdSchema,
  ownerUid: uid,
  authorName: z.string(),
  title: z.string(),
  description: z.string(),
  kind: RecipeKindSchema,
  category: CategorySchema,
  tags: z.array(z.string()),
  trigger: TriggerSchema,
  permissions: z.array(PermissionSchema),
  sites: z.array(z.string()),
  price: PriceSchema,
  status: ListingStatusSchema,
  latestVersion: SemverSchema,
  firstPublishedAt: ms,
  updatedAt: ms,
  firstHash: HashSchema,
  latestHash: HashSchema,
  structureHash: HashSchema,
  parent: z.object({ id: RecipeIdSchema, version: SemverSchema }).optional(),
  badge: BadgeSchema.optional(),
  setupCost: z.object({ L2Calls: count }).optional(),
  stats: ListingStatsSchema.default(EMPTY_STATS),
  rating: z.object({ count, sum: z.number().nonnegative() }).default({ count: 0, sum: 0 }),
  rankScore: z.number().default(0),
  trending7d: z.number().default(0),
  searchTokens: z.array(z.string()).default([]),
});
export type Listing = z.infer<typeof ListingSchema>;

/** Summary of the test report kept on a version (LLD §14.1 "summary + hash"). */
export const VersionTestReportSchema = z.object({
  contentHash: HashSchema,
  n: count,
  pass: count,
  passRate: z.number().min(0).max(1),
  levels: LevelCountsSchema,
  at: ms.optional(),
}).passthrough();
export type VersionTestReport = z.infer<typeof VersionTestReportSchema>;

export const VersionSchema = z.object({
  version: SemverSchema, // doc id
  recipe: RecipeSchema,
  contentHash: HashSchema,
  changelog: z.string(),
  permissions: z.array(PermissionSchema),
  createdAt: ms,
  testReport: VersionTestReportSchema,
  testCases: z.array(TestCaseSchema).optional(), // text-only sources for retestListings
});
export type Version = z.infer<typeof VersionSchema>;

export const ReviewSchema = z.object({
  uid, // doc id
  rating: z.number().int().min(1).max(5),
  text: z.string().max(1000),
  createdAt: ms,
  updatedAt: ms,
  verifiedRuns: count,
  reply: z.object({ text: z.string().max(1000), at: ms }).optional(),
});
export type Review = z.infer<typeof ReviewSchema>;

export const DailySchema = z.object({
  date: z.string().regex(/^\d{8}$/), // doc id
  runs: count, success: count, L0: count, L1: count, L2: count, installs: count,
});
export type Daily = z.infer<typeof DailySchema>;

export const UserProfileSchema = z.object({
  uid, // doc id
  displayName: z.string(),
  photoURL: z.string().optional(),
  createdAt: ms,
  roles: z.array(z.literal('admin')).default([]),
  trusted: z.boolean().default(false),
  sellerEligible: z.boolean().default(false),
  /** Selling granted by demoStore on the local emulators, not earned by verified runs. */
  demoSeller: z.boolean().optional(),
  stats: z.object({ listings: count, installs: count, ratingAvg: z.number() }).default({ listings: 0, installs: 0, ratingAvg: 0 }),
  banned: z.boolean().optional(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const RunMarkSchema = z.object({ count, lastAt: ms });
export type RunMark = z.infer<typeof RunMarkSchema>;

export const EntitlementSchema = z.object({ uid, recipeId: RecipeIdSchema, orderId: z.string(), createdAt: ms });
export type Entitlement = z.infer<typeof EntitlementSchema>;

export const OrderSchema = z.object({
  id: z.string(), // doc id
  buyerUid: uid,
  sellerUid: uid,
  recipeId: RecipeIdSchema,
  amount: z.number().int().positive(),
  currency: z.literal('USD'),
  mode: z.literal('test'),
  status: z.literal('paid'),
  createdAt: ms,
});
export type Order = z.infer<typeof OrderSchema>;

export const REPORT_REASONS = ['harmful', 'deceptive', 'impersonation', 'adult', 'spam', 'brand', 'broken', 'other'] as const;
export const ReportReasonSchema = z.enum(REPORT_REASONS);
export const ReportSchema = z.object({
  id: z.string(), // doc id
  recipeId: RecipeIdSchema,
  uid,
  reason: ReportReasonSchema,
  text: z.string().max(1000),
  createdAt: ms,
  status: z.enum(['open', 'resolved']),
});
export type Report = z.infer<typeof ReportSchema>;

/** `demo/state`: what the demo pages render (LLD §13). */
export const DemoPageStateSchema = z.object({
  layout: z.enum(['v1', 'v2']),
  resultsPosted: z.boolean(),
  price: z.number().nonnegative(),
  inStock: z.boolean(),
});
export type DemoPageState = z.infer<typeof DemoPageStateSchema>;

// ---- Callables (LLD §14.3) ------------------------------------------------
const text1000 = z.string().max(1000);
const OkSchema = z.object({ ok: z.literal(true) });

export const ListingInputSchema = z.object({
  title: z.string().min(1).max(60),
  description: z.string().min(1).max(400),
  category: CategorySchema,
  tags: z.array(z.string().min(1).max(30)).max(5),
  price: PriceSchema,
  iconUploadId: z.string().max(128).optional(),
  changelog: z.string().max(1000),
}).strict();
export type ListingInput = z.infer<typeof ListingInputSchema>;

export const PublishRecipeRequestSchema = z.object({
  recipe: RecipeSchema,
  listing: ListingInputSchema,
  testReport: TestReportSchema,
  testCases: z.array(TestCaseSchema).max(50).optional(),
  /** Remix lineage: required when the structure matches another owner's listing (LLD §14.3). */
  parent: z.object({ id: RecipeIdSchema, version: SemverSchema }).strict().optional(),
  provenance: ReportProvenanceSchema.optional(),
}).strict();
/** Which policy check reviewed the listing, so the creator can see whether Gemini on the server read it. */
export const ModerationSourceSchema = z.object({ source: z.enum(['gemini', 'local fallback']), model: z.string().optional() });
export const PublishRecipeResponseSchema = z.object({
  id: RecipeIdSchema, version: SemverSchema, contentHash: HashSchema, firstPublishedAt: ms,
  moderation: ModerationSourceSchema.optional(),
});

export const RecordInstallRequestSchema = z.object({ recipeId: RecipeIdSchema, version: SemverSchema }).strict();

// Counts only: strict, so a payload carrying page text or outputs is rejected.
export const ReportRunRequestSchema = z.object({
  recipeId: RecipeIdSchema,
  version: SemverSchema,
  ok: z.boolean(),
  levels: LevelCountsSchema,
  ms: z.number().nonnegative().max(3_600_000),
}).strict();

export const SubmitReviewRequestSchema = z.object({
  recipeId: RecipeIdSchema, rating: z.number().int().min(1).max(5), text: text1000,
}).strict();
export const ReplyReviewRequestSchema = z.object({ recipeId: RecipeIdSchema, reviewerUid: uid, text: text1000.min(1) }).strict();

export const CreateTestOrderRequestSchema = z.object({ recipeId: RecipeIdSchema }).strict();
export const CreateTestOrderResponseSchema = z.object({ orderId: z.string(), created: z.boolean() });

export const ReportListingRequestSchema = z.object({ recipeId: RecipeIdSchema, reason: ReportReasonSchema, text: text1000 }).strict();
export const ReportListingResponseSchema = z.object({ reportId: z.string() });

export const ADMIN_ACTIONS = ['unpublish', 'restore', 'ban', 'unban', 'resolveReport'] as const;
/** `target` is a recipe id (unpublish/restore), a uid (ban/unban) or a report id (resolveReport). */
export const AdminActionRequestSchema = z.object({ action: z.enum(ADMIN_ACTIONS), target: z.string().min(1).max(128) }).strict();

export const GetIconUploadUrlRequestSchema = z.object({ recipeId: RecipeIdSchema }).strict();
export const GetIconUploadUrlResponseSchema = z.object({
  uploadId: z.string(), url: z.string().url(), expiresAt: ms, maxBytes: z.number().int().positive(), contentType: z.literal('image/png'),
});

export const DemoControlRequestSchema = z.object({
  layout: z.enum(['v1', 'v2']).optional(),
  resultsPosted: z.boolean().optional(),
  price: z.number().nonnegative().max(100_000).optional(),
  inStock: z.boolean().optional(),
  reset: z.boolean().optional(),
  key: z.string().max(200).optional(), // demo key when the caller has no admin claim
}).strict();
export const DemoControlResponseSchema = z.object({ state: DemoPageStateSchema });

/**
 * Local emulators only (refused elsewhere). grantSeller: the caller may sell, as `demoSeller`, because the
 * verified runs that normally earn it don't exist locally. rankNow: one rankListings pass, since the
 * scheduler doesn't run on the emulators.
 */
export const DemoStoreRequestSchema = z.object({ action: z.enum(['grantSeller', 'rankNow']) }).strict();

/** Every callable with its request and response schema. Functions parse `request` on input. */
export const CALLABLES = {
  publishRecipe: { request: PublishRecipeRequestSchema, response: PublishRecipeResponseSchema },
  recordInstall: { request: RecordInstallRequestSchema, response: OkSchema },
  reportRun: { request: ReportRunRequestSchema, response: OkSchema },
  submitReview: { request: SubmitReviewRequestSchema, response: OkSchema },
  replyReview: { request: ReplyReviewRequestSchema, response: OkSchema },
  createTestOrder: { request: CreateTestOrderRequestSchema, response: CreateTestOrderResponseSchema },
  reportListing: { request: ReportListingRequestSchema, response: ReportListingResponseSchema },
  adminAction: { request: AdminActionRequestSchema, response: OkSchema },
  getIconUploadUrl: { request: GetIconUploadUrlRequestSchema, response: GetIconUploadUrlResponseSchema },
  demoControl: { request: DemoControlRequestSchema, response: DemoControlResponseSchema },
  demoStore: { request: DemoStoreRequestSchema, response: OkSchema },
} as const;
export type CallableName = keyof typeof CALLABLES;
export type CallableRequest<N extends CallableName> = z.input<(typeof CALLABLES)[N]['request']>;
export type CallableResponse<N extends CallableName> = z.infer<(typeof CALLABLES)[N]['response']>;

export type PublishRecipeRequest = CallableRequest<'publishRecipe'>;
export type PublishRecipeResponse = CallableResponse<'publishRecipe'>;
export type RecordInstallRequest = CallableRequest<'recordInstall'>;
export type ReportRunRequest = CallableRequest<'reportRun'>;
export type SubmitReviewRequest = CallableRequest<'submitReview'>;
export type ReplyReviewRequest = CallableRequest<'replyReview'>;
export type CreateTestOrderRequest = CallableRequest<'createTestOrder'>;
export type CreateTestOrderResponse = CallableResponse<'createTestOrder'>;
export type ReportListingRequest = CallableRequest<'reportListing'>;
export type ReportListingResponse = CallableResponse<'reportListing'>;
export type AdminActionRequest = CallableRequest<'adminAction'>;
export type GetIconUploadUrlRequest = CallableRequest<'getIconUploadUrl'>;
export type GetIconUploadUrlResponse = CallableResponse<'getIconUploadUrl'>;
export type DemoControlRequest = CallableRequest<'demoControl'>;
export type DemoControlResponse = CallableResponse<'demoControl'>;
export type DemoStoreRequest = CallableRequest<'demoStore'>;
