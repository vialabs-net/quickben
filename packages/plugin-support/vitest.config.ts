import { resolve } from "node:path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup-console.ts"],
    testTimeout: 30_000,
    execArgv: ["--import", resolve(import.meta.dirname, "test/thread-typescript.mjs")],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      // Paths relative to the repo root, as SonarCloud expects.
      reporter: ["text-summary", ["lcov", { projectRoot: resolve(import.meta.dirname, "../..") }]],
      thresholds: { lines: 85, functions: 85, branches: 80, statements: 85 },
    },
  },
});
