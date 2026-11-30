import { defineConfig } from 'vitest/config';

// Unit tests with mocks (no emulators). Emulator tests live in test/emu and use vitest.emu.config.ts.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    exclude: ['test/emu/**', '**/node_modules/**'],
    setupFiles: ['test/setup.ts'],
  },
});
