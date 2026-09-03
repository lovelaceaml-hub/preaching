import { defineConfig } from "vitest/config";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` is not a real installed package — Next resolves it to its
      // own bundled copy, which throws if a client component ever imports it.
      // Vitest has no such resolution, so a server module that declares the
      // guard could not be unit-tested at all. Point it at Next's own copy
      // rather than deleting the declaration from the source: the guard still
      // does its job in every real build.
      "server-only": fileURLToPath(
        new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url),
      ),
    },
  },
  test: {
    // Several PGlite integration suites initialize full schemas. Capping the
    // worker pool prevents CPU contention from turning their safety timeouts
    // into false failures on high-core development machines.
    maxWorkers: 4,
    // Those same suites rebuild the whole ordered partner migration set inside
    // the test body rather than in a hook, and that build alone measures 2.6 to
    // 4.0 seconds on this machine. Vitest's 5000 ms default therefore left the
    // account-transfer freeze sweep passing with only a few hundred
    // milliseconds of headroom, and migration 048 was enough to turn that into
    // an intermittent timeout in a suite whose assertions all still hold. The
    // timeout is a safety net against a hang, not a performance budget, so it
    // is raised to a value a schema rebuild cannot reach by accident. Hook
    // timeouts stay per file, where the slow suites already declare their own.
    testTimeout: 30_000,
    setupFiles: ["./src/test/vitest-database-guard.ts"],
    exclude: [
      "tests/e2e/**",
      "tests/*.spec.ts",
      "tests/private-pilot-e2e/**",
      "docs/design/lv-zion-app/prototype/prototype.spec.ts",
      "**/node_modules/**",
      ".next/**",
      // Agent worktrees are whole checkouts of this repo living inside it.
      // Without this, `vitest run` collects every test twice — once from src
      // and once from each worktree — and reports failures from code that is
      // not the code under test.
      ".claude/worktrees/**",
    ],
  },
});
