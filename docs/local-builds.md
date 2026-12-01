# Local developer builds

These commands build developer artifacts, not approved releases. They do not publish, register runners, install services or grant security approval. Docker is a **build toolchain only**, not an application distribution or runtime image.

## macOS

On an Apple silicon Mac, use the Bun version in `package.json`, Xcode command-line tools and a Rust toolchain compatible with the desktop lockfile:

```sh
bun install --frozen-lockfile
bun run build:binary --target=darwin-arm64 --target=darwin-x64
codesign --force --sign - dist/arise-darwin-arm64 dist/arise-darwin-x64
bun run binary:smoke --no-build --binary=dist/arise-darwin-arm64 --idle=60
bun run desktop:sidecar --target=darwin-arm64
CI=true bun run --filter @arise/desktop tauri build --target aarch64-apple-darwin --bundles dmg -- --locked
```

These commands smoke-test the arm64 CLI and build an Apple silicon DMG. The Intel CLI is cross-compiled, not runtime-tested. Ad-hoc signing is not Developer ID signing or notarization. The commands do not verify an extracted DMG sidecar or constitute full release validation.

## Linux x64 using Docker

Prerequisites: Git, Bun, an already running local Docker-compatible daemon with Linux amd64 support, network access for public toolchains/dependencies, and sufficient disk space. Bind mounts require the daemon to access the host's temporary directory; remote Docker daemons are not supported. The build image uses Ubuntu 22.04, Bun 1.4.4 and Rust 1.100.0. Nothing installs or starts Docker for you.

```sh
bun run build:linux:local --plan
bun run build:linux:local
```

Execution requires **committed, clean tracked source**, including the build tooling. Added/staged or modified tracked files cause refusal. Untracked files are never included. Plan mode does not build anything and explicitly reports that working changes are not built.

The launcher archives exact HEAD, excluding `.git`, `.arise` and `.env` paths (including environment examples). Only this committed snapshot and a newly owned output directory enter the container. No host source, node_modules, Rust target, home, configuration, credentials, environment secrets or Docker socket are mounted. Source is extracted into the container's disposable writable filesystem; no build cache is shared with the host.

On Apple Silicon, **Linux x64 is emulated**. All other non-native host/daemon combinations also require this explicit acknowledgement:

```sh
bun run build:linux:local --emulated-build-only
```

Emulated artifacts are **NOT native performance validated, NOT release-ready**. Native smoke/daemon-health/performance checks are skipped, never reported as passed. Rebuild and validate on a native Linux x64 host/daemon before considering release validation. Linux arm64 CLI output is cross-compiled only; its runtime is not tested.

The build runs frozen Bun installation, the existing Linux x64/arm64 CLI compiler and locked x64 Tauri AppImage/deb packaging. CLI archives include LICENSE, NOTICE, README, the pinned `opencode-version` and `install-runtime.sh`. Building does not install the runtime; installing the resulting CLI requires the shared runtime prerequisite. Debian control-version normalization runs before bundle size checks, extraction and checksums. Both modes retain the existing binary size limit and 150 MiB bundle limit. Native Linux x64 additionally runs unchanged `binary:smoke` (including its 2000 ms startup budget, daemon health and resource checks) on the CLI and both extracted sidecars. There are no retries to turn failures green.

Each invocation owns a unique private temporary directory. Its location is printed even on failure. It retains bounded `image.log`/`build.log` and `output/build-status.json`; a successful build adds tarballs, AppImage, deb and SHA256SUMS. An incomplete status means no acceptance, even if partial artifacts exist. Each subprocess has a timeout; interruption removes only this invocation's container, image tag and source context. Output and logs are retained for review. Remove that exact printed directory yourself when no longer needed.

SHA256SUMS provides **integrity only**, not signatures, provenance or security certification. Even native successful builds remain non-release-ready: GUI, clean-machine, migration, soak and public/security gates are separate requirements in [release validation and policy](release-checklist.md). No workflow, upload, publishing or verified-release aggregation is performed.
