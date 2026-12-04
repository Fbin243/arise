# Worktree-list API test evidence

Evidence recorded by the implementer for commit `2ff8e839` (`fix(server): return actionable worktree list errors`).

The regression tests send `GET /api/quests/:id/worktrees` through the server's HTTP app with an unknown quest ID, a quest without a repository, and a repository-backed quest.

Before the fix, both expected error cases returned `500` instead of `404` or `409`. The repository-backed case passed. See `api-worktrees-before.txt` for the recorded failure.

After the fix, the tests assert the exact JSON bodies for `404` and `409`, the successful `200` listing including `current` and `usedBy`, and the existing `500` response for unexpected listing failures.

## Recorded test command and result

```text
$ bun test packages/server/src/http/server.test.ts packages/cli/src/cli.test.ts
bun test v1.4.4 (38afee6c8)
48 pass
0 fail
121 expect() calls
Ran 48 tests across 2 files. [1.51s]
Exit code: 0
```

See `api-worktrees-after.txt` for the recorded targeted server and CLI run, `local-checks.txt` for the recorded passing `bun run check:fast` and `bun run forbidden-paths`, and `verify.txt` for the pipeline verification.

No manual UI checks or screenshots are claimed. This fix changes API status codes and error messages, not visible UI; before-and-after API regression transcripts document the affected behavior.
