import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import prettier from "eslint-config-prettier";
import globals from "globals";

const noComments = {
  meta: { type: "problem", schema: [], messages: { comment: "Comments are not allowed. Write code only." } },
  create(context) {
    return {
      Program() {
        for (const node of context.sourceCode.getAllComments()) {
          if (node.type === "Shebang") {
            continue;
          }
          context.report({ loc: node.loc, messageId: "comment" });
        }
      },
    };
  },
};

const layer = (from, forbidden) => ({
  files: [`packages/${from}/src/**/*.{ts,tsx}`],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: forbidden.map((name) => ({
          group: [`@arise/${name}`, `@arise/${name}/*`],
          message: `${from} must not depend on ${name}`,
        })),
      },
    ],
  },
});

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "coverage/**", "packages/dashboard/vite.config.ts"] },
  { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "error" } },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
      globals: { ...globals.node },
    },
    plugins: { arise: { rules: { "no-comments": noComments } } },
    rules: {
      "arise/no-comments": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/require-await": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/consistent-type-definitions": ["error", "interface"],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/strict-boolean-expressions": [
        "error",
        { allowNullableBoolean: true, allowNullableString: true, allowNullableObject: true, allowNumber: true },
      ],
      "@typescript-eslint/no-unnecessary-condition": "error",
      "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
      "@typescript-eslint/prefer-readonly": "error",
      "@typescript-eslint/return-await": ["error", "in-try-catch"],
      "@typescript-eslint/no-import-type-side-effects": "error",
      "@typescript-eslint/no-restricted-types": "off",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "no-console": "error",
      "no-debugger": "error",
      "no-alert": "error",
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-var": "error",
      "prefer-const": "error",
      eqeqeq: ["error", "always"],
      curly: ["error", "all"],
      "no-nested-ternary": "error",
      "no-param-reassign": "error",
      "no-throw-literal": "error",
      "no-return-assign": "error",
      "no-else-return": "error",
      "no-lonely-if": "error",
      "no-implicit-coercion": "error",
      "no-shadow": "off",
      "@typescript-eslint/no-shadow": "error",
      "no-useless-return": "error",
      "no-unneeded-ternary": "error",
      "object-shorthand": "error",
      "prefer-template": "error",
      "prefer-arrow-callback": "error",
      "dot-notation": "off",
      "no-duplicate-imports": "error",
      "no-self-compare": "error",
      "no-template-curly-in-string": "error",
      "no-unmodified-loop-condition": "error",
      "no-constant-binary-expression": "error",
      "require-atomic-updates": "off",
      complexity: ["error", 20],
      "max-depth": ["error", 4],
      "max-params": ["error", 5],
      "max-lines": ["error", { max: 400, skipBlankLines: true }],
      "max-lines-per-function": ["error", { max: 120, skipBlankLines: true }],
      "no-restricted-syntax": [
        "error",
        { selector: "Literal[value=/fbin-playground/i]", message: "Never reference a consumer project." },
        { selector: "TemplateElement[value.raw=/fbin-playground/i]", message: "Never reference a consumer project." },
        { selector: "TSEnumDeclaration", message: "Use union types instead of enums." },
        { selector: "ExportDefaultDeclaration", message: "Use named exports." },
      ],
    },
  },
  layer("core", ["adapters", "server", "cli", "dashboard", "plugin-telegram", "mcp"]),
  layer("adapters", ["server", "cli", "dashboard", "plugin-telegram", "mcp"]),
  layer("plugin-telegram", ["adapters", "server", "cli", "dashboard", "mcp"]),
  layer("server", ["cli", "dashboard", "mcp"]),
  { files: ["packages/cli/src/**/*.ts"], rules: { "no-console": "off" } },
  layer("cli", ["server", "adapters", "dashboard", "plugin-telegram", "mcp"]),
  layer("mcp", ["core", "server", "adapters", "dashboard", "plugin-telegram"]),
  {
    files: ["packages/dashboard/src/**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { "react-hooks": reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  {
    files: ["**/*.test.{ts,tsx}", "packages/core/src/fakes.ts"],
    rules: { "@typescript-eslint/require-await": "off", "@typescript-eslint/no-empty-function": "off" },
  },
  {
    files: ["**/*.test.{ts,tsx}"],
    rules: {
      "max-lines-per-function": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/no-unnecessary-condition": "off",
    },
  },
  {
    files: ["eslint.config.js"],
    ...tseslint.configs.disableTypeChecked,
    rules: {
      ...tseslint.configs.disableTypeChecked.rules,
      "max-lines-per-function": "off",
      "no-restricted-syntax": "off",
      "arise/no-comments": "error",
    },
  },
  prettier,
);
