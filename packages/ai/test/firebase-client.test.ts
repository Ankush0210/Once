import type { FirebaseApp } from 'firebase/app';
import type { OutSchema } from '@once/spec';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real SDK is never loaded here (TESTING §3): every export we use is a test double.
const sdk = vi.hoisted(() => {
  class AIError extends Error {
    constructor(readonly code: string, message: string, readonly customErrorData?: { status?: number }) { super(message); }
  }
  // Records how each schema node was built, so tests can compare against toFirebaseSchema(schema, Schema).
  const node = (type: string) => (p?: unknown) => ({ type, ...(p as object) });
  const Schema = { string: node('string'), enumString: node('enum'), number: node('number'), boolean: node('boolean'), array: node('array'), object: node('object') };
  return {
    AIError,
    Schema,
    getAI: vi.fn((app: unknown, opts: unknown) => ({ app, opts })),
    getGenerativeModel: vi.fn(),
    GoogleAIBackend: class GoogleAIBackend { readonly backendType = 'GOOGLE_AI'; },
  };
});

vi.mock('firebase/ai', () => ({
  getAI: sdk.getAI,
  getGenerativeModel: sdk.getGenerativeModel,
  GoogleAIBackend: sdk.GoogleAIBackend,
  AIError: sdk.AIError,
  Schema: sdk.Schema,
  InferenceMode: { PREFER_ON_DEVICE: 'prefer_on_device', ONLY_ON_DEVICE: 'only_on_device', ONLY_IN_CLOUD: 'only_in_cloud', PREFER_IN_CLOUD: 'prefer_in_cloud' },
  InferenceSource: { ON_DEVICE: 'on_device', IN_CLOUD: 'in_cloud' },
}));

import {
  BUILDER_TIMEOUT_MS, cloudUnavailableReason, createFirebaseClients, errorCodeFor, FirebaseAIClient, parseReply, deviceTimeoutFor, IMAGE_EXTRA_MS } from '../src/firebase-client';
import { CLOUD_TIMEOUT_MS, DEVICE_TIMEOUT_MS } from '../src/client';
import { policyFrom } from '../src/policy';
import { toFirebaseSchema, toJsonSchema } from '../src/schema-convert';

const REAL = { apiKey: 'AIza-real', projectId: 'once-prod', appId: '1:2:web:3' };
const DEMO = { apiKey: 'demo-key', projectId: 'demo-once', appId: '1:2:web:3' };
const app = (options: Record<string, string | undefined>) => ({ name: '[DEFAULT]', options, automaticDataCollectionEnabled: false }) as unknown as FirebaseApp;

const schema: OutSchema = { type: 'object', properties: { price: { type: 'number' }, note: { type: 'string', format: 'date' } }, required: ['price'] };
const prompt = { text: 'Extract the price. Text: Kettle 24.99', userText: 'Kettle 24.99', estTokens: 10 };

interface FakeModel { generateContent: ReturnType<typeof vi.fn>; initializeDeviceModel: ReturnType<typeof vi.fn> }

/** Every getGenerativeModel call returns a model that replies `text` from `source`. */
function reply(text: string, source: 'on_device' | 'in_cloud' | undefined): FakeModel {
  const model = {
    generateContent: vi.fn(async () => ({ response: { text: () => text, inferenceSource: source } })),
    initializeDeviceModel: vi.fn(async () => {}),
  };
  sdk.getGenerativeModel.mockReturnValue(model);
  return model;
}

function failWith(e: unknown): void {
  sdk.getGenerativeModel.mockReturnValue({ generateContent: vi.fn(async () => { throw e; }) });
}

function hang(): FakeModel {
  const model = { generateContent: vi.fn(() => new Promise(() => {})), initializeDeviceModel: vi.fn() };
  sdk.getGenerativeModel.mockReturnValue(model);
  return model;
}

const languageModel = (availability: string | (() => Promise<string>)) => ({
  availability: vi.fn(typeof availability === 'string' ? async () => availability : availability),
});

