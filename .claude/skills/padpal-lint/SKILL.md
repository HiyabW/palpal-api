---
name: padpal-lint
description: Configures, runs, and fixes strict TypeScript and JSDoc/TSDoc linting rules (enforcing @fileoverview, function descriptions, @param, and @returns). Use when setting up linting, checking docstring coverage, or fixing lint errors in a TypeScript/JS repo.
---

# Padpal Strict TS & JSDoc Linter

Enforce deterministic code quality and documentation coverage using TypeScript and ESLint (`eslint-plugin-jsdoc`).

## Workflow

### 1. Inspect Existing Tooling
- Check `package.json` for `eslint`, `typescript`, `typescript-eslint`, and `eslint-plugin-jsdoc`, plus the active package manager (`pnpm-lock.yaml`, `yarn.lock`, `bun.lockb`, or `package-lock.json`).
- Identify whether the repo uses ESLint Flat Config (`eslint.config.js` / `.mjs` / `.ts`) or legacy `.eslintrc.*`.

### 2. Bootstrap Linter (If Missing)
If `eslint-plugin-jsdoc` or the required rules are not configured:
1. Install `eslint-plugin-jsdoc` as a dev dependency using the repo's package manager.
2. Add the TypeScript JSDoc preset (`jsdoc.configs['flat/recommended-typescript']` for flat config) and enable:
   - `jsdoc/require-file-overview`: `'error'` (enforces top-of-file summary)
   - `jsdoc/require-jsdoc`: `'error'` on `FunctionDeclaration`, `MethodDefinition`, `ClassDeclaration`, `ArrowFunctionExpression`, and `FunctionExpression`
   - `jsdoc/require-description`: `'error'`
   - `jsdoc/require-param`: `'error'` and `jsdoc/require-param-description`: `'error'`
   - `jsdoc/require-returns`: `'error'` and `jsdoc/require-returns-description`: `'error'`
   - `jsdoc/no-types`: `'error'` (prevents redundant `{type}` tags in `.ts` files)
3. Preserve all existing repo lint rules without overwriting custom project overrides.

### 3. Run Checks & Fix Violations
- Run type-checking (`npx tsc --noEmit`) and linting (`npx eslint . --fix`).
- For any remaining unfixable errors (such as missing `@fileoverview` headers or missing `@param`/`@returns` descriptions), inspect the flagged files and write accurate, concise TSDoc blocks.
- Re-run `npx eslint .` and `npx tsc --noEmit` until both exit with `0`.

## Output Format
- Summarize any config changes made (if bootstrapped).
- Report the final pass/fail status for `tsc` and `eslint`, listing any files updated to satisfy docstring rules.

