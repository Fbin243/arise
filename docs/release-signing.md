# Signed upgrade release provisioning

v1.1.0 is prepared as the first signed trust bootstrap, not released. Its approved production public pin is compiled into `TRUSTED_RELEASE_KEYS`; the private key remains outside this repository. This document does not authorize secret upload, installation or publication.

## Current release blocker

GitHub rejected configuration of the private repository's `release-signing` Environment with required reviewer `Fbin243` and a custom tag deployment policy: HTTP 422, current billing plan does not support required reviewers for this private repository. Keep the protected Environment design. Signing and publication are blocked until the operator upgrades the plan or configures supported equivalent protection and verifies the required reviewers and release-tag policy. Do not upload the private key before that protection is established. Do not remove reviewers, broaden the deployment policy, fall back to an unprotected environment, manually sign around the gate or publish a checksum-only substitute.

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
- Approval to configure the protected GitHub Environment and its reviewers/tag policy. Workflow preparation alone grants none of these authorities.

## Protected GitHub configuration

After explicit authorization, create Environment `release-signing`, restrict deployment to intended protected release tags and require trusted reviewers. GitHub environment protection must actually be configured; a workflow environment name alone does not create protection.

Supply these **environment-scoped** values:

| Name                        | Kind             | Value                                  |
| --------------------------- | ---------------- | -------------------------------------- |
| `ARISE_RELEASE_SIGNING_KEY` | Actions Secret   | Ed25519 private PKCS#8 PEM             |
| `ARISE_RELEASE_KEY_ID`      | Actions Variable | Approved nonsecret key ID              |
| `ARISE_RELEASE_PUBLIC_KEY`  | Actions Variable | Independently verified base64 DER SPKI |

The approved source change must add the same key ID/public key to `packages/server/src/upgrade/trust.ts`. The signing command refuses absent, unknown, revoked or duplicated pins, mismatching environment metadata and a private key that does not derive the pinned public key. It checks configuration before writing artifacts and refuses preexisting manifest/signature outputs. Do not derive or modify source pins automatically from the secret. No runtime environment flag enables fixture trust.

Only the signing step receives the private secret. `bun scripts/release-signing.ts release "$TAG"` reads it from the environment and prints only a fixed success/failure diagnostic, never the secret or crypto exception. Do not enable shell tracing, dump the environment or upload signing-process memory/debug dumps. This does not guarantee confidentiality on a compromised same-user self-hosted runner; signing runners and checked-out code must be trusted and isolated appropriately.

The protected job signs both publishing and nonpublishing builds. A `dry_run=true` run does not bypass signing protection or manufacture fixture credentials. Until protected provisioning is complete, signing remains blocked. It creates no tag or release. The lower-level `upgrade-manifest.ts` helper retains legacy unsigned generation behavior for callers, but is not the release workflow entrypoint.

## Trusted bootstrap and rotation

1. Review the public pin and exact bootstrap revision, complete full integrated CI/package/diff-coverage gates and independently authenticate the initial bootstrap binary through the approved channel. Installing the bootstrap is an explicit operator action; neither the updater nor an unsigned legacy installer establishes its own initial trust.
2. After the protection blocker and release gates are resolved, ship v1.1.0 with its signed manifest as the authorized bootstrap containing the pin. Direct installation through an independently authenticated channel is an explicit operator action. A currently running binary with no pins still cannot authenticate v1.1.0 merely because the target contains a pin. Legacy checksum-only installers do not establish this initial trust.
3. Publish the next separately authorized, signed target with manifest and detached signature. Confirm its inventory/signature with the bootstrap's pinned public metadata and run the isolated old→new acceptance matrix before production use.
4. For planned rotation, first distribute an authenticated version trusting old and new public keys, then switch the protected signing metadata to the new key. Retire/revoke the old pin in a subsequent reviewed release. Existing binaries retain their compiled trust set; revocation is not retroactive.
5. If the signing key is compromised, pause publication and use an independently trusted recovery/bootstrap channel. Do not assume a release signed by the compromised key can securely revoke itself for every installation.

Repository preparation uses only the approved public metadata. No private signing key is read by the repository regressions; fixture tests generate ephemeral in-memory keys only. Protected environment provisioning is blocked as described above, and no bootstrap installation, tag or release publication is established by this preparation.
