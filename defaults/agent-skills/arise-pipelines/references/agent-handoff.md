# Agent handoff in pipelines

Agents never talk to each other. A pipeline relays one step's result into the next step's prompt, so what you relay and how decides cost and quality.

Compatibility: API 1, config 1, protocol 2. Sources: `docs/config.md` (Pipelines, Expressions and templates), `packages/cli/src/main.ts`.

## Relay structured outputs, not `detail`

- `{{ detail }}` is the step's text sliced to 2000 characters (`OUTPUT_LIMIT` in the agent action). Long feedback is silently cut.
- Declare `with.outputs` (a JSON schema) and reference fields: `{{ steps.<id>.outputs.<field> }}`. Parsed output fields are stored whole and are not truncated.
- Arrays and objects render as JSON text inside a prompt string. A `with` value that is exactly one `{{ ... }}` keeps the original value.
- `on.revise`, `on.fail` and `on.timeout` prompts may reference `steps.<id>.outputs.*` as well as `detail`.
- For results too large for any field (full logs, long reports), write a file from a script step and pass its path.

## Review and revise loop

- Reviewer replies `approved`, `summary` and `findings[]` (`file`, `line`, `severity`, `issue`, `requiredChange`); `on.revise.when: "steps.<review>.outputs.approved == false"` goes back to the implementer.
- The revise prompt passes `{{ steps.<review>.outputs.findings }}` and asks for a per finding `replies[]` (`finding`, `action` fixed or rejected, `note`).
- The next review prompt passes `{{ steps.<implement>.outputs.replies }}` so the reviewer can accept a justified rejection instead of repeating itself.
- Bound it with `on.revise.maxLoops` (3 is enough) and an `exhausted` message.
- Keep the deterministic checks (a verify script) between rounds, before the reviewer is called again.

## Keep prompts short

- Do not embed a diff or a plan on every round. Agents keep their own session per quest, so they already hold earlier context.
- Tell the reviewer to run `git diff origin/main...HEAD` itself and give the reviewer agent read-only shell patterns: `permissions: { workspace: read, shell: ["git diff*", "git log*", "git show*", "git status*"] }`. `permissions.shell` is a list of allowed command patterns.
- Skip the `repo.diff` step when no step reads its `diff` output.

## Operational notes

- The daemon loads pipeline YAML at boot. After editing a pipeline run `POST /api/restart`; running quests keep the old definition and limits.
- Validate with `arise config validate` after every edit.
