# Agent permissions in pipelines

What an OpenCode runtime agent may do is decided by its agent definition, not by the pipeline step. A pipeline whose step needs a tool the agent was never granted fails at run time or loops. Work out the grants before saving the pipeline.

Compatibility: API 1, config 1. Sources: `packages/adapters/src/runtime-opencode/policy.ts` (`TOOL_CLASSES`, `permissions`), `packages/adapters/src/runtime-opencode/config.ts` (`render`), `packages/adapters/src/runtime-opencode/guard.ts`, `docs/config.md`. Re-read `TOOL_CLASSES` in the installed version before relying on this list.

## Tool classes

OpenCode tools and actions Arise knows about, 26 in total:

| Class    | Tools                                                                                                                                                                                                | Granted when                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| safe     | `read`, `glob`, `grep`, `list`, `todowrite`, `todoread`, `compress`                                                                                                                                  | always                         |
| edit     | `edit`, `write`, `patch`                                                                                                                                                                             | `permissions.workspace: write` |
| declared | `shell`, `skill`, `webfetch`, `websearch`, `opencode_list_mcp_resources`, `opencode_read_mcp_resource`                                                                                               | the agent binding declares it  |
| denied   | `subagent`, `execute`, `browser`, `question`, `generate_image`, `opencode_session_rename`, `opencode_session_move`, `opencode_worktree_create`, `opencode_worktree_list`, `opencode_worktree_remove` | never                          |

Also generated per agent: MCP tools named `arise-<id>-<hash>_*` (granted by `mcps`), and plugins (only `@tarquinen/opencode-dcp` is allowed). A tool not listed here is unclassified; assume it is denied and plan for that.

## How each need is granted

| The step needs                                          | Declare on the agent                                                                               |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| read files, search, todo list                           | nothing (safe)                                                                                     |
| change files                                            | `permissions.workspace: write`                                                                     |
| run a command (`git`, `bun`, `gh`, a verify script)     | one `permissions.shell` pattern per command, for example `git diff*`, `bun run check:fast*`        |
| a runtime skill                                         | list its id under `skills:`; an unlisted skill must not be usable                                  |
| an MCP server                                           | list its id under `mcps:`                                                                          |
| fetch a URL or search the web                           | no binding field exists for `webfetch` or `websearch` today; do not promise it, report it as a gap |
| ask the user, spawn a subagent, browse, move a worktree | impossible for a runtime agent; move it to a `human` approval, a child quest or a script step      |

Runtime permission questions are rejected automatically (`guard.ts`). An agent that needs an approval in the middle of a step will fail instead of waiting, so route the approval through the pipeline.

## Authoring checklist

1. For every `agent` step, list the tools the prompt tells the agent to use. Include the hidden ones: `git`, `gh`, test runners, linters, skills named in the prompt, and any URL the prompt mentions.
2. Map each to the table above. Anything in the `denied` class or without a binding field is a design problem, not a permission to widen.
3. Start from `workspace: read`, `shell: []`, `skills: []`, `mcps: []` and add only what step 1 produced. Give review and plan agents read-only shell patterns such as `git diff*`, `git log*`, `git show*`, `git status*`.
4. Check the agent actually received what you intended: read the rendered `~/.arise/runtime/opencode/config/opencode.json` and compare the agent's `permissions` with the checklist. A rule list that has only an `edit` entry means every other action falls back to OpenCode's own default.
5. Confirm the opposite as well: a skill, MCP or shell command the agent should not have must fail. Test with a deterministic fixture before live work.
6. When a step fails with a permission rejection, fix the agent definition. Never allow everything or add blanket shell patterns to make the run green.

## Known gap

Until the deny-by-default baseline lands (Fbin243/arise#150), an agent that sets no `runtimeOptions.tools` is not denied by default, so it may use skills and tools it was not granted. Do not rely on omission as a restriction; declare what is allowed and verify as in step 4 and step 5.
