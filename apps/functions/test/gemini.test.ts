// Server Gemini client over a fake @google/genai `models` object: no network.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeminiClient, geminiFromEnv, geminiSecrets } from '../src/lib/gemini';

type Params = { model: string; contents: string; config: Record<string, unknown> };

function sdk(impl: (p: Params) => Promise<{ text?: string }>) {
  const generateContent = vi.fn(impl);
  return { sdk: { models: { generateContent } } as never, generateContent };
}

const schema = { type: 'object' };

afterEach(() => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.FUNCTIONS_EMULATOR;
});

describe('createGeminiClient', () => {
  it('asks for JSON with the schema and parses the reply', async () => {
    const { sdk: s, generateContent } = sdk(async () => ({ text: '{"ok":true,"reasons":[]}' }));
    const r = await createGeminiClient('k', 'gemini-x', s).generateJson({ system: 'sys', prompt: 'p', schema });
    expect(r.ok && r.value.json).toEqual({ ok: true, reasons: [] });
    const p = generateContent.mock.calls[0]![0];
    expect(p).toMatchObject({ model: 'gemini-x', contents: 'p', config: { systemInstruction: 'sys', responseMimeType: 'application/json', responseJsonSchema: schema } });
  });

  it('returns json undefined for a reply that is not JSON', async () => {
    const { sdk: s } = sdk(async () => ({ text: 'not json' }));
    const r = await createGeminiClient('k', 'm', s).generateJson({ prompt: 'p', schema });
    expect(r.ok && r.value).toMatchObject({ json: undefined, raw: 'not json' });
  });

  it('maps SDK errors to CLOUD_UNAVAILABLE', async () => {
    const { sdk: s } = sdk(async () => {
      throw new Error('429 quota');
    });
    const r = await createGeminiClient('k', 'm', s).generateJson({ prompt: 'p', schema });
    expect(!r.ok && r.error.code).toBe('CLOUD_UNAVAILABLE');
  });

  it('times out and aborts the request', async () => {
    let signal: AbortSignal | undefined;
    const { sdk: s } = sdk((p) => {
      signal = p.config.abortSignal as AbortSignal;
      return new Promise(() => {});
    });
    const r = await createGeminiClient('k', 'm', s).generateJson({ prompt: 'p', schema, timeoutMs: 10 });
    expect(!r.ok && r.error.code).toBe('TIMEOUT');
    expect(signal?.aborted).toBe(true);
  });
});

describe('geminiFromEnv', () => {
  it('is undefined without GEMINI_API_KEY (local fallback) and a client with it', () => {
    expect(geminiFromEnv()).toBeUndefined();
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    expect(geminiFromEnv()?.model).toBe('gemini-3.5-flash-lite');
  });

  it('binds the secret only outside the emulator', () => {
    expect(geminiSecrets()).toHaveLength(1);
    process.env.FUNCTIONS_EMULATOR = 'true';
    expect(geminiSecrets()).toHaveLength(0);
  });
});
