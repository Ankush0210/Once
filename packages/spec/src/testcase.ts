import { z } from 'zod';
import { ActAssertSchema } from './catalog';
import { LevelSchema, OnceErrorSchema } from './errors';
import { JsonSchema } from './json';
import { SemverSchema } from './recipe';
import { FingerprintSchema, LocatorSchema } from './targets';

/** An image passed to a model or captured from a tab. `data` is base64 without the data: prefix. */
export const ImageRefSchema = z.object({
  mime: z.enum(['image/jpeg', 'image/png']),
  data: z.string(),
  id: z.string().optional(),
}).strict();
export type ImageRef = z.infer<typeof ImageRefSchema>;

/** `recipes/<id>/tests/<n>.json` (LLD §12). */
export const TestCaseSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  name: z.string().min(1).max(120),
  kind: z.enum(['data', 'act']),
  inputs: z.record(JsonSchema).optional(),
  source: z.object({ text: z.string().optional(), htmlFile: z.string().optional(), imageFile: z.string().optional() }).strict().optional(),
  startUrl: z.string().optional(),
  layout: z.enum(['v1', 'v2']).optional(),
  deviceAvailable: z.boolean().optional(),
  expected: z.record(z.union([z.object({ anyOf: z.array(JsonSchema).min(1) }).strict(), JsonSchema])).optional(),
  asserts: z.array(ActAssertSchema).optional(),
  hard: z.boolean().optional(),
}).strict();
export type TestCase = z.infer<typeof TestCaseSchema>;

export const StepLevelSchema = z.union([LevelSchema, z.literal('code'), z.literal('skipped')]);
export type StepLevel = z.infer<typeof StepLevelSchema>;

/** One test case's outcome; matches a `cases[]` entry of an eval results file. */
export const CaseResultSchema = z.object({
  id: z.string(),
  pass: z.boolean(),
  levels: z.record(StepLevelSchema),          // by step id
  failedChecks: z.array(z.string()),
  ms: z.number().nonnegative(),
  outputs: z.record(JsonSchema).optional(),
  error: OnceErrorSchema.optional(),
  screenshotId: z.string().optional(),
}).strict();
export type CaseResult = z.infer<typeof CaseResultSchema>;

const levelCounts = z.object({ L0: z.number().int().nonnegative(), L1: z.number().int().nonnegative(), L2: z.number().int().nonnegative() }).strict();

/** One recipe's results: a `recipes[]` entry of an eval results file, and the Studio test bench report. */
export const TestReportSchema = z.object({
  id: z.string(),
  version: SemverSchema,
  n: z.number().int().nonnegative(),
  levels: levelCounts,
  pass: z.number().int().nonnegative(),
  medianMs: z.object({ L0: z.number().optional(), L1: z.number().optional(), L2: z.number().optional() }).strict(),
  configure: z.object({ ok: z.number().int().nonnegative(), level: LevelSchema, L2Calls: z.number().int().nonnegative() }).strict().optional(),
  cases: z.array(CaseResultSchema),
  /** Set by the Studio test bench; publish attaches the report with this hash. */
  contentHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  at: z.number().optional(),
}).strict();
export type TestReport = z.infer<typeof TestReportSchema>;

/** Recorder output (LLD §10, §11.8). Password, card and hidden fields carry `masked: true` and no value. */
export const RecordedEventSchema = z.object({
  t: z.number(),
  kind: z.enum(['click', 'type', 'select', 'check', 'press', 'navigate', 'submit']),
  url: z.string(),
  fingerprint: FingerprintSchema.optional(),
  locator: LocatorSchema.optional(),
  value: z.string().max(2000).optional(),
  masked: z.boolean().optional(),
}).strict().refine((e) => !(e.masked && e.value !== undefined), { message: 'masked events carry no value', path: ['value'] });
export type RecordedEvent = z.infer<typeof RecordedEventSchema>;

export const RecordingSchema = z.object({ url: z.string(), events: z.array(RecordedEventSchema).max(500) }).strict();
export type Recording = z.infer<typeof RecordingSchema>;
