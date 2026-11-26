# Maintenance status

P0–P11 remain complete; no refactor phase is resumed and the Phase 3 WIP patch must never be reapplied.

Private `v1.0.0-rc.1` remains published from `d4b20753d292a64057d1d6b0a37a6204a12c73e4`, with nine assets and all eight artifact checksums verified. Its tag and assets are unchanged. PR #71 fixed future Debian control-version ordering and documented the [one-time RC1 transition](../desktop.md#debian-release-candidate-upgrades). PR #72 prepared `1.0.0-rc.2`; RC2 is not published.

The user approved omitting Intel desktop builds to conserve hosted-runner quota. Future desktop matrices contain Apple silicon and Linux x64, with Linux arm64 still opt-in. Intel CLI cross-compilation remains; no native Intel smoke or self-hosted fallback is claimed. Existing tags and assets are unchanged. Local `bun run check` passed with 2153 tests, 11 Linux-only skips and no failures; independent review found no actionable issues and seven focused tests passed. Forbidden-path checks passed, but content patterns were unavailable. Next: validate the separately approved local macOS/Docker build tooling and finish startup-diagnostics verification. No hosted CI or publication is authorized by these local checks.

Local Linux build tooling now rejects remote Docker endpoints and caps combined subprocess logs at 32 MiB. The integrated focused suite passed 31 tests. Final full checks and independent re-review are pending; actual container execution is blocked while OrbStack is stopped. On this Mac arm64 host, Linux x64 requires explicit emulated-build-only mode and cannot establish native runtime/performance acceptance. No images, hosted jobs or services have been started.

Mac CI/release jobs now default to the private self-hosted runner; Linux rows remain opt-in and required when enabled. Focused tests passed (60 passed, 11 Linux-only skips); full `bun run check` passed (2182 passed, 11 skips), as did actionlint, documentation static checks and forbidden-path denylist checks (content patterns unavailable). Next: parent review, then an authorized workflow run; neither hosted nor self-hosted execution has been verified.

A repeated full check hit an unchanged OpenCode crash-recovery test failure (restarted server exited with SIGKILL). Its focused suite passed all 13 tests and the subsequent full check passed without code or assertion changes.

Corrected RC2 bundles still require release-workflow validation. GUI/clean-machine interaction, old-database migration, live-agent recovery, 3–7-day real-work soak, cosign/SBOM, dashboard-size budget and public/security gates remain unverified. See [release validation and policy](../release-checklist.md) for the authoritative status, requirements and remaining checks. No public/stable acceptance is implied.
