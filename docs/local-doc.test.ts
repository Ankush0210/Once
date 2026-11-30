// Regression checks for docs/LOCAL.md. Run: pnpm exec vitest run --root docs
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const doc = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'LOCAL.md'), 'utf8');
const geminiLines = doc.split('\n').filter((l) => l.includes('GEMINI_API_KEY'));

describe('LOCAL.md GEMINI_API_KEY guidance', () => {
  it('never tells the reader to export the key for every emulator run', () => {
    // The functions emulator inherits the shell env, so an exported key breaks
    // pnpm test:functions ("local fallback" assertions) and spends free-tier quota.
    for (const line of geminiLines) {
      expect(line).not.toMatch(/\bexport\b[^.]*GEMINI_API_KEY[^.]*before starting/i);
    }
  });

  it('limits the key to manual hybrid sessions, scoped to one command', () => {
    expect(doc).toMatch(/GEMINI_API_KEY[^\n]*only for manual hybrid sessions|only for manual hybrid sessions[^\n]*GEMINI_API_KEY/);
    expect(doc).toContain('GEMINI_API_KEY=<your key> pnpm emulators');
    expect(doc).toMatch(/Don't export it/);
  });

  it('says why: tests expect the local fallback and publishes would spend quota', () => {
    expect(doc).toMatch(/pnpm test:functions[^\n]*fails/);
    expect(doc).toMatch(/free-tier daily limit/);
  });

  it('tells the reader how to run tests and seeding without the key', () => {
    expect(doc).toContain('env -u GEMINI_API_KEY pnpm test:functions');
    expect(doc).toContain('unset GEMINI_API_KEY');
    expect(doc).toMatch(/pnpm e2e[^\n]*reuses running emulators/);
    expect(doc).toMatch(/Checks \(in a shell without `GEMINI_API_KEY`\)/);
  });
});
