# Maintenance status

P0–P11 remain complete; no refactor phase is resumed and the Phase 3 WIP patch must never be reapplied.

Private `v1.0.0-rc.1` remains published from `d4b20753d292a64057d1d6b0a37a6204a12c73e4`, with nine assets and all eight artifact checksums verified. Its tag and assets are unchanged. PR #71 fixed future Debian control-version ordering and documented the [one-time RC1 transition](../desktop.md#debian-release-candidate-upgrades). PR #72 prepared `1.0.0-rc.2`; RC2 is not published.

Corrected RC2 bundles still require release-workflow validation. GUI/clean-machine interaction, old-database migration, live-agent recovery, 3–7-day real-work soak, cosign/SBOM, dashboard-size budget and public/security gates remain unverified. See [release validation and policy](../release-checklist.md) for the authoritative status, requirements and remaining checks. No public/stable acceptance is implied.