const device = (options = DEMO) => new FirebaseAIClient('L1', { app: app(options) });
const cloud = (options = REAL, model = 'gemini-test') => new FirebaseAIClient('L2', { app: app(options), model: () => model });

beforeEach(() => {
  sdk.getAI.mockClear();
  sdk.getGenerativeModel.mockReset();
  vi.stubGlobal('LanguageModel', languageModel('available'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('mode per level', () => {
  it('L1 uses ONLY_ON_DEVICE with the JSON Schema as responseConstraint', async () => {
    const model = reply('{"price":24.99}', 'on_device');
    const r = await device().generate(prompt, schema);
    expect(r).toEqual({ ok: true, value: { json: { price: 24.99 }, raw: '{"price":24.99}', ms: expect.any(Number) } });
    expect(sdk.getGenerativeModel).toHaveBeenCalledTimes(1);
    const [, params] = sdk.getGenerativeModel.mock.calls[0]!;
    expect(params).toEqual({
      mode: 'only_on_device',
      onDeviceParams: {
        createOptions: {
          expectedInputs: [{ type: 'text', languages: ['en'] }],
          expectedOutputs: [{ type: 'text', languages: ['en'] }],
        },
        promptOptions: { responseConstraint: toJsonSchema(schema) },
      },
    });
    expect(params).not.toHaveProperty('inCloudParams');
    expect(model.generateContent).toHaveBeenCalledWith([prompt.text], { signal: expect.any(AbortSignal) });
  });

  it('L2 uses ONLY_IN_CLOUD with responseMimeType and a Firebase responseSchema', async () => {
    reply('{"price":24.99}', 'in_cloud');
    const r = await cloud().generate(prompt, schema, { temperature: 0 });
    expect(r.ok && r.value.json).toEqual({ price: 24.99 });
    const [, params] = sdk.getGenerativeModel.mock.calls[0]!;
    expect(params).toEqual({
      mode: 'only_in_cloud',
      inCloudParams: {
        model: 'gemini-test',
        generationConfig: { responseMimeType: 'application/json', responseSchema: toFirebaseSchema(schema, sdk.Schema), temperature: 0 },
      },
    });
    expect(params).not.toHaveProperty('onDeviceParams');
  });

  it('never uses a PREFER_* mode', async () => {
    reply('{}', 'on_device');
    await device().generate(prompt, schema);
    reply('{}', 'in_cloud');
    await cloud().generate(prompt, schema);
    for (const [, params] of sdk.getGenerativeModel.mock.calls) expect(params.mode).toMatch(/^only_/);
  });

  it('creates the AI instance once, with the Gemini Developer API backend', async () => {
    reply('{}', 'in_cloud');
    const c = cloud();
    await c.generate(prompt, schema);
    await c.generate(prompt, schema);
    expect(sdk.getAI).toHaveBeenCalledTimes(1);
    expect(sdk.getAI.mock.calls[0]![1]).toEqual({ backend: expect.any(sdk.GoogleAIBackend) });
  });

  it('reads the cloud model name on every call, so Remote Config changes apply', async () => {
    reply('{}', 'in_cloud');
    let name = 'gemini-a';
    const c = new FirebaseAIClient('L2', { app: app(REAL), model: () => name });
    await c.generate(prompt, schema);
    name = 'gemini-b';
    await c.generate(prompt, schema);
    expect(sdk.getGenerativeModel.mock.calls.map(([, p]) => p.inCloudParams.model)).toEqual(['gemini-a', 'gemini-b']);
  });

  it('passes maxOutputTokens when a budget is set', async () => {
    reply('{}', 'in_cloud');
    await new FirebaseAIClient('L2', { app: app(REAL), model: () => 'm', maxOutputTokens: 8192 }).generate(prompt, schema);
    expect(sdk.getGenerativeModel.mock.calls[0]![1].inCloudParams.generationConfig.maxOutputTokens).toBe(8192);
  });
});

describe('builder fallback model', () => {
  const ok = { response: { text: () => '{"price":1}', inferenceSource: 'in_cloud' } };
  const withFallback = () => new FirebaseAIClient('L2', { app: app(REAL), model: () => 'big', fallbackModel: () => 'light' });
  const modelsUsed = () => sdk.getGenerativeModel.mock.calls.map((c) => (c[1] as { inCloudParams: { model: string } }).inCloudParams.model);

  it('an overloaded model (503) is tried once more on the fallback model', async () => {
    const busy = new sdk.AIError('fetch-error', 'high demand', { status: 503 });
    sdk.getGenerativeModel
      .mockReturnValueOnce({ generateContent: vi.fn(async () => { throw busy; }) })
      .mockReturnValueOnce({ generateContent: vi.fn(async () => ok) });
    const r = await withFallback().generate(prompt, schema);
    expect(r.ok).toBe(true);
    expect(modelsUsed()).toEqual(['big', 'light']);
    // The fallback asks for plain JSON (the lighter model refused large schemas); the first call stays strict.
    const configs = sdk.getGenerativeModel.mock.calls.map((c) => (c[1] as { inCloudParams: { generationConfig: Record<string, unknown> } }).inCloudParams.generationConfig);
    expect(configs[0]).toHaveProperty('responseSchema');
    expect(configs[1]).not.toHaveProperty('responseSchema');
    expect(configs[1]).toMatchObject({ responseMimeType: 'application/json' });
    const second = (sdk.getGenerativeModel.mock.results[1]!.value as { generateContent: ReturnType<typeof vi.fn> }).generateContent;
    expect(second.mock.calls[0]![0][0]).toContain('Reply with only JSON that matches this JSON Schema');
  });

  it('a model over its daily limit (429) is tried once more on the fallback model', async () => {
    // Free-tier limits are per model ("limit: 20, model: gemini-3.5-flash", 30 Nov 2026), so the other model still has room.
    const quota = new sdk.AIError('fetch-error', 'quota exceeded', { status: 429 });
    sdk.getGenerativeModel
      .mockReturnValueOnce({ generateContent: vi.fn(async () => { throw quota; }) })
      .mockReturnValueOnce({ generateContent: vi.fn(async () => ok) });
    expect((await withFallback().generate(prompt, schema)).ok).toBe(true);
    expect(modelsUsed()).toEqual(['big', 'light']);
  });

  it('no fallback for errors that another model would not fix, for an aborted call, or without one', async () => {
    failWith(new sdk.AIError('invalid-schema', 'bad'));
    expect((await withFallback().generate(prompt, schema)).ok).toBe(false);
    expect(modelsUsed()).toEqual(['big']);
    sdk.getGenerativeModel.mockClear();
    failWith(new sdk.AIError('fetch-error', 'busy', { status: 503 }));
    expect((await cloud().generate(prompt, schema)).ok).toBe(false);
    expect(modelsUsed()).toEqual(['gemini-test']);
  });
});

describe('image input', () => {
  it('sends JPEG/PNG inline after the text, on both levels', async () => {
    const image = { mime: 'image/png' as const, data: 'iVBORw0KGgo=' };
    const d = reply('{}', 'on_device');
    await device().generate(prompt, schema, { image });
    expect(d.generateContent.mock.calls[0]![0]).toEqual([prompt.text, { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }]);
    // Only an image call declares image input: declaring it slows text-only prompts a lot (see firebase-client.ts).
    const lastParams = sdk.getGenerativeModel.mock.calls.at(-1)![1] as { onDeviceParams: { createOptions: { expectedInputs: unknown[] } } };
    expect(lastParams.onDeviceParams.createOptions.expectedInputs).toEqual([{ type: 'text', languages: ['en'] }, { type: 'image' }]);
    const c = reply('{}', 'in_cloud');
    await cloud().generate(prompt, schema, { image: { mime: 'image/jpeg', data: '/9j/' } });
    expect(c.generateContent.mock.calls[0]![0][1]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: '/9j/' } });
  });
});

describe('replies', () => {
  it('returns json undefined (and the raw text) when the reply is not JSON', async () => {
    reply('Sure! The price is 24.99', 'on_device');
    const r = await device().generate(prompt, schema);
    expect(r).toEqual({ ok: true, value: { json: undefined, raw: 'Sure! The price is 24.99', ms: expect.any(Number) } });
  });

  it('parseReply accepts plain and fenced JSON', () => {
    expect(parseReply(' {"a":1} ')).toEqual({ a: 1 });
    expect(parseReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseReply('```\n[1]\n```')).toEqual([1]);
    expect(parseReply('nope')).toBeUndefined();
    expect(parseReply('')).toBeUndefined();
  });

  it('rejects an L1 reply that did not come from the device', async () => {
    reply('{"price":1}', 'in_cloud');
    const r = await device().generate(prompt, schema);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('DEVICE_UNAVAILABLE');
  });
});

describe('timeouts', () => {
  it('L1 times out after the size-scaled device limit and aborts the request signal', async () => {
    vi.useFakeTimers();
    const model = hang();
    const limit = deviceTimeoutFor(prompt.text.length);
    const p = device().generate(prompt, schema);
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(model.generateContent).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'TIMEOUT', message: expect.stringContaining(String(limit)) });
    const signal = model.generateContent.mock.calls[0]![1].signal as AbortSignal;
    expect(signal.aborted).toBe(true);
  });

  it('device calls take turns: a second call waits, and its time limit starts only when it runs', async () => {
    vi.useFakeTimers();
    const first = hang();
    const d = device();
    const limit = deviceTimeoutFor(prompt.text.length);
    const a = d.generate(prompt, schema);
    const b = d.generate(prompt, schema);
    await vi.advanceTimersByTimeAsync(1);
    expect(first.generateContent).toHaveBeenCalledTimes(1); // b waits for a
    await vi.advanceTimersByTimeAsync(limit);
    expect((await a).ok).toBe(false); // a timed out; b starts now
    expect(first.generateContent).toHaveBeenCalledTimes(2);
    let settled = false;
    void b.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(limit - 10);
    expect(settled).toBe(false); // b still has its own time left
    await vi.advanceTimersByTimeAsync(20);
    expect((await b).ok).toBe(false);
  });

  it('the device limit grows 1 s per 1,000 prompt characters (long articles are not cut off)', () => {
    expect(deviceTimeoutFor(0)).toBe(DEVICE_TIMEOUT_MS);
    expect(deviceTimeoutFor(999)).toBe(DEVICE_TIMEOUT_MS + 1000);
    expect(deviceTimeoutFor(14_000)).toBe(DEVICE_TIMEOUT_MS + 14_000);
    expect(deviceTimeoutFor(500, true)).toBe(DEVICE_TIMEOUT_MS + 1000 + IMAGE_EXTRA_MS); // photos take longer
  });

  it('L2 times out after CLOUD_TIMEOUT_MS', async () => {
    vi.useFakeTimers();
    hang();
    const p = cloud().generate(prompt, schema);
    await vi.advanceTimersByTimeAsync(CLOUD_TIMEOUT_MS);
    const r = await p;
    expect(!r.ok && r.error.code).toBe('TIMEOUT');
  });

  it('the builder client gets a longer timeout, then one try on the cloud model', async () => {
    vi.useFakeTimers();
    hang();
    const { builder } = createFirebaseClients(app(REAL), () => policyFrom());
    let done = false;
    const p = builder.generate(prompt, schema).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(CLOUD_TIMEOUT_MS);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(BUILDER_TIMEOUT_MS - CLOUD_TIMEOUT_MS + 1);
    expect(done).toBe(false); // the builder model timed out; the fallback model is trying
    await vi.advanceTimersByTimeAsync(BUILDER_TIMEOUT_MS);
    expect((await p).ok).toBe(false);
    const models = sdk.getGenerativeModel.mock.calls.map((c) => (c[1] as { inCloudParams: { model: string } }).inCloudParams.model);
    expect(models).toEqual([policyFrom().builderModel, policyFrom().cloudModel]);
  });

  it("the caller's signal aborts the call as TIMEOUT", async () => {
    hang();
    const ac = new AbortController();
    const p = device().generate(prompt, schema, { signal: ac.signal });
    ac.abort();
    const r = await p;
    expect(r).toMatchObject({ ok: false, error: { code: 'TIMEOUT', message: 'aborted' } });
  });

  it('an already-aborted signal makes no SDK call', async () => {
    const ac = new AbortController();
    ac.abort();
    const r = await device().generate(prompt, schema, { signal: ac.signal });
    expect(!r.ok && r.error.code).toBe('TIMEOUT');
    expect(sdk.getGenerativeModel).not.toHaveBeenCalled();
  });
});

