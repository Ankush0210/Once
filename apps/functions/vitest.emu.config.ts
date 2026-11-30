import { defineConfig } from 'vitest/config';

// Run through root `pnpm test:functions`: it builds dist/ and starts the auth, firestore, functions and
// storage emulators, then runs these tests against the deployed-to-emulator functions over HTTP.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/emu/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
