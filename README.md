# arise

Generic, project-agnostic pipeline platform over the OpenCode coding agent. A quest runs through a pipeline: a DAG of steps defined in YAML, where each step binds its own bot, skills, tools and MCP servers. The core knows only generic steps (`agent`, `shell`, `approval`, `wait`, `notify`), an event bus, cron jobs and webhooks. Everything domain specific lives in validated extensions behind the `@arise/sdk` interface. The bundled `code` and `github` extensions provide the `code-quest` pipeline: plan, implement, verify, review, open a PR, wait for CI and merge.

Your own bots, skills, tools, MCPs, pipelines, cron jobs, webhooks, extensions and secrets live in `~/.arise/` or a project's `.arise/` and never enter this repo.

- `packages/sdk` `@arise/sdk`: the extension interface (`defineExtension`), ports, host types
- `packages/core` DAG engine, quests, store, event bus, registries, cron scheduler, webhook contracts, extension validation
- `packages/adapters` OpenCode runtime, git worktrees, shell runner
- `packages/server` daemon: REST, SSE, webhook receiver, tunnel, cron wiring, extension host
- `packages/dashboard` management console with a Kanban quests tab
- `packages/cli` the `arise` command, a thin HTTP client plus local skill import
- `packages/mcp` stdio MCP server so other agents can drive arise
- `extensions/github` pull requests, CI and review events, merge policy, GitHub webhook provider
- `extensions/code` plan and verify steps, the five default bots, the `code-quest` pipeline
- `extensions/telegram` Telegram notifier and quest control
- `defaults/` generic tools, skills and MCP definitions (data only)

See `docs/plan.md` for design, `docs/extensions.md` to write an extension and `docs/setup.md` to run it.
