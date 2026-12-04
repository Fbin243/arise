# #186 — compiled `profile settings` help

Built separate executables from `origin/main` (`f52012fc`, in a detached worktree) and the fix (`c6835200`). Both builds used the signed-product fixture with `renderEntry` configured to call the release CLI entry point, `runCli()`. Ran `profile settings --help` and `profile settings set --help` with a fresh home, explicit `ARISE_HOME`, and no daemon. Each transcript contains the exact command and environment, exit code, stdout, and stderr.

The baseline exits successfully but displays `undefined` and Bun's internal `/$bunfs/` path in both help screens. The fixed binary also exits successfully, with described `get` and `set` entries, `profile settings` usage, and `--auto-switch` marked required with values `true` and `false`. Neither fixed help screen contains the internal path, the on-disk executable path, or `undefined`.

This is terminal output available before a daemon starts. The branch-preview server renders the dashboard, which cannot reproduce a compiled CLI help invocation. The screenshots render the captured CLI output verbatim in a terminal-style view in Chrome, at both requested viewport sizes.

- `profile-settings-help-before.txt` — exact commands, exit codes, and output from the baseline executable.
- `profile-settings-help-after.txt` — exact commands, exit codes, and output from the fixed executable.
- `before-1440x900-profile-settings-help.png` — both broken help screens at desktop width.
- `before-390x844-profile-settings-help.png` — both broken help screens at narrow width.
- `after-1440x900-profile-settings-help.png` — both corrected help screens at desktop width.
- `after-390x844-profile-settings-help.png` — both corrected help screens at narrow width.

The automated signed-product and provider-command tests also passed, along with `bun run check:fast`. The pipeline's `verify.txt` contains its separate check log.
