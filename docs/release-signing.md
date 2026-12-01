# Signed upgrade release provisioning

v1.1.0 is prepared as the first signed trust bootstrap, not released. Its approved production public pin is compiled into `TRUSTED_RELEASE_KEYS`; the private key remains outside this repository. The release operator owns GitHub settings and secret upload and has confirmed provisioning below. No signed artifacts, installation or publication are established by this repository update.

## Current signing policy

GitHub previously rejected required-reviewer protection for this private repository under its current billing plan (HTTP 422). The operator subsequently approved option 2: keep signing and a tag-scoped `release-signing` Environment, but remove the required-reviewer requirement. A plan upgrade is no longer the selected prerequisite.

The operator reports successful Environment configuration using only `deployment_branch_policy`, followed by tag deployment policy `v*`, type `tag`, ID `68992606`. The Environment has branch-policy protection only: no required reviewers, no human Environment approval or wait-timer protection, and no branch allowances. Requests including `reviewers: []` or `wait_timer` were rejected with HTTP 422; omit those fields rather than treating empty values as supported configuration.

**Accepted risk:** once environment-scoped credentials are present and other workflow gates pass, signing can run automatically on eligible tags without human Environment approval. Anyone able to create eligible tags or change their workflow code may cause secret use without a separate reviewer decision. Tag-scoped deployment is not itself protection against unauthorized tag creation, updates or untrusted source. Review release identities, tag rules and trusted runner/code custody separately.

This approval changes Environment review policy only. Signed-manifest verification, compiled public-pin validation, key matching, artifact gates and trusted bootstrap requirements remain unchanged. Do not move the secret to repository scope, allow branch deployments, bypass signing or substitute a checksum-only release.

## Current release blocker

The signing-configuration blocker is removed under the operator-approved policy. The operator confirmed the exact `v*` tag-only deployment policy with no reviewers, set environment-scoped `ARISE_RELEASE_KEY_ID` and `ARISE_RELEASE_PUBLIC_KEY`, and uploaded `ARISE_RELEASE_SIGNING_KEY` through file stdin. Secret-list metadata confirmed its update at `2026-12-01T06:09:55Z`.

The operator also verified an owned nonsymlink private-key file with mode `0600` in a `0700` directory and privately checked that its Ed25519 public key matches the independently approved source pin. No private key contents belong in this document or repository. These custody/configuration checks are not artifact-signing evidence.

Exact-final-revision CI, release artifact gates, separately approved execution and independently authenticated bootstrap distribution still apply. No actual signing, signed dry run, tag, installation or publication has been performed as part of this provisioning checkpoint.

The authorized bootstrap and first signed release version is `1.1.0`, using key ID `arise-release-20261201T033543212Z` and this public base64 DER SPKI:

```text
MCowBQYDK2VwAyEAJE4w1U49h/8gua4iyG/Q24qPJKutoGq31CXnd2rDAuI=
```

Only this public metadata belongs in the repository. The pin was supplied independently of the signing secret; no source pin is derived from an uploaded private key.

## Purpose and operator inputs

An Ed25519 signature authenticates the exact upgrade manifest, including archive and binary digests, version, platform and compatibility metadata. Checksums from the same download location and ad-hoc macOS signing cannot establish the publisher's identity.

Required operator inputs and approvals:

- A production Ed25519 signing key, generated and retained outside this repository using an approved secret-management process. Do not paste it into chat, commit it, put it in CLI arguments or reuse fixture keys.
- A stable nonsecret key ID, using 1–80 ASCII letters, digits, dots, underscores or hyphens, beginning with a letter or digit.
- The independently verified public key as base64 DER SubjectPublicKeyInfo, not PEM and not a fingerprint. Verify its identity through a trusted out-of-band channel.
- A reviewed trust-pin change, trusted initial distribution channel, authorized bootstrap version and first signed target version.
- Approval to configure the GitHub Environment and its actual review/tag policy. The current approval explicitly accepts tag-only signing without reviewers; workflow preparation alone grants no administrative authority.

## Protected GitHub configuration

