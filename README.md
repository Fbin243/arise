# arise

Generic, project-agnostic pipeline platform over the OpenCode coding agent. A quest runs through a pipeline: a DAG of steps defined in YAML, where each step binds its own bot, skills, tools, MCP servers and watchers. The shipped `code-quest` pipeline plans, implements, verifies, reviews, opens a PR, waits for CI and merges; any other pipeline is plain data.

The repo ships generic defaults only (`defaults/`). Your own bots, skills, tools, MCPs, watchers, pipelines and secrets live in `~/.arise/` or a project's `.arise/` and never enter this repo.

- `packages/core` domain, config schema, registries, pipeline engine, store (ports only)
- `packages/adapters` OpenCode runtime, git worktrees, shell verify, GitHub, IO step kinds
- `packages/server` daemon: REST, SSE, webhooks, tunnel, scheduler, registry loading
- `packages/dashboard` management console with a Kanban quests tab
- `packages/cli` the `arise` command, a thin HTTP client plus local skill import
- `packages/mcp` stdio MCP server so other agents can drive arise
- `packages/plugin-telegram` Telegram plugin (attach/detach at runtime)
- `defaults/` generic bots, pipelines, tools and watchers (data only)

See `docs/plan.md` for design and `docs/setup.md` to run it.
