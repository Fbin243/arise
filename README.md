# arise

Reusable autonomous coding-agent orchestrator over OpenCode: plan → research → implement → verify → review → MR → CI → merge → post-merge check.

- `packages/core` state, lifecycle, pipeline, merge policy, budgets (ports only)
- `packages/adapters` OpenCode runtime, git worktrees, shell verify, GitHub
- `packages/plugin-telegram` Telegram plugin (attach/detach at runtime)
- `packages/mcp` stdio MCP server so other agents can drive arise
- `packages/server` daemon: REST, SSE, webhooks, tunnel, reconcile
- `packages/cli` the `arise` command
- `packages/dashboard` Kanban dashboard

See `docs/plan.md` for design and `docs/setup.md` to run it.