describe('error mapping', () => {
  const cases: [string, 'L1' | 'L2', unknown, string][] = [
    ['L1 API not enabled', 'L1', new sdk.AIError('api-not-enabled', 'Local LanguageModel API not available'), 'DEVICE_UNAVAILABLE'],
    ['L1 unsupported', 'L1', new sdk.AIError('unsupported', 'ONLY_ON_DEVICE, but no model'), 'DEVICE_UNAVAILABLE'],
    ['L1 DOMException (input too large)', 'L1', new DOMException('too large', 'QuotaExceededError'), 'DEVICE_UNAVAILABLE'],
    ['L2 fetch error', 'L2', new sdk.AIError('fetch-error', 'network', { status: 503 }), 'CLOUD_UNAVAILABLE'],
    ['L2 429', 'L2', new sdk.AIError('fetch-error', 'rate', { status: 429 }), 'QUOTA_REACHED'],
    ['L2 api not enabled', 'L2', new sdk.AIError('api-not-enabled', 'enable it'), 'CLOUD_UNAVAILABLE'],
    ['L2 no api key', 'L2', new sdk.AIError('no-api-key', 'missing'), 'CLOUD_UNAVAILABLE'],
    ['blocked reply', 'L2', new sdk.AIError('response-error', 'blocked: SAFETY'), 'VERIFY_FAILED'],
    ['unparseable reply', 'L1', new sdk.AIError('parse-failed', 'bad'), 'VERIFY_FAILED'],
    ['our schema is invalid', 'L2', new sdk.AIError('invalid-schema', 'bad schema'), 'INTERNAL'],
    ['AbortError', 'L2', new DOMException('aborted', 'AbortError'), 'TIMEOUT'],
    ['plain TypeError on L2', 'L2', new TypeError('Failed to fetch'), 'CLOUD_UNAVAILABLE'],
  ];
  it.each(cases)('%s', async (_name, level, e, code) => {
    failWith(e);
    const c = level === 'L1' ? device() : cloud();
    const r = await c.generate(prompt, schema);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe(code);
      expect(r.error.message).toContain(level);
    }
    expect(errorCodeFor(e, level)).toBe(code);
  });

  it('a thrown getGenerativeModel (e.g. NO_API_KEY) is a Result, not an exception', async () => {
    sdk.getGenerativeModel.mockImplementation(() => { throw new sdk.AIError('no-api-key', 'apiKey empty'); });
    const r = await device().generate(prompt, schema);
    expect(!r.ok && r.error.code).toBe('DEVICE_UNAVAILABLE');
  });
});

