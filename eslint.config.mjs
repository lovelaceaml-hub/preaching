import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: [
      "src/app/admin/page.tsx",
      "src/app/board/page.tsx",
      "src/app/dispatch/page.tsx",
      "src/app/me/page.tsx",
      "src/app/prime-time/page.tsx",
      "src/app/signup/page.tsx",
      "src/lib/i18n.tsx",
    ],
    rules: {
      // These legacy screens intentionally hydrate browser-only stored state after mount.
      "react-hooks/set-state-in-effect": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
