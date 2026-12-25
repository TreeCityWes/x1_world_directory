import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "output/playwright/**",
    ".playwright-cli/**",
    // Node CLI scripts (CommonJS by design):
    "scripts/**",
    "ninja_game/**",
    "tier_list_gen/**",
    // The on-chain game is its own project with its own tsconfig:
    "onchain/**",
    "public/one-more-block/**",
  ]),
]);

export default eslintConfig;
