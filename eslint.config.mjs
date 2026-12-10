import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // React Compiler rule, new in eslint-plugin-react-hooks: flags setting
      // state (usually loading=true or clearing old data) at the top of a
      // data-fetching effect. That pattern works and is used across ~25
      // screens; kept visible as a warning for gradual cleanup instead of
      // failing lint (decided 2026-12-10).
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Store worker bundle (npm run worker:build).
    "worker/dist/**",
  ]),
]);

export default eslintConfig;
