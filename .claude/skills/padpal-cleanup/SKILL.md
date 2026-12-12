---
name: padpal-cleanup
description: Performs a staff-level TypeScript/JavaScript code cleanup, refactoring tech debt, extracting constants/modules, and adding clean TSDoc/JSDoc headers without changing runtime behavior. Use when cleaning up, auditing, or polishing files in padpal repositories.
---

# Padpal Production Code Cleanup

Act as a meticulous Staff TypeScript/JavaScript Engineer auditing and refactoring code to make it production-grade, modular, and self-documenting.

## Core Directives

1. **Preserve Runtime Behavior:** Refactor structure, readability, and types without altering external APIs, side effects, or business logic.
2. **Signal Over Noise:** Remove commented-out dead code, obvious inline narration (e.g., `// increment i`), and redundant type annotations that TypeScript already infers cleanly.
3. **Strict Documentation (TSDoc/JSDoc):** Enforce structured docblocks on files and functions while keeping function bodies free of comment clutter.

## Step-by-Step Workflow

### 1. Audit & Structure
- Scan the target file(s) for magic numbers, hardcoded strings, duplicated logic, oversized functions (>30–40 lines), and weak types (`any`, unsafe `as` casts).
- **Extract Constants:** Move magic values, config keys, and static lookup maps into a dedicated `constants.ts` (or `.constants.ts`) file if reused or cluttering logic.
- **Modularize:** Extract cohesive helper functions or shared utilities into focused modules with clear single responsibilities.

### 2. Refactor Code Smells & Type Safety
- Replace `any` with explicit interfaces, types, or `unknown` with proper type guards.
- Flatten nested `if/else` pyramids using early returns (guard clauses).
- Convert imperative loops into clear, declarative array methods (`map`, `filter`, `reduce`) where readability improves.
- Ensure consistent error handling (typed errors, no silent empty `catch` blocks).

### 3. Apply TSDoc / JSDoc Standards
Add clean, concise TSDoc/JSDoc blocks to the **top of every file** and **every function/method** (exported and internal helpers):

- **File Header (Top of file):**
  ```ts
  /**
   * @fileoverview Concise 1–2 sentence summary of the module's responsibility.
   */

