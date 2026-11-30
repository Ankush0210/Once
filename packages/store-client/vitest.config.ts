import { defineConfig } from 'vitest/config';

// Unit tests only. The emulator suites (test/emulator) need running emulators: `pnpm test:emu` starts them.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    exclude: ['test/emulator/**', 'node_modules/**'],
  },
});