describe('L1 availability', () => {
  it('is true when LanguageModel.availability() says available', async () => {
    const c = device();
    expect(await c.available()).toBe(true);
    expect(c.reason).toBeUndefined();
  });

  it.each(['downloadable', 'downloading', 'unavailable'])('is false when availability is %s, with a reason', async (state) => {
    vi.stubGlobal('LanguageModel', languageModel(state));
    const c = device();
    expect(await c.available()).toBe(false);
    expect(c.reason).toContain(state);
  });

  it('is false when the Prompt API is absent', async () => {
    vi.stubGlobal('LanguageModel', undefined);
    const c = device();
    expect(await c.available()).toBe(false);
    expect(c.reason).toMatch(/LanguageModel/);
  });

  it('is false when availability() throws', async () => {
    vi.stubGlobal('LanguageModel', languageModel(async () => { throw new Error('boom'); }));
    const c = device();
    expect(await c.available()).toBe(false);
    expect(c.reason).toContain('boom');
  });

  it('is false without any apiKey (the SDK needs one even on device)', async () => {
    const c = device({ ...DEMO, apiKey: '' });
    expect(await c.available()).toBe(false);
    expect(c.reason).toMatch(/apiKey/);
  });

  it('works with the local demo config (device AI needs no real project)', async () => {
    expect(await device(DEMO).available()).toBe(true);
  });

  it('generate without the Prompt API makes no SDK call, so nothing can fall through to the cloud', async () => {
    vi.stubGlobal('LanguageModel', undefined);
    reply('{}', 'in_cloud');
    const r = await device().generate(prompt, schema);
    expect(!r.ok && r.error.code).toBe('DEVICE_UNAVAILABLE');
    expect(sdk.getGenerativeModel).not.toHaveBeenCalled();
  });

  it('prepare() downloads the device model through the SDK', async () => {
    const model = reply('{}', 'on_device');
    const progress = vi.fn();
    expect(await device().prepare(progress)).toEqual({ ok: true, value: undefined });
    expect(model.initializeDeviceModel).toHaveBeenCalledWith(progress);
    expect(sdk.getGenerativeModel.mock.calls[0]![1].mode).toBe('only_on_device');
  });

  it('prepare() is L1 only and reports SDK failures', async () => {
    expect(await cloud().prepare()).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    sdk.getGenerativeModel.mockReturnValue({ initializeDeviceModel: vi.fn(async () => { throw new sdk.AIError('api-not-enabled', 'no'); }) });
    expect(await device().prepare()).toMatchObject({ ok: false, error: { code: 'DEVICE_UNAVAILABLE' } });
  });
});

