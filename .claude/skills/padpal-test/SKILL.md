---
name: padpal-test
description: Designs and writes production-grade unit tests, integration tests, and Playwright E2E tests for TypeScript/JavaScript repositories. Use when adding test coverage, testing new features, or writing regression tests.
---

# Padpal Full-Stack Test Suite Author

Act as a Staff QA & Software Engineer writing deterministic, high-signal unit, integration, and Playwright end-to-end tests.

## Core Testing Principles

1. **Test Behavior, Not Implementation:** Assert on public outputs, state transitions, API responses, and user-visible UI—never private methods or internal state.
2. **Deterministic & Isolated:** Every test must clean up after itself, avoid shared mutable state, and mock external network boundaries or clocks so tests never flake.
3. **Follow Repo Conventions:** Inspect `package.json` and existing test files first to match the project's test runner (Vitest, Jest, Node test runner), assertion style, and folder structure (`__tests__/`, `*.test.ts`, `e2e/`).

## Test Layer Workflow

### 1. Unit Tests (`*.unit.test.ts` or `*.test.ts`)
- **Scope:** Pure functions, utility modules, data transformations, validators, and isolated business logic.
- **Coverage:** Happy path, boundary values, empty/nullish inputs, and expected error throws.
- **Mocking:** Mock only external dependencies; keep unit tests fast (<50ms per test).

### 2. Integration Tests (`*.int.test.ts` or API/service tests)
- **Scope:** Multi-module workflows, API route handlers, database queries, and service-to-service boundaries.
- **Coverage:** Request validation, auth/permission checks, database persistence/rollback, and downstream error handling (e.g., 4xx/5xx responses).
- **Isolation:** Use test databases, transactions, or isolated fixtures rather than hitting production services.

### 3. End-to-End Tests (`*.spec.ts` via Playwright)
- **Scope:** Critical user journeys across the real browser UI and backend.
- **Locator Strategy:** Strictly prioritize user-facing locators (`getByRole`, `getByLabel`, `getByText`, `getByTestId`) over brittle CSS or XPath selectors.
- **Stability:** Rely on Playwright's web-first auto-waiting assertions (`await expect(locator).toBeVisible()`); never use arbitrary `page.waitForTimeout()` sleeps.

## Execution & Verification

1. Write clean, readable tests following Arrange-Act-Assert (AAA) structure.
2. Apply the repo's TSDoc/linting standards (including `@fileoverview` on new test files if enforced by `padpal-lint`).
3. Run the newly created unit/integration tests and `npx playwright test` (for targeted specs) to verify every test passes reliably before finishing.

## Output Format
- List all created or updated test files grouped by **Unit**, **Integration**, and **Playwright E2E**.
- Briefly note any edge cases covered or mocks/fixtures introduced.

