# Shared OpenCode reload evidence

Evidence recorded by the implementer for commit `e9779863`, with pipeline verification recorded in `verify.txt`.

Before the fix, the regression removed a scratch quest directory through normal cleanup, then steered a repository-backed quest with a profile change. OpenCode rejected reload because the deleted location remained registered; the repository quest entered `needs_input`. See `opencode-reload-before.txt` for the recorded failure.

After the fix, the regression records one eviction and one warning for the deleted location, retains the live worktree, and reuses the repository quest's existing session without entering `needs_input`. Additional coverage exercises the deletion race, the one-retry limit, unrelated errors, and the pinned OpenCode 2.4.2 service.

## Recorded test commands and results

```text
$ bun test --timeout 60000 ./tests/opencode-steer.test.ts ./packages/adapters/src/runtime-opencode/service-location.test.ts
exit 0
7 pass
0 fail
37 expect() calls
Ran 7 tests across 2 files. [13.67s]

$ bun test --parallel=4 --timeout 60000 ./packages/adapters/src ./tests/opencode-steer.test.ts ./packages/core/src/exec/agent-run.test.ts ./packages/server/src/app/quest-create.test.ts ./tests/repoless.test.ts
exit 0
326 pass
0 fail
1481 expect() calls
Ran 326 tests across 56 files. [92.95s]
```

Full recorded results: `opencode-reload-after.txt`. The pipeline subsequently passed `bun run check:fast` and its two related test files; see `verify.txt`.

No manual UI checks or screenshots are claimed: this fix changes daemon reload behavior, not visible UI. Before-and-after test transcripts are the evidence for the affected behavior.
