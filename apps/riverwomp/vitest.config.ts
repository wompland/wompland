import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Many times the slowest test, which takes about a second alone. A test that
    // hangs still fails.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
