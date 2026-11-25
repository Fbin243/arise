# arise

Generic, project-agnostic pipeline platform over the OpenCode coding agent. A quest runs through a pipeline: a DAG of steps defined in YAML, where each step binds its own agent, skills, tools and MCP servers. The core knows only generic steps (`agent`, `shell`, `script`, `approval`, `wait`, `notify`), an event bus, cron jobs, webhooks, watchers and channels. GitHub, code planning (the `code-quest` pipeline: plan, implement, verify, review, open a PR, wait for CI and merge) and Telegram are built in. You hand work over with a prompt only: the built-in orchestrator (`intake`, the default pipeline) clarifies the request, then starts the quest on the pipeline and repository that fit, or on the `general` pipeline when nothing specific does.

You extend arise with YAML and scripts, never with code: any executable (bash, python, a Go binary) that reads one JSON object on stdin and prints a result works as a pipeline step, a cron job, a webhook transform, a watcher or a channel. See `docs/scripts.md`.

Your own agents, skills, tools, MCPs, pipelines, cron jobs (including watch templates), webhooks, channels, scripts and secrets live in `~/.arise/` or a project's `.arise/` and never enter this repo. Agent definitions use `agents/`; notification scripts use `channels/`, matching the dashboard and HTTP registry names.

- `packages/sdk` `@arise/sdk`: internal contract between core and the built-ins (ports, host types, the script protocol constants)
- `packages/core` DAG engine, quests, store, event bus, registries, cron scheduler, script protocol, webhook helpers
- `packages/adapters` OpenCode runtime, scratch directories, shell and script runners
- `packages/builtins` the built-in GitHub, code and Telegram integrations, registered statically
- `packages/server` daemon: REST, SSE, webhook receiver, tunnel, cron wiring, channel fan-out
- `packages/dashboard` management console
- `packages/cli` the `arise` command, a thin HTTP client plus local skill import and `arise script test`
- `packages/mcp` stdio MCP server so other agents can drive arise
- `defaults/` generic tools, skills and MCP definitions (data only)
- `examples/arise` reference YAML and `examples/arise/scripts` sample scripts

See `docs/architecture.md` for architecture, `docs/scripts.md` to extend arise, `docs/recovery.md` for timeouts, retries, resume and health checks and `docs/setup.md` to run it.
