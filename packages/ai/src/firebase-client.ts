// The only file that imports firebase/ai (repo hard rule; ESLint enforces it). Checked against firebase 12.19 /
// @firebase/ai 2.16 types. The S4 spike on a real Chrome is still the source of truth for runtime behavior.
import { AIError, getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, InferenceSource, Schema } from 'firebase/ai';
import type { AI, GenerativeModel, Part } from 'firebase/ai';
import type { FirebaseApp, FirebaseOptions } from 'firebase/app';
import { err, ok, onceError, type ErrorCode, type OutSchema, type Result } from '@once/spec';
import { CLOUD_TIMEOUT_MS, DEVICE_TIMEOUT_MS, type AIClient, type BuiltPrompt, type GenerateOpts, type Generated } from './client';
import type { Policy } from './policy';
import { toFirebaseSchema, toJsonSchema } from './schema-convert';

/** Builder calls draft whole recipes, so they get more output tokens and time than run calls (LLD §9.1). */
export const BUILDER_MAX_OUTPUT_TOKENS = 8192;
export const BUILDER_TIMEOUT_MS = 60_000;

export interface FirebaseAIClientOpts {
  app: FirebaseApp;
  /** L2 model name, read on every call so Remote Config changes apply (e.g. `() => policy().cloudModel`). */
  model?: () => string;
  /**
   * L2 only: tried once when `model` is overloaded (503) or times out. The builder model was overloaded for minutes in
   * Chrome on 30 Nov 2026 while the lighter cloud model kept answering. Same prompt, same consent.
   */
  fallbackModel?: () => string;
  maxOutputTokens?: number;
  /** Defaults: DEVICE_TIMEOUT_MS for L1, CLOUD_TIMEOUT_MS for L2. */
  timeoutMs?: number;
}

/** The device call in progress in this page (see generate). */
let deviceTurn: Promise<unknown> = Promise.resolve();

/** Chrome's Prompt API global, the part we read. [VERIFY availability() states against the Chrome version in S4] */
interface LanguageModelGlobal { availability(options?: object): Promise<string> }

/**
 * One Firebase AI Logic model at one explicit level (ADR-3: never a PREFER_* mode, so the ledger knows the level).
 * L1 = Gemini Nano through Chrome's Prompt API; L2 = Gemini in the cloud.
 */
export class FirebaseAIClient implements AIClient {
  /** Why the last available() returned false; undefined when it returned true. */
  reason: string | undefined;
  private ai: AI | undefined;

  constructor(readonly level: 'L1' | 'L2', private readonly opts: FirebaseAIClientOpts) {}

  async available(): Promise<boolean> {
    this.reason = this.level === 'L1' ? await deviceUnavailableReason(this.opts.app.options) : cloudUnavailableReason(this.opts.app.options);
    return this.reason === undefined;
  }

  generate(p: BuiltPrompt, schema: OutSchema, opts: GenerateOpts = {}): Promise<Result<Generated>> {
    if (this.level === 'L2') return this.cloudWithFallback(p, schema, opts);
    // Gemini Nano answers one prompt at a time on the device. Two automations calling at once both ran past their
    // time limits in Chrome (29 Nov 2026), so device calls in this page take turns and each one's limit starts
    // when it actually runs.
    const turn = deviceTurn.then(() => this.generateNow(p, schema, opts));
    deviceTurn = turn.catch(() => undefined);
    return turn;
  }

  private async cloudWithFallback(p: BuiltPrompt, schema: OutSchema, opts: GenerateOpts): Promise<Result<Generated>> {
    const r = await this.generateNow(p, schema, opts);
    const other = this.opts.fallbackModel?.();
    if (r.ok || !other || other === this.opts.model?.() || opts.signal?.aborted) return r;
    // Busy, slow or over its daily limit: free-tier limits are per model, so the other model can still answer.
    if (r.error.code !== 'CLOUD_UNAVAILABLE' && r.error.code !== 'TIMEOUT' && r.error.code !== 'QUOTA_REACHED') return r;
    // The lighter model refused the builder's large schema ("too many states", 30 Nov 2026), so the fallback asks
    // for plain JSON; callers already check the reply in code (builder: PlanSchema, validateRecipe).
    return this.generateNow(p, schema, opts, other, false);
  }

