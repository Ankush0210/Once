// What the Once web page may hand to the extension (IMPORT_INSTALLS, sw/external.ts): its installs' settings and saved
// rules, as data. The shape is checked strictly here; the side panel then checks each against the catalog, the recipe
// validator and the locator schema (import.ts) before the person is asked. No secrets: no field may look like one.
import { z } from 'zod';
import { JsonSchema } from '@once/spec';
import { HyIdSchema } from '../shared/messages';

export const IMPORT_MAX_INSTALLS = 50;
/** Raw JSON size of one IMPORT_INSTALLS message. */
export const IMPORT_MAX_CHARS = 1_000_000;
/** How long the person is asked; the web page stops waiting then, and a new import may replace it. */
export const IMPORT_TTL_MS = 120_000;
/** HAS_INSTALLS still says "waiting" this long after the TTL, so a yes given just before it is seen once saved. */
export const IMPORT_GRACE_MS = 10_000;

const SECRETISH = /pass(?:word|code)?|secret|token|card|cvv|cvc|iban|otp|\bpin\b/i;
const Scalar = z.union([z.string().max(4000), z.number().finite()]);

export const ImportedInstallSchema = z.object({
  id: HyIdSchema,
  catalogId: z.string().regex(/^[a-z0-9-]{1,64}$/),
  title: z.string().min(1).max(300),
  fields: z.record(z.string().max(64), Scalar)
    .refine((f) => Object.keys(f).length <= 50, 'too many fields')
    .refine((f) => !Object.keys(f).some((k) => SECRETISH.test(k)), 'a field looks like a secret'),
  allowCloud: z.boolean(),
  paused: z.boolean(),
  createdAt: z.number().finite(),
  configRev: z.number().int().nonnegative().optional(),
  recipe: z.unknown().optional(),
  // Which store listing it came from (apps/web hybrid storage.ts Install.listing); counts only, never trusted for access.
  listing: z.object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(64),
    version: z.string().min(1).max(40),
    authorName: z.string().max(200),
    price: z.object({ amount: z.number().int().min(0).max(100_000), currency: z.literal('USD') }).strict(),
  }).strict().optional(),
  state: z.object({
    binding: z.record(z.unknown()).optional(),
    snapshot: z.string().max(100_000).optional(),
    belowNotified: z.boolean().optional(),
    last: z.object({ at: z.number(), ok: z.boolean(), level: z.enum(['L0', 'L1', 'L2']), result: z.string().max(2000) }).strict().optional(),
    data: z.record(JsonSchema).optional(),
  }).strict(),
}).strict();
export type ImportedInstall = z.infer<typeof ImportedInstallSchema>;

export const ImportListSchema = z.array(ImportedInstallSchema).min(1).max(IMPORT_MAX_INSTALLS);