The approved Environment is `release-signing`, restricted by the `v*` tag deployment policy with no required reviewers and no branch allowances. Required human approval is not part of this configuration. The operator must verify effective settings and separately protect tag creation/source; a workflow environment name alone does not create those protections.

Supply these **environment-scoped** values:

| Name                        | Kind             | Value                                  |
| --------------------------- | ---------------- | -------------------------------------- |
| `ARISE_RELEASE_SIGNING_KEY` | Actions Secret   | Ed25519 private PKCS#8 PEM             |
| `ARISE_RELEASE_KEY_ID`      | Actions Variable | Approved nonsecret key ID              |
| `ARISE_RELEASE_PUBLIC_KEY`  | Actions Variable | Independently verified base64 DER SPKI |

The approved source change must add the same key ID/public key to `packages/server/src/upgrade/trust.ts`. The signing command refuses absent, unknown, revoked or duplicated pins, mismatching environment metadata and a private key that does not derive the pinned public key. It checks configuration before writing artifacts and refuses preexisting manifest/signature outputs. Do not derive or modify source pins automatically from the secret. No runtime environment flag enables fixture trust.

Only the signing step receives the private secret. `bun scripts/release-signing.ts release "$TAG"` reads it from the environment and prints only a fixed success/failure diagnostic, never the secret or crypto exception. Do not enable shell tracing, dump the environment or upload signing-process memory/debug dumps. This does not guarantee confidentiality on a compromised same-user self-hosted runner; signing runners and checked-out code must be trusted and isolated appropriately.

The environment-scoped job signs both publishing and nonpublishing builds. A branch dry run cannot enter the tag-only Environment. Supplying a tag input while dispatching on a branch does not change the workflow's branch ref. A signed `dry_run=true` must be dispatched on an existing, separately authorized eligible tag, for example:

```bash
gh workflow run release.yml --ref v1.1.0 -f dry_run=true -f tag=v1.1.0
```

This example is not authorization to create that tag or execute the workflow. Creating/pushing a matching tag also triggers the publishing workflow through its push event; do not create a tag merely to bypass a branch dry-run restriction. Coordinate any tag creation with the release operator. A dry run creates no tag or GitHub release, but uses real signing credentials and produces signed artifacts. It does not bypass deployment policy or manufacture fixture credentials. Provisioning is operator-confirmed, but no dry run has executed. The lower-level `upgrade-manifest.ts` helper retains legacy unsigned generation behavior for callers, but is not the release workflow entrypoint.

## Trusted bootstrap and rotation

1. Review the public pin and exact bootstrap revision, complete full integrated CI/package/diff-coverage gates and independently authenticate the initial bootstrap binary through the approved channel. Installing the bootstrap is an explicit operator action; neither the updater nor an unsigned legacy installer establishes its own initial trust.
2. After the operator confirms provisioning and the release gates are resolved, ship v1.1.0 with its signed manifest as the authorized bootstrap containing the pin. Direct installation through an independently authenticated channel is an explicit operator action. A currently running binary with no pins still cannot authenticate v1.1.0 merely because the target contains a pin. Legacy checksum-only installers do not establish this initial trust.
3. Publish the next separately authorized, signed target with manifest and detached signature. Confirm its inventory/signature with the bootstrap's pinned public metadata and run the isolated old→new acceptance matrix before production use.
4. For planned rotation, first distribute an authenticated version trusting old and new public keys, then switch the protected signing metadata to the new key. Retire/revoke the old pin in a subsequent reviewed release. Existing binaries retain their compiled trust set; revocation is not retroactive.
5. If the signing key is compromised, pause publication and use an independently trusted recovery/bootstrap channel. Do not assume a release signed by the compromised key can securely revoke itself for every installation.

Repository preparation uses only the approved public metadata. No private signing key is read by the repository regressions; fixture tests generate ephemeral in-memory keys only. Environment/tag-policy configuration and secret/public-variable provisioning are operator-confirmed under the approved no-reviewer policy. No bootstrap installation, signed execution, dry run, tag or release publication is established by this preparation.
