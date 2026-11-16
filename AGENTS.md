# arise

## Hard rules

- Write code only: no comments in source files.
- Never reference any consumer project in this repo.
- Migrations in `packages/core/src/store.ts` are append-only.
- Display status is derived at read time and never stored.
- Layering: core imports nothing from adapters/server/cli/dashboard; adapters import only core; server imports core and adapters; cli talks to the daemon over HTTP only.
- No `any`, no non-null assertions (`!`), no enums, no default exports, no `console` outside the cli, no nested ternaries.
- No `eslint-disable` or inline config of any kind; inline directives are errors. Fix the code instead.
- Handle every promise, handle every switch case, narrow `unknown` before use.
- Never commit with failing checks: `pnpm check` (lint, format, build, typecheck, test) must pass.

## Commands

- `pnpm lint`, `pnpm format`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm check`.
- Pre-commit hook runs lint, format check and typecheck.

## Reference

- Plan: docs/plan.md.
