import js from "@eslint/js";
import tseslint from "typescript-eslint";

const noSilentCatch = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow empty catch blocks that swallow errors silently.",
    },
    messages: {
      silentCatch:
        "Do not swallow errors in an empty catch block. Handle the error explicitly or return a typed fallback.",
    },
  },
  create(context) {
    return {
      CatchClause(node) {
        if (node.body.body.length === 0) {
          context.report({ node, messageId: "silentCatch" });
        }
      },
    };
  },
};

const noTestEnvInSrc = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow branching on process.env.VITEST inside src/.",
    },
    messages: {
      forbidden:
        "Do not branch on process.env.VITEST inside src/. Inject a Clock, Rng, or FetchLike seam from src/contracts.ts instead.",
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (
          node.object.type === "MemberExpression" &&
          node.object.object.type === "Identifier" &&
          node.object.object.name === "process" &&
          node.object.property.type === "Identifier" &&
          node.object.property.name === "env" &&
          node.property.type === "Identifier" &&
          node.property.name === "VITEST"
        ) {
          context.report({ node, messageId: "forbidden" });
        }
      },
    };
  },
};

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "fixtures/**", ".sandcastle/**"],
  },
  {
    linterOptions: {
      reportUnusedDisableDirectives: "error",
    },
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      local: {
        rules: {
          "no-silent-catch": noSilentCatch,
          "no-test-env-in-src": noTestEnvInSrc,
        },
      },
    },
    rules: {
      "complexity": ["error", { max: 15, variant: "modified" }],
      "local/no-silent-catch": "error",
      "@typescript-eslint/ban-ts-comment": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["src/**/*.ts"],
    rules: {
      "local/no-test-env-in-src": "error",
    },
  },
  {
    files: ["eslint.config.js", "vitest.config.ts"],
    ...tseslint.configs.disableTypeChecked,
  },
);
