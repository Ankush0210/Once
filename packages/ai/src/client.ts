import type { ImageRef, OutSchema, Result } from '@once/spec';

/** A prompt ready to send (LLD §9.2). `userText` is the user's data inside it: the part the consent dialog previews. */
export interface BuiltPrompt { text: string; userText: string; estTokens: number }

export interface GenerateOpts { signal?: AbortSignal; image?: ImageRef; temperature?: number }
export interface Generated { json: unknown; raw: string; ms: number }

/** One model at one level (LLD §9.1). `json` is undefined when the model's reply is not valid JSON. */
export interface AIClient {
  readonly level: 'L1' | 'L2';
  available(): Promise<boolean>;
  /** Why the last available() said no, in plain words (e.g. no real Firebase config). */
  readonly reason?: string | undefined;
  generate(p: BuiltPrompt, schema: OutSchema, opts?: GenerateOpts): Promise<Result<Generated>>;
}

// LLD §5.2. A timeout counts as a verify failure with check 'timeout'.
export const DEVICE_TIMEOUT_MS = 20_000;
export const CLOUD_TIMEOUT_MS = 25_000;
