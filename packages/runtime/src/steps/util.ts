import { err, ok, onceError, toText, type ErrorCode, type Json } from '@once/spec';
import type { StepResult } from '../context';

export const done = (value: Json = {}): StepResult => ok(value);
export const fail = (message: string, code: ErrorCode = 'STEP_FAILED', detail?: unknown): StepResult =>
  err(onceError(code, message, detail === undefined ? undefined : { detail }));

/** A param as text ('' when missing). */
export const text = (p: Record<string, Json>, key: string): string => toText(p[key] ?? null);

/** A param as optional text: undefined when missing or empty. */
export const optText = (p: Record<string, Json>, key: string): string | undefined => text(p, key) || undefined;
