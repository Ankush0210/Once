import { defineConfig } from 'vitest/config';

// Unit tests for the eval scripts: pnpm exec vitest run --root eval/scripts (no browser, no models).
export default defineConfig({ test: { environment: 'node', include: ['**/*.test.ts'] } });
