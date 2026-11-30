// Fake AI scripts for the test build (TESTING §4): chrome.storage.local.__fakeAiScript, read by FakeAIClient on
// every run (packages/ai/src/fake-client.ts fakeClientsFromJson). `match` is a regex source tested on the prompt.
// `pick` answers configure/heal/re-locate prompts by naming elements: key → regex on the candidate line
// (`cid|role|name|region|near:…`).

export interface FakeRuleJson {
  match?: string;
  json?: unknown;
  raw?: string;
  fail?: 'timeout' | 'error';
  code?: string;
  latencyMs?: number;
  times?: number;
  pick?: Record<string, string>;
}
export interface FakeLevel { available?: boolean; rules: FakeRuleJson[] }
export interface FakeScriptFile { L1?: FakeLevel; L2?: FakeLevel }

/** The first line of every pick prompt (packages/ai/src/pick-prompt.ts). */
export const PICK = '^You choose page elements';

/** A candidate line whose role and name match (names are compared case-insensitively). */
export const cand = (role: string, name: string): string => `\\|${role}\\s*\\|${name}`;

/** A candidate line whose name column matches `re` exactly (fields outlines: price, stock text…). */
export const named = (re: string): string => `^[^|]*\\|[^|]*\\|\\s*(${re})\\s*\\|`;

export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const deviceOnly = (rules: FakeRuleJson[]): FakeScriptFile => ({ L1: { rules }, L2: { available: false, rules: [] } });
export const noDevice = (cloud: FakeRuleJson[]): FakeScriptFile => ({ L1: { available: false, rules: [] }, L2: { rules: cloud } });