  private async generateNow(p: BuiltPrompt, schema: OutSchema, opts: GenerateOpts, modelName?: string, strict = true): Promise<Result<Generated>> {
    const start = Date.now();
    if (opts.signal?.aborted) return err(onceError('TIMEOUT', 'aborted'));
    // Checked before any SDK call. Without the Prompt API the SDK builds no device adapter and would send an
    // ONLY_ON_DEVICE request to the cloud, so data would leave the device without consent.
    const down = this.level === 'L1' ? languageModelMissing() ?? noApiKey(this.opts.app.options) : cloudUnavailableReason(this.opts.app.options);
    if (down) return err(onceError(downCode(this.level), `${this.level} unavailable: ${down}`));

    const ac = new AbortController();
    const ms = this.opts.timeoutMs ?? (this.level === 'L1' ? deviceTimeoutFor(p.text.length, !!opts.image) : CLOUD_TIMEOUT_MS);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ac.abort(); }, ms);
    const onAbort = () => ac.abort();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    // The device path may ignore the signal [VERIFY in S4], so we also stop waiting ourselves.
    const aborted = new Promise<never>((_, reject) => ac.signal.addEventListener('abort', () => reject(ac.signal.reason), { once: true }));
    aborted.catch(() => {});
    try {
      const model = this.model(schema, opts, modelName, strict);
      // Without a response schema (the fallback model), the shape goes in the instructions instead; it is a fixed
      // instruction, not the person's data, and the reply is still checked in code.
      const parts: (string | Part)[] = [strict ? p.text : `${p.text}\n\nReply with only JSON that matches this JSON Schema:\n${JSON.stringify(toJsonSchema(schema))}`];
      if (opts.image) parts.push({ inlineData: { mimeType: opts.image.mime, data: opts.image.data } });
      const { response } = await Promise.race([model.generateContent(parts, { signal: ac.signal }), aborted]);
      if (this.level === 'L1' && response.inferenceSource !== InferenceSource.ON_DEVICE) {
        return err(onceError('DEVICE_UNAVAILABLE', `L1 reply came from ${response.inferenceSource ?? 'an unknown source'}, not the device`));
      }
      const raw = response.text();
      return ok({ json: parseReply(raw), raw, ms: Date.now() - start });
    } catch (e) {
      if (ac.signal.aborted) return err(onceError('TIMEOUT', timedOut ? `${this.level} call timed out after ${ms} ms` : 'aborted'));
      return err(onceError(errorCodeFor(e, this.level), `${this.level} call failed: ${messageOf(e)}`));
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  /** L1 only: download the device model if needed. Call from a user gesture (Chrome requires one to download). */
  async prepare(onProgress?: (fraction: number) => void): Promise<Result<void>> {
    if (this.level !== 'L1') return err(onceError('INTERNAL', 'prepare() is for the L1 client'));
    try {
      await this.model({ type: 'string' }, {}).initializeDeviceModel(onProgress);
      return ok(undefined);
    } catch (e) {
      return err(onceError(errorCodeFor(e, 'L1'), `L1 prepare failed: ${messageOf(e)}`));
    }
  }

  // A model per call: the schema is part of the model params on both levels.
  private model(schema: OutSchema, opts: GenerateOpts, modelName?: string, strict = true): GenerativeModel {
    this.ai ??= getAI(this.opts.app, { backend: new GoogleAIBackend() });
    if (this.level === 'L1') {
      // Device temperature is a deprecated create option, so it is not set. [VERIFY option path in S4]
      return getGenerativeModel(this.ai, {
        mode: InferenceMode.ONLY_ON_DEVICE,
        onDeviceParams: {
          // Chrome asks every Prompt API session to declare its languages (en/ja/es/de/fr supported). Image input is
          // declared only when this call sends one: a session that allows images answered text-only prompts about
          // 2.7x slower in Chrome on an M2 (38 s vs 14 s for a 12,500-char article, measured 29 Nov 2026).
          createOptions: {
            expectedInputs: [{ type: 'text', languages: ['en'] }, ...(opts.image ? [{ type: 'image' as const }] : [])],
            expectedOutputs: [{ type: 'text', languages: ['en'] }],
          },
          promptOptions: { responseConstraint: toJsonSchema(schema) },
        },
      });
    }
    return getGenerativeModel(this.ai, {
      mode: InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        model: modelName ?? this.opts.model?.() ?? '',
        generationConfig: {
          responseMimeType: 'application/json',
          ...(strict && { responseSchema: toFirebaseSchema(schema, Schema) }),
          ...(opts.temperature !== undefined && { temperature: opts.temperature }),
          ...(this.opts.maxOutputTokens !== undefined && { maxOutputTokens: this.opts.maxOutputTokens }),
        },
      },
    });
  }
}

