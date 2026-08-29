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
    setupFiles: ["./src/test/vitest-database-guard.ts"],
    exclude: [
      "tests/e2e/**",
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
