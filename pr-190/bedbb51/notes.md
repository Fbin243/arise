# Worktree-list API test evidence

Commit: `2ff8e839` (`fix(server): return actionable worktree list errors`).

The API regression tests send `GET /api/quests/:id/worktrees` through the server's HTTP app using an unknown quest ID, a quest created with `repo_id: null`, and a repository-backed quest. Before the fix, both error cases returned `500` and failed their expected-status assertions; the repository-backed case passed. After the fix, the tests assert exact JSON bodies for `404` and `409`, the full `200` listing (including `current` and `usedBy`), and the existing `500` response for an unexpected listing failure. The CLI suite passed alongside the server suite. Local fast checks and the tracked-path check also passed.

This change affects API status codes and error messages. There is no dashboard, desktop, or CLI layout change, so the before/after evidence is a transcript rather than screenshots.

- `api-worktrees-before.txt`: Original regression run showing `500` for both requests that should return `404` or `409`.
- `api-worktrees-after.txt`: Passing targeted server and CLI runs with the fix.
- `local-checks.txt`: Passing output from `bun run check:fast` and `bun run forbidden-paths`.
