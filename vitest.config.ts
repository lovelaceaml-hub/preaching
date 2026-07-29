import { defineConfig } from "vitest/config";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    exclude: [
      "tests/e2e/**",
      "tests/private-pilot-e2e/**",
      "**/node_modules/**",
      ".next/**",
    ],
  },
});
