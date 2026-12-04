# Quest submit help evidence

I ran `arise-branch-preview.py start` against a detached `origin/main` worktree (`f52012fc`) and the fix worktree (`204998b3`). The before command exited successfully but showed the parent command's `<PROMPT>` usage. In the fix worktree, both `--help` and `-h` showed the nested usage, required `--input`, and the file and stdin examples. Parent help still showed `<PROMPT>`, and submit without `--input` returned exit 1.

I created a route for CLI requests through the isolated preview API and pointed it at a one-step `facts.set` pipeline. The stdin and file commands returned distinct accepted IDs; the preview API reported `done`, zero cost and no sessions for both. The existing compiled-binary regression also passed after the fix and exercises the exact displayed commands, a literal `submit` prompt after `--`, and the missing-input error. CLI JSON and parity tests, `bun run check:fast`, and `bun run forbidden-paths` passed during implementation.

Screenshots at 1440×900 and 390×844 are missing. The change is visible only in the terminal help. The preview was available and returned a login URL, but this runner did not expose `chrome-iso` screenshot tools. MCP discovery and the local browser command attempts were denied. The before and after terminal output is recorded in text. No login URLs or tokens are included.

## Files

- `quest-submit-help.txt`: Before and after commands, exit codes, and help output (ANSI styling and trailing padding omitted), plus the missing-input failure.
- `quest-submit-examples.txt`: Commands and JSON responses for stdin and file submissions against the isolated daemon, and the completion fields from the preview API.
- `request.json`: The JSON payload used for the file submission.
