import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";

export default defineConfig({
  env: core.env,
  extends: [core],
  // The checked-in .js files are still what the browser loads; the TypeScript
  // sources are the ones under review until the migration cleanup.
  ignorePatterns: [...core.ignorePatterns, "**/*.js"],
  overrides: [
    ...(core.overrides ?? []),
    {
      // Scripts are Node CLI tooling: they pack binary formats, poll the
      // browser, and wrap event-based APIs, so these rules don't apply.
      files: ["scripts/**/*.ts"],
      rules: {
        "no-await-in-loop": "off",
        "no-bitwise": "off",
        "no-nested-ternary": "off",
        "no-promise-executor-return": "off",
        "prefer-named-capture-group": "off",
        "promise/avoid-new": "off",
        "promise/param-names": "off",
        "typescript/no-non-null-assertion": "off",
        "unicorn/import-style": "off",
        "unicorn/no-array-sort": "off",
        "unicorn/no-await-expression-member": "off",
        "unicorn/prefer-code-point": "off",
      },
    },
    {
      // Tests stay lenient, like tests/tsconfig.json: mocks are async on
      // purpose to satisfy the interfaces they stand in for.
      files: ["tests/**/*.ts"],
      rules: {
        "require-await": "off",
        "no-await-in-loop": "off",
        "no-invalid-void-type": "off",
        "no-loop-func": "off",
        "no-plusplus": "off",
        "func-names": "off",
        "promise/avoid-new": "off",
        "promise/prefer-await-to-callbacks": "off",
        "require-unicode-regexp": "off",
        "unicorn/consistent-function-scoping": "off",
        "unicorn/import-style": "off",
        "unicorn/no-await-expression-member": "off",
        "unicorn/no-new-array": "off",
      },
    },
  ],
});
