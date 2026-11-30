## Summary

## Verification

- [ ] `bun run check` passes
- [ ] `bun run forbidden-paths` passes (tracked paths only, not a secret scan)
  This gate does not scan content or secrets; do not report it as secret-scan evidence.
- [ ] `bun run desktop:check` passes when desktop code changes
- [ ] New code has tests, and a bug fix has a test that reproduces the bug
- [ ] Docs and `CHANGELOG.md` updated for user-visible or breaking changes
- [ ] Commit messages follow Conventional Commits
