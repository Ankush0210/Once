import { z } from 'zod';
import { JsonSchema } from './json';

export const ERROR_CODES = [
  'INVALID_RECIPE', 'PERMISSION_DENIED', 'CONFIRM_DECLINED', 'CONSENT_DECLINED', 'APPROVAL_EXPIRED',
  'DEVICE_UNAVAILABLE', 'CLOUD_UNAVAILABLE', 'QUOTA_REACHED', 'OFFLINE_QUEUED',
  'VERIFY_FAILED', 'TARGET_NOT_FOUND', 'ASSERT_FAILED', 'SITE_LOCK', 'SIGN_IN_REQUIRED',
  'TIMEOUT', 'FETCH_FAILED', 'STEP_FAILED', 'DISABLED', 'PAUSED', 'INTERNAL',
] as const;
export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const LEVELS = ['L0', 'L1', 'L2'] as const;
export const LevelSchema = z.enum(LEVELS);
export type Level = z.infer<typeof LevelSchema>;

export const OnceErrorSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  stepId: z.string().optional(),
  detail: JsonSchema.optional(),
});
export interface OnceError { code: ErrorCode; message: string; stepId?: string; detail?: unknown }

/** Module boundaries return results and don't throw (LLD §1). */
export type Result<T, E = OnceError> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
export const err = <E = OnceError>(error: E): { ok: false; error: E } => ({ ok: false, error });
export const onceError = (code: ErrorCode, message: string, extra?: { stepId?: string; detail?: unknown }): OnceError =>
  ({ code, message, ...extra });