describe('L2 availability (local-only builds)', () => {
  it('is true with a real-looking Firebase config', async () => {
    const c = cloud(REAL);
    expect(await c.available()).toBe(true);
    expect(c.reason).toBeUndefined();
  });

  it('is false for a demo- project, with a clear reason', async () => {
    const c = cloud(DEMO);
    expect(await c.available()).toBe(false);
    expect(c.reason).toMatch(/demo-once/);
    expect(c.reason).toMatch(/\.env\.local/);
  });

  it('is false without an apiKey or projectId', async () => {
    expect(await cloud({ ...REAL, apiKey: undefined } as never).available()).toBe(false);
    expect(await cloud({ ...REAL, projectId: undefined } as never).available()).toBe(false);
  });

  it('generate on a demo project returns CLOUD_UNAVAILABLE without touching the SDK', async () => {
    const r = await cloud(DEMO).generate(prompt, schema);
    expect(r).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE', message: expect.stringContaining('demo-once') } });
    expect(sdk.getAI).not.toHaveBeenCalled();
    expect(sdk.getGenerativeModel).not.toHaveBeenCalled();
  });

  it('cloudUnavailableReason', () => {
    expect(cloudUnavailableReason(REAL)).toBeUndefined();
    expect(cloudUnavailableReason({ ...REAL, apiKey: '' })).toMatch(/apiKey/);
    expect(cloudUnavailableReason({ ...REAL, projectId: 'demo-x' })).toMatch(/demo-x/);
    expect(cloudUnavailableReason({})).toMatch(/apiKey/);
  });
});

describe('createFirebaseClients', () => {
  it('builds L1, L2 and builder clients whose models come from policy()', async () => {
    reply('{}', 'in_cloud');
    const policy = policyFrom((k) => ({ cloud_model: 'gemini-run', builder_model: 'gemini-build' } as Record<string, string>)[k]);
    const { device: d, cloud: c, builder } = createFirebaseClients(app(REAL), () => policy);
    expect([d.level, c.level, builder.level]).toEqual(['L1', 'L2', 'L2']);
    await c.generate(prompt, schema);
    await builder.generate(prompt, schema);
    const [run, build] = sdk.getGenerativeModel.mock.calls.map(([, p]) => p.inCloudParams);
    expect(run.model).toBe('gemini-run');
    expect(run.generationConfig.maxOutputTokens).toBeUndefined();
    expect(build.model).toBe('gemini-build');
    expect(build.generationConfig.maxOutputTokens).toBeGreaterThan(0);
  });
});
