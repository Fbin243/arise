# Agent permissions in pipelines

What an OpenCode runtime agent may do is decided by its agent definition, not by the pipeline step. A pipeline whose step needs a tool the agent was never granted fails at run time or loops. Work out the grants before saving the pipeline.

Compatibility: API 1, config 1, protocol 2. Sources: `packages/adapters/src/runtime-opencode/policy.ts` (`TOOL_CLASSES`, `permissions`), `packages/adapters/src/runtime-opencode/config.ts` (`render`), `packages/adapters/src/runtime-opencode/guard.ts`, `docs/config.md`. Re-read `TOOL_CLASSES` in the installed version before relying on this list.

## Tool classes

OpenCode tools and actions Arise knows about, 26 in total:

| Class    | Tools                                                                                                                                                                                    | Granted when                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| safe     | `read`, `glob`, `grep`, `list`, `todowrite`, `todoread`, `compress`                                                                                                                      | default grants, unless disabled |
| edit     | `edit`, `write`, `patch`                                                                                                                                                                 | `permissions.workspace: write`  |
| declared | `shell`, `skill`, `webfetch`, `websearch`, `question`, `opencode_list_mcp_resources`, `opencode_read_mcp_resource`                                                                       | an explicit grant permits it    |
| denied   | `subagent`, `execute`, `browser`, `generate_image`, `opencode_session_rename`, `opencode_session_move`, `opencode_worktree_create`, `opencode_worktree_list`, `opencode_worktree_remove` | never                           |

Generated rules deny everything first, then add safe actions, workspace edits and explicit bindings. Reading `*.env` and `*.env.*` is denied except `*.env.example`. MCP actions use `arise-<id>-<hash>_*` names granted by `mcps`. Repository plugins cannot override isolation; only the managed `@tarquinen/opencode-dcp` plugin is allowed. Unclassified actions remain denied.

## How each need is granted

| The step needs                                      | Declare on the agent                                                                            |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| read files, search, todo list                       | nothing (safe)                                                                                  |
| change files                                        | `permissions.workspace: write`                                                                  |
| run a command (`git`, `bun`, `gh`, a verify script) | one `permissions.shell` pattern per command, for example `git diff*`, `bun run check:fast*`     |
| a runtime skill                                     | list its id under `skills:`; an unlisted skill must not be usable                               |
| an MCP server                                       | list its id under `mcps:`                                                                       |
| fetch a URL or search the web                       | opt in with `runtimeOptions.opencode.tools.webfetch` or `.websearch`                            |
| ask the requester a question                        | `runtimeOptions.opencode.tools.question: true`; `maxQuestions` defaults to 10; never autonomous |
| spawn a subagent, browse, move a worktree           | unavailable; use an explicitly designed child quest, human gate or script step instead          |

Runtime permission questions are rejected automatically (`guard.ts`); they are not the opted-in requester question tool. Route authorization approvals through pipeline human gates rather than depending on runtime permission prompts.

## Authoring checklist

1. For every `agent` step, list the tools the prompt tells the agent to use. Include the hidden ones: `git`, `gh`, test runners, linters, skills named in the prompt, and any URL the prompt mentions.
2. Map each to the table above. Anything in the `denied` class or without a binding field is a design problem, not a permission to widen.
3. Start from `workspace: read`, `shell: []`, `skills: []`, `mcps: []` and add only what step 1 produced. Give review and plan agents read-only shell patterns such as `git diff*`, `git log*`, `git show*`, `git status*`.
4. Inspect the effective generated runtime configuration and compare the agent's `permissions` with the checklist. Expect the initial deny-all rule followed by narrow grants. Shared agents use the managed runtime config; isolated agents receive their own generated config.
5. Confirm the opposite as well: a skill, MCP or shell command the agent should not have must fail. Test with a deterministic fixture before live work.
6. When a step fails with a permission rejection, fix the agent definition. Never allow everything or add blanket shell patterns to make the run green.

## Isolation boundaries

`runtimeOptions.opencode.tools["*"]: false` suppresses the default safe grants unless individually enabled; `"*": true` does not grant extra actions. Workspace write access does not grant `external_directory`. Tool permissions are not an OS sandbox: an allowed shell command or MCP process can still access files and services. Avoid broad interpreter grants and verify both allowed and denied behavior before running a pipeline.
