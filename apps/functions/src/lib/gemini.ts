// Server-side Gemini (moderation, weekly re-test) through @google/genai with an API key from Secret
// Manager. Without a key (always, locally) geminiFromEnv() returns undefined and callers use their
// deterministic local fallback, labeled "local fallback". Replaced by a fake in tests (TESTING §4).
import { GoogleGenAI } from '@google/genai';
import { logger } from 'firebase-functions';
import { defineSecret } from 'firebase-functions/params';
import { err, ok, onceError, type Result } from '@once/spec';
import { isEmulator } from './admin';
import { serverConfig } from './config';

export const GEMINI_TIMEOUT_MS = 20_000;

export const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');

/**
 * Secrets to bind on functions that call Gemini. None in the emulator: binding one there makes
 * firebase-tools try Secret Manager, which is a network call we never make locally.
 */
export const geminiSecrets = (): (typeof GEMINI_API_KEY)[] => (isEmulator() ? [] : [GEMINI_API_KEY]);

export interface GeminiRequest {
  system?: string;
  prompt: string;
  /** JSON Schema for the reply. */
  schema: object;
  timeoutMs?: number;
}

export interface GeminiReply {
  /** undefined when the reply isn't JSON. */
  json: unknown;
  raw: string;
  ms: number;
}

export interface GeminiClient {
  readonly model: string;
  generateJson(req: GeminiRequest): Promise<Result<GeminiReply>>;
}

type Sdk = Pick<GoogleGenAI, 'models'>;

export function createGeminiClient(apiKey: string, model = serverConfig().cloudModel, sdk: Sdk = new GoogleGenAI({ apiKey })): GeminiClient {
  return {
    model,
    async generateJson({ system, prompt, schema, timeoutMs = GEMINI_TIMEOUT_MS }) {
      const started = Date.now();
      const abort = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => { abort.abort(); resolve('timeout'); }, timeoutMs);
      });
      try {
        // [VERIFY] @google/genai 1.x: responseJsonSchema with responseMimeType 'application/json'.
        const call = sdk.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...(system ? { systemInstruction: system } : {}),
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
            temperature: 0,
            abortSignal: abort.signal,
          },
        });
        const res = await Promise.race([call, timeout]);
        if (res === 'timeout') return err(onceError('TIMEOUT', `Gemini did not answer within ${timeoutMs} ms`));
        const raw = res.text ?? '';
        return ok({ json: parseJson(raw), raw, ms: Date.now() - started });
      } catch (e) {
        return err(onceError('CLOUD_UNAVAILABLE', `Gemini call failed: ${(e as Error)?.message ?? String(e)}`));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** The server Gemini client, or undefined when no GEMINI_API_KEY is configured (local runs). */
export function geminiFromEnv(): GeminiClient | undefined {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (key) return createGeminiClient(key);
  logger.info('GEMINI_API_KEY is not set: using the local fallback.');
  return undefined;
}