/**
 * Gemini Nano's time grows with the prompt. Measured on an M2 in Chrome (29 Nov 2026): about 0.5 s per 1,000
 * characters of input on top of a few seconds, more for schema-bound answers. 1 s per 1,000 characters leaves margin,
 * so long inputs are not cut off while a hung call is still caught.
 */
export const deviceTimeoutFor = (promptChars: number, image = false): number =>
  DEVICE_TIMEOUT_MS + Math.ceil(promptChars / 1000) * 1000 + (image ? IMAGE_EXTRA_MS : 0);
/** A receipt photo's first on-device read timed out at 21 s and passed on retry (Chrome, M2, 29 Nov 2026). */
export const IMAGE_EXTRA_MS = 30_000;

/** The clients the extension and web app use. Models come only from policy() (Remote Config). */
export function createFirebaseClients(app: FirebaseApp, policy: () => Policy): { device: FirebaseAIClient; cloud: FirebaseAIClient; builder: FirebaseAIClient } {
  return {
    device: new FirebaseAIClient('L1', { app }),
    cloud: new FirebaseAIClient('L2', { app, model: () => policy().cloudModel }),
    builder: new FirebaseAIClient('L2', {
      app, model: () => policy().builderModel, fallbackModel: () => policy().cloudModel,
      maxOutputTokens: BUILDER_MAX_OUTPUT_TOKENS, timeoutMs: BUILDER_TIMEOUT_MS,
    }),
  };
}

/**
 * Why cloud AI can't run with this Firebase config, or undefined if it can. Local builds use the emulator project
 * `demo-once`, which has no AI Logic backend; cloud works once .env.local holds a real config.
 */
export function cloudUnavailableReason(o: FirebaseOptions): string | undefined {
  if (!o.apiKey) return 'the Firebase config has no apiKey; add a real Firebase config to .env.local to use cloud AI';
  if (!o.projectId || o.projectId.startsWith('demo-')) {
    return `Firebase project "${o.projectId ?? ''}" is a local demo project; add a real Firebase config to .env.local to use cloud AI`;
  }
  return undefined;
}

async function deviceUnavailableReason(o: FirebaseOptions): Promise<string | undefined> {
  const missing = languageModelMissing() ?? noApiKey(o);
  if (missing) return missing;
  try {
    // [VERIFY] Chrome returns 'available' | 'downloadable' | 'downloading' | 'unavailable'. Only 'available' runs now;
    // a download needs prepare() from a user gesture.
    const state = await languageModel()!.availability();
    return state === 'available' ? undefined : `on-device model is ${state}`;
  } catch (e) {
    return `LanguageModel.availability() failed: ${messageOf(e)}`;
  }
}

const languageModel = () => (globalThis as { LanguageModel?: LanguageModelGlobal }).LanguageModel;
const languageModelMissing = () => (languageModel()?.availability ? undefined : "Chrome's Prompt API (LanguageModel) is not present in this context");
// The SDK rejects an empty apiKey for every model, on-device included; any non-empty key works for L1.
const noApiKey = (o: FirebaseOptions) => (o.apiKey ? undefined : 'the Firebase config has no apiKey (the SDK requires one even on device)');

const downCode = (level: 'L1' | 'L2'): ErrorCode => (level === 'L1' ? 'DEVICE_UNAVAILABLE' : 'CLOUD_UNAVAILABLE');

/** SDK and browser errors → ErrorCode. Anything unknown means the level can't serve the call. */
export function errorCodeFor(e: unknown, level: 'L1' | 'L2'): ErrorCode {
  if (e instanceof Error && e.name === 'AbortError') return 'TIMEOUT';
  if (e instanceof AIError) {
    switch (e.code) {
      case 'response-error': // blocked or empty reply
      case 'parse-failed':
        return 'VERIFY_FAILED';
      case 'invalid-schema':
      case 'invalid-content':
        return 'INTERNAL';
      case 'fetch-error':
        if (e.customErrorData?.status === 429) return 'QUOTA_REACHED';
    }
  }
  return downCode(level);
}

/** The reply as JSON, or undefined. Tolerates a ```json fence, which models sometimes add. */
export function parseReply(raw: string): unknown {
  const text = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text);
  try {
    return JSON.parse(fenced ? fenced[1]! : text);
  } catch {
    return undefined;
  }
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
