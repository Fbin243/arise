# Release follow-up and handoff

P0–P11 remain complete; no refactor phase is resumed and the Phase 3 WIP patch must never be reapplied.

PR23 release automation has passed parent integration/review locally and is awaiting its pull request and hosted CI. User-approved policy: the real private RC may publish from `main` without a prior dry run, clean-machine validation or public-history gate. Mandatory builds, checksums and extracted-sidecar smoke still gate publication in that workflow. Missing content denylist patterns permit private RC publication only with explicit warning/summary/release-note disclosure; public builds fail without effective patterns. Real-pattern content/history scans remain mandatory before making the repository public.

Cosign/SBOM, GUI latency, dashboard-size budget and clean-machine validation remain pending, not verified or waived for public stable release. See [release validation and next steps](../release-checklist.md) and [release setup](../setup.md#releases).

Dependency integration is complete: Minimatch PR #54, Knip PR #64 and Octokit PR #58 merged with green hosted checks; PR23 is based on `main` at `7f5860b`. Parent next: open and merge PR23 with green hosted CI, then proceed with the separately approved private RC version/tag workflow. Worker has not committed, pushed, tagged or published.

Policy revision verification: 42 focused tests passed, including actual command regressions for public absent/comment-only patterns and private warning/summary/output disclosure. Parent independently integrated the Minimatch, Knip and Octokit updates and passed `bun run check`: 2122 tests, zero failures, 15 unchanged snapshots, SDK API/schema/coverage/build gates passed. Parent `desktop:check` passed with 40 Rust tests; actionlint and whitespace validation passed. Denylist passed forbidden-path checks only because content patterns are unavailable. Hosted Intel/Linux bundles and actual release publication remain unverified.
