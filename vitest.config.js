import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Node 24 + the default forks/threads pool currently loads test modules in
    // a separate realm, so the collector's module state is undefined and every
    // `describe()` throws "Cannot read properties of undefined (reading
    // 'config')". The VM pool keeps the collector state in one realm.
    pool: "vmThreads",
    environment: "happy-dom",
    globals: true,
    include: ["tests/**/*.test.{js,ts}"],
    setupFiles: ["tests/setup.js"],
    testTimeout: 10_000,
    typecheck: {
      enabled: false,
      checker: "tsc",
      include: ["tests/types/**/*.test-d.ts"],
      tsconfig: "./tsconfig.json",
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov", "json-summary"],
      include: ["src/**/*.js"],
      exclude: [
        "src/index.js",
        "src/core/index.js",
        "src/umd.js",
        "src/all.js",
        "src/all.umd.js",
      ],
      thresholds: {
        lines: 76,
        functions: 78,
        branches: 63,
        statements: 73,
      },
    },
  },
});
