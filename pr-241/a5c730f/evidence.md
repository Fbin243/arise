# PR #241 — verification at `5c93c686`

- `gh run view 47473096247 --repo Fbin243/arise --log-failed`: the sparse DMG test exceeded 30 seconds as `hdiutil` reported image creation; Doctor and Usage passed (`current-failed-job.txt`).
- `bun test` with CI-style parallel coverage: all 14 macOS packaging and global-panel tests passed (`desktop-macos-after.txt`). The pre-fix packaging test also passed locally (`desktop-macos-before.txt`).
- `bun run check:fast` and `bun run forbidden-paths`: passed, including 263 smoke tests (`desktop-macos-commit.txt`).
- The CI fix changes only test timeouts. Existing isolated-preview captures show the original UI comparison: `before-390x844-{quests,config}.png`, `after-390x844-{quests,config}-doctor.png`, and `{before,after}-1440x900-config-doctor.png`.
