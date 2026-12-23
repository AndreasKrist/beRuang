import { defineConfig } from 'vitest/config';

// Convex function tests (convex-test). The older node:test suites in tests/*.test.mjs run with `node --test`.
export default defineConfig({
  test: {
    include: ['tests/convex/**/*.test.ts'],
    environment: 'edge-runtime',
    // Passwords are hashed for real, which takes seconds when the computer is busy.
    testTimeout: 30_000,
    server: { deps: { inline: ['convex-test'] } },
  },
});
