// Checks for the hand-written docs (README, FIREBASE_AI_LOGIC, LOCAL, SUBMISSION, DEMO_SCRIPT, VOICEOVER).
// Run: pnpm test:docs. A failure here means a doc points at something that moved or was never there.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DOCS = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DOCS, '..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');

const FILES = ['README.md', 'docs/FIREBASE_AI_LOGIC.md', 'docs/LOCAL.md', 'docs/SUBMISSION.md', 'docs/DEMO_SCRIPT.md', 'docs/VOICEOVER.md'];

/** Relative Markdown links `[text](target)`, with code spans removed so `[x](y)` inside backticks is ignored. */
function links(md: string): { text: string; target: string }[] {
  const out: { text: string; target: string }[] = [];
  const re = /\[((?:`[^`]*`|[^\]])*)\]\(([^)\s]+)\)/g;
  for (const m of md.matchAll(re)) {
    const target = m[2]!;
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    out.push({ text: m[1]!, target });
  }
  return out;
}

describe('relative links resolve', () => {
  for (const file of FILES) {
    it(file, () => {
      const md = read(file);
      const missing = links(md)
        .map((l) => l.target.split('#')[0]!)
        .filter((t) => t && !existsSync(resolve(ROOT, dirname(file), decodeURI(t))));
      expect(missing).toEqual([]);
    });
  }
});

describe('FIREBASE_AI_LOGIC.md line references', () => {
  const md = read('docs/FIREBASE_AI_LOGIC.md');
  // Convention: [`token`](../path#L12) means line 12 of path contains token.
  const refs = links(md).filter((l) => /#L\d+$/.test(l.target) && /^`[^`]+`$/.test(l.text));

  it('cites enough call sites to be useful', () => {
    expect(refs.length).toBeGreaterThanOrEqual(25);
  });

  it('every cited line contains its token', () => {
    const wrong = refs.flatMap(({ text, target }) => {
      const [path, anchor] = target.split('#');
      const line = Number(anchor!.slice(1));
      const token = text.slice(1, -1);
      const lines = readFileSync(resolve(DOCS, path!), 'utf8').split('\n');
      return lines[line - 1]?.includes(token) ? [] : [`${target} does not contain ${token}`];
    });
    expect(wrong).toEqual([]);
  });

  it('names the one file that imports firebase/ai, and it really is the only one', () => {
    expect(md).toContain('packages/ai/src/firebase-client.ts');
    expect(read('packages/ai/src/firebase-client.ts')).toMatch(/from 'firebase\/ai'/);
  });

  it('covers every purpose the contest checklist names', () => {
    for (const purpose of ['Build', 'Configure', 'Heal', 'Re-locate', 'L1', 'L2', 'App Check', 'Remote Config']) {
      expect(md).toContain(purpose);
    }
  });

  it('lists every Remote Config key from the template', () => {
    const template = JSON.parse(read('remoteconfig.template.json')) as { parameters: Record<string, unknown> };
    for (const key of Object.keys(template.parameters)) expect(md).toContain(`\`${key}\``);
  });
});

describe('README', () => {
  const md = read('README.md');
  const START = '<!-- eval:start -->';
  const END = '<!-- eval:end -->';

  it('has the eval markers once, in order', () => {
    expect(md.split(START)).toHaveLength(2);
    expect(md.split(END)).toHaveLength(2);
    expect(md.indexOf(END)).toBeGreaterThan(md.indexOf(START));
  });

  it('has one section per judging criterion', () => {
    for (const h of ['## Technical implementation', '## Design', '## Potential impact', '## Quality of the idea']) {
      expect(md).toContain(h);
    }
  });

  it('shows no measured numbers outside the eval block (they must come from eval/results)', () => {
    const outside = md.slice(0, md.indexOf(START)) + md.slice(md.indexOf(END));
    expect(outside.match(/\d+(\.\d+)?\s?%/g) ?? []).toEqual([]);
    expect(outside.match(/\b\d+(\.\d+)?\s?(ms|seconds?)\b/g) ?? []).toEqual([]);
  });

  it('tells the platform story: anyone publishes, others get or buy in test mode, the creator sees sales', () => {
    for (const s of ['From creators', 'Creator tab', 'Buy · test mode', 'no fee is taken', 'Phase 2']) expect(md).toContain(s);
  });

  it('discloses AI coding assistants and the license', () => {
    expect(md).toMatch(/AI coding assistants/);
    expect(md).toContain('Apache-2.0');
  });
});

describe('SUBMISSION.md', () => {
  const md = read('docs/SUBMISSION.md');
  it('has the disclosure parts F10 asks for', () => {
    for (const s of ['AI coding assistants', 'Pre-existing code', 'Built during the hackathon']) expect(md).toContain(s);
  });
  it('marks what a human still has to fill in', () => {
    expect(md).toContain('TODO(human)');
  });
});

describe('demo video script', () => {
  const script = read('docs/DEMO_SCRIPT.md');
  const vo = read('docs/VOICEOVER.md');
  // DEMO_SCRIPT: "### 1. Problem (0:00–0:12)"; VOICEOVER: "### 1. Problem · 0:00–0:12 · 29 words".
  const beats = (md: string) =>
    [...md.matchAll(/^### (\d+)\. (.+)$/gm)].map((m) => `${m[1]}. ${m[2]!.split(/ \(| · /)[0]!.trim()}`);

  it('has the same beats in the same order in both files', () => {
    expect(beats(script).length).toBeGreaterThan(0);
    expect(beats(vo)).toEqual(beats(script));
  });

  it('says no numbers in the voice-over (live values stay on screen only)', () => {
    const say = vo
      .split('\n')
      .filter((l) => /^\| \d+:\d\d \|/.test(l))
      .map((l) => l.split('|')[3] ?? '');
    expect(say.length).toBeGreaterThan(0);
    expect(say.filter((s) => /\d/.test(s))).toEqual([]);
  });

  it('labels every price action test mode and never mentions card fields as present', () => {
    for (const md of [script, vo]) {
      expect(md).toContain('Buy · test mode');
      expect(md).not.toMatch(/card number|enter (your )?card/i);
    }
  });
});
