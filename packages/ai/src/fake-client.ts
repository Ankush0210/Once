import { err, ErrorCodeSchema, ok, onceError, type ErrorCode, type OutSchema, type Result } from '@once/spec';
import { z } from 'zod';
import type { AIClient, BuiltPrompt, GenerateOpts, Generated } from './client';

/**
 * One scripted reply. The first unused rule whose `match` (regex on the prompt text) fits answers the call.
 * `times` limits how often a rule answers (default: always), so `[{ json: bad, times: 1 }, { json: good }]`
 * scripts "fail, then pass".
 */
export interface FakeRule {
  match?: RegExp | string;
  json?: unknown;
  raw?: string;
  fail?: 'timeout' | 'error';
  /** Error code for `fail: 'error'` (default: DEVICE_UNAVAILABLE for L1, CLOUD_UNAVAILABLE for L2). */
  code?: ErrorCode;
  latencyMs?: number;
  times?: number;
  /**
   * Answers a pick prompt (configure, heal, re-locate): for each requested key, the cid of the first candidate line
   * (`cid|role|name|region|near:…`) that this regex source matches; keys without a regex or a match get "none".
   * Candidate ids depend on the page, so scripts name elements instead (E2E).
   */
  pick?: Record<string, string>;
}

export interface FakeCall { text: string; prompt: BuiltPrompt; schema: OutSchema; opts?: GenerateOpts }
export interface FakeScript { available?: boolean; rules: FakeRule[] }

/** Test double for AIClient (TESTING §3). Records every call, including calls made while unavailable. */
export class FakeAIClient implements AIClient {
  readonly calls: FakeCall[] = [];
  private rules: { rule: FakeRule; used: number }[] = [];
  private isAvailable = true;

  constructor(readonly level: 'L1' | 'L2', script: FakeRule[] | FakeScript = []) {
    this.setScript(script);
  }

  setScript(script: FakeRule[] | FakeScript): void {
    const s = Array.isArray(script) ? { rules: script } : script;
    this.rules = s.rules.map((rule) => ({ rule, used: 0 }));
    if (s.available !== undefined) this.isAvailable = s.available;
  }

  setAvailable(v: boolean): void { this.isAvailable = v; }

  async available(): Promise<boolean> { return this.isAvailable; }

  async generate(prompt: BuiltPrompt, schema: OutSchema, opts?: GenerateOpts): Promise<Result<Generated>> {
    this.calls.push({ text: prompt.text, prompt, schema, ...(opts && { opts }) });
    const down = this.level === 'L1' ? 'DEVICE_UNAVAILABLE' : 'CLOUD_UNAVAILABLE';
    if (!this.isAvailable) return err(onceError(down, `fake ${this.level} client is unavailable`));
    const entry = this.rules.find(({ rule, used }) => used < (rule.times ?? Infinity) && matches(rule.match, prompt.text));
    if (!entry) return err(onceError('INTERNAL', `fake ${this.level} client: no scripted reply matches the prompt`));
    entry.used++;
    const { rule } = entry;
    const ms = rule.latencyMs ?? 0;
    if (!(await wait(ms, opts?.signal))) return err(onceError('TIMEOUT', 'aborted'));
    if (rule.fail === 'timeout') return err(onceError('TIMEOUT', `fake ${this.level} timeout`));
    if (rule.fail === 'error') return err(onceError(rule.code ?? down, `fake ${this.level} error`));
    const json = rule.pick ? pickReply(prompt.text, rule.pick) : rule.json;
    const raw = rule.raw ?? JSON.stringify(json ?? null);
    return ok({ json: json !== undefined ? json : parse(raw), raw, ms });
  }
}

function matches(m: RegExp | string | undefined, text: string): boolean {
  if (m === undefined) return true;
  return (typeof m === 'string' ? new RegExp(m) : m).test(text);
}

/** `{ picks: [{ key, cid }] }` for the keys the pick prompt's Output line asks for. */
export function pickReply(text: string, pick: Record<string, string>): { picks: { key: string; cid: string }[] } {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith('Candidates ('));
  const candidates: string[] = [];
  for (const l of start < 0 ? [] : lines.slice(start + 1)) {
    if (!/^[^|]+\|[^|]*\|/.test(l)) break;
    candidates.push(l);
  }
  const output = lines.find((l) => l.startsWith('Output: {"picks"')) ?? '';
  const keys = [...output.matchAll(/\{"key":"([^"]+)"/g)].map((m) => m[1]!);
  return {
    picks: keys.map((key) => {
      const re = pick[key] === undefined ? undefined : new RegExp(pick[key]!, 'i');
      const line = re ? candidates.find((c) => re.test(c)) : undefined;
      return { key, cid: line ? line.split('|')[0]!.trim() : 'none' };
    }),
  };
}

function parse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return undefined; }
}

/** Resolves false if the signal aborts first. Uses setTimeout so fake timers control it. */
function wait(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(true); }, ms);
    const onAbort = () => { clearTimeout(t); resolve(false); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// ---- JSON scripts (extension test builds read chrome.storage.local['__fakeAiScript']) ----

const RuleJsonSchema = z.object({
  match: z.string().max(1000).optional(),
  json: z.unknown().optional(),
  raw: z.string().optional(),
  fail: z.enum(['timeout', 'error']).optional(),
  code: ErrorCodeSchema.optional(),
  latencyMs: z.number().int().nonnegative().max(120_000).optional(),
  times: z.number().int().positive().optional(),
  pick: z.record(z.string().max(1000)).optional(),
}).strict()
  .refine((r) => r.match === undefined || compiles(r.match), { message: 'match is not a valid regex', path: ['match'] })
  .refine((r) => Object.values(r.pick ?? {}).every(compiles), { message: 'a pick is not a valid regex', path: ['pick'] });

const ScriptJsonSchema = z.object({ available: z.boolean().optional(), rules: z.array(RuleJsonSchema) }).strict();

/** `{ "L1": { "available": true, "rules": [...] }, "L2": {...} }`; `match` is a regex source string. */
export const FakeScriptFileSchema = z.object({ L1: ScriptJsonSchema.optional(), L2: ScriptJsonSchema.optional() }).strict();
export type FakeScriptFile = z.infer<typeof FakeScriptFileSchema>;

function compiles(re: string): boolean {
  try { new RegExp(re); return true; } catch { return false; }
}

/** Builds the device and cloud fakes from a JSON script; a level missing from the file gets an empty script. */
export function fakeClientsFromJson(data: unknown): Result<{ device: FakeAIClient; cloud: FakeAIClient }> {
  const r = FakeScriptFileSchema.safeParse(data);
  if (!r.success) return err(onceError('INTERNAL', `bad fake AI script: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`));
  return ok({ device: new FakeAIClient('L1', r.data.L1 ?? []), cloud: new FakeAIClient('L2', r.data.L2 ?? []) });
}
