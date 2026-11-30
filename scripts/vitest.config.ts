import { defineConfig } from 'vitest/config';

// Unit tests for the repo scripts: pnpm exec vitest run --root scripts (no emulators, no network).
export default defineConfig({ test: { environment: 'node', include: ['**/*.test.ts'] } });
