import js from "@eslint/js";
import tseslint from "typescript-eslint";

function isUndefinedExpr(expr) {
  if (!expr) return false;
  if (expr.type === "Identifier" && expr.name === "undefined") return true;
  if (expr.type === "UnaryExpression" && expr.operator === "void") return true;
  return false;
}

function isSilentReturn(stmt) {
  if (stmt.type !== "ReturnStatement") return false;
  return stmt.argument === null || isUndefinedExpr(stmt.argument);
}

const noSilentCatch = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow empty catch blocks, bare-return catch blocks, and no-op .catch() handlers that swallow errors silently.",
    },
    messages: {
      silentCatch:
        "Do not swallow errors silently in catch. Handle the error explicitly or return a typed fallback.",
    },
  },
  create(context) {
    return {
      CatchClause(node) {
        const body = node.body.body;
        if (
          body.length === 0 ||
          (body.length === 1 &&
            body[0].type === "ReturnStatement" &&
            body[0].argument === null)
        ) {
          context.report({ node, messageId: "silentCatch" });
        }
      },
      CallExpression(node) {
        if (
          node.callee.type !== "MemberExpression" ||
          node.callee.computed ||
          node.callee.property.type !== "Identifier" ||
          node.callee.property.name !== "catch" ||
          node.arguments.length === 0
        ) {
          return;
        }
        const handler = node.arguments[0];
        if (
          handler.type !== "ArrowFunctionExpression" &&
          handler.type !== "FunctionExpression"
        ) {
          return;
        }
        if (handler.body.type === "BlockStatement") {
          const body = handler.body.body;
          if (
            body.length === 0 ||
            (body.length === 1 && isSilentReturn(body[0]))
          ) {
            context.report({ node, messageId: "silentCatch" });
          }
        } else if (isUndefinedExpr(handler.body)) {
          context.report({ node, messageId: "silentCatch" });
        }
      },
    };
  },
};

const noEslintDisable = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow eslint-disable directive comments.",
    },
    messages: {
      forbidden:
        "Do not use eslint-disable comments. Fix the underlying lint issue instead.",
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (/^\s*eslint-disable(?:-next-line|-line)?(?:\s|$)/.test(comment.value)) {
            context.report({ loc: comment.loc, messageId: "forbidden" });
          }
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
    ignores: ["dist/**", "node_modules/**", "fixtures/**", ".sandcastle/**", ".wrangler/**", ".logs/**"],
  },
  {
    linterOptions: {
      noInlineConfig: true,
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
          "no-eslint-disable": noEslintDisable,
          "no-test-env-in-src": noTestEnvInSrc,
        },
      },
    },
    rules: {
      "complexity": ["error", { max: 15, variant: "modified" }],
      "local/no-silent-catch": "error",
      "local/no-eslint-disable": "error",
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
    files: ["src/viewer/**/*.ts", "src/api/**/*.ts", "src/audio/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message:
            "Inject a fetch seam from src/contracts.ts instead of calling global fetch.",
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message:
            "Inject an Rng seam from src/contracts.ts instead of calling Math.random.",
        },
        {
          object: "globalThis",
          property: "fetch",
          message:
            "Inject a fetch seam from src/contracts.ts instead of calling globalThis.fetch.",
        },
        {
          object: "window",
          property: "fetch",
          message:
            "Inject a fetch seam from src/contracts.ts instead of calling window.fetch.",
        },
      ],
    },
  },
  {
    files: ["eslint.config.js", "vitest.config.ts"],
    ...tseslint.configs.disableTypeChecked,
  },
);
