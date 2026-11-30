import { defineConfig } from 'vitest/config';

// Run through `pnpm --filter @once/store-client test:emu`, which builds the functions and wraps this run in
// `firebase emulators:exec` (auth, firestore, functions, storage). The suites fail, not skip, without emulators.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/emulator/**/*.emu.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
