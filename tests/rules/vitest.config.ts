import { defineConfig } from 'vitest/config';

// Run through `pnpm test:rules`, which starts the Firestore and Storage emulators first.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
