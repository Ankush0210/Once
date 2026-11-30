// Nano has no token counting, so we estimate (LLD §9.2). Tune after the eval.
export const CHARS_PER_TOKEN = 3.5;
/** Default device budget: headroom under the ~9,216 tokens Nano accepts per call. */
export const DEVICE_TOKEN_LIMIT = 8000;

export const estTokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);
