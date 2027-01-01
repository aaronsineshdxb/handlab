import { FlatCompat } from "@eslint/eslintrc";
import eslintConfigPrettier from "eslint-config-prettier/flat";

// eslint-config-next still ships eslintrc-style configs, so they are
// translated with FlatCompat. `next/typescript` adds @typescript-eslint rules
// (incl. no-unused-vars) on top of core-web-vitals' react-hooks + a11y check.
const compat = new FlatCompat({
  baseConfig: {},
  rootDirectory: import.meta.dirname,
});

// `^_` naming is the codebase convention for intentionally-unused args,
// vars and catch bounds (e.g. the disabled wheel handlers' `_e`).
const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    files: ["**/*.{ts,tsx,mts,mjs}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          args: "after-used",
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  // TypeScript checks undefined identifiers in .ts/.tsx/.mts/.cts files, but
  // JS/MJS scripts are outside tsconfig.json so ESLint must enforce no-undef.
  {
    files: ["**/*.{js,jsx,mjs,cjs}"],
    rules: {
      "no-undef": "error",
    },
  },
  eslintConfigPrettier,
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "public/**",
      "next-env.d.ts",
      "tsconfig.tsbuildinfo",
      // gitignored trees: lint output (dogfood probes) and the Rust build
      // directory are not project source, but ESLint does not read .gitignore.
      "dogfood-output/**",
      ".handlab-classroom/**",
      "rust/sw3d/target/**",
    ],
  },
];

export default eslintConfig;
