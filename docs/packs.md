# Packs

The product major version equals the SDK `API_VERSION`, currently 1. Changing `API_VERSION` requires a product major release and updated pack compatibility ranges. Packs for this release declare `arise: ">=1.0 <2"`; pack versions are independent.

A pack distributes configuration and scripts. It is not another extension point: Action, Watcher, Webhook parser, Runtime, Guardrail and Channel retain their existing contracts. Agents, pipelines, triggers, cron, skills, MCP definitions and event schemas are configuration. The daemon never imports user TypeScript; scripts run out of process.

## Install and trust

Start the daemon, then inspect and confirm:

```sh
arise pack add github:Fbin243/arise-packs/support-triage@v1.0.2
arise pack add git+https://example.com/team/packs.git@v1.0.0#triage
arise pack add ./my-pack
arise pack add https://example.com/packs/triage.tar.gz
```

The sample packs are published in `Fbin243/arise-packs` at tag `v1.0.2`. Local tests use temporary git remotes.

Before confirmation, arise lists scripts, commands, declared permissions, environment/secret names and required binaries. Update review also shows changed manifest and script content. Inspection downloads/copies files but does not execute them. Without an interactive terminal, installation requires `--yes`; that flag explicitly approves the displayed trust request.

**Scripts are unsandboxed processes running with your permissions.** Manifest permissions are declarations, not enforced restrictions. Review the source yourself; credential scanning is a safety check, not proof that a repository contains no secrets. Never embed secret values. Declare names under `requires.env` or `permissions.secrets`, and supply values through the daemon's key/environment facilities (`SecretsPort`). Pack config is non-secret configuration.

Git sources use a resolved commit SHA and a content hash. Local paths and arbitrary tarballs may have no commit provenance; their hash is authoritative. Archives cannot contain symlinks, devices or paths escaping their root. Staging content is hashed again before activation, and installed version contents are immutable. Changing content requires a new version, or explicit removal before reinstalling that version.

```sh
arise pack list
arise pack outdated
arise pack update acme/triage
arise pack verify
arise pack restore
arise pack remove acme/triage
```

`restore` replays the commit and hash in `packs.lock`, even if a git tag moved. A changed local source or tarball cannot replace locked content silently. To repair tampered installed content, remove its installed directory before restore; restore does not overwrite immutable versions. Removal refuses when another installed pack depends on the target unless `--force` is explicitly provided, and prunes orphaned implicit dependencies.

User installations live under `~/.arise/packs/<owner>/<pack>/<version>/`; project installations under `<repo>/.arise/packs/`. Use `--project --repo /absolute/repository` for project-scoped commands. Commit a project's `.arise/packs.lock` to share the exact resolved set. Locks are deterministic and include dependency versions. Conflicts, incompatible arise versions and dependency cycles fail explicitly.

## Resolution and configuration

Precedence is `builtin < pack < user < project`. A project-installed pack wins over a user-installed pack of the same id. Pack entries expose `owner/pack:entry` and origin `pack:owner/pack@version`. Short references work only when unambiguous at the applicable layer. User/project files with the same short id override pack definitions, including full-id calls. Namespace applies to actions, agents and child pipeline calls during execution, not just catalog display. Scripts resolve relative to their defining pack.

```yaml
configVersion: 1
packs:
  arise-examples/data-report:
    enabled: true
    config:
      subjectPrefix: "[Reports] "
```

The manifest's JSON Schema validates config. Project settings override the user's setting for that pack. Invalid config disables that pack with diagnostics. Script processes receive `ARISE_PACK_ID`, `ARISE_PACK_VERSION`, `ARISE_PACK_DIR` and JSON `ARISE_PACK_CONFIG`.

```sh
arise pack config arise-examples/data-report --json '{"subjectPrefix":"[Reports] "}'
arise pack config arise-examples/data-report --disable
arise pack config arise-examples/data-report --enable
```

`arise/code`, `arise/github` and `arise/router` are bundled packs. Their TypeScript contributions remain individual builtin definitions. Existing `modules` config remains supported; `packs` settings take precedence for bundled pack config and enabled state. Telegram remains a Channel and daemon client. General-purpose work is available separately in `examples/packs/general`.

## Build, test and publish

```sh
arise pack init ./my-pack --id acme/my-pack
arise pack validate ./my-pack
arise pack test ./my-pack
arise pack publish ./my-pack --dry-run
```

Only `init` is truly local/offline: it writes a skeleton without daemon code. Validation, scenario execution, source inspection and publication run through daemon HTTP so CLI does not import server/core implementation. Paths refer to the daemon machine (the daemon listens on loopback).

A minimal manifest:

```yaml
id: acme/my-pack
version: 1.0.0
arise: ">=1.0 <2"
description: A reusable workflow
requires:
  packs: {}
  env: []
  bins: [python3]
permissions:
  network: []
  workspace: none
  repo: false
  secrets: []
exports:
  pipelines: [hello]
```

Dependencies are semver ranges under `requires.packs`. Optionally set `requires.sources.<pack-id>` to a source when the dependency lives in a monorepo rather than `github:<pack-id>`.

`tests/*.yaml` holds declarative scenarios, fixtures and expected outcomes. Fake agent responses run through the real executor without contacting a provider; local HTTP stand-ins replace remote services. Scripts still execute, so run tests only for trusted code. See the four scenarios in `examples/packs/` for starts, webhook signatures, watcher polls, cron, approvals, expected outputs and fake services.

The three example packs live under `examples/packs/`, with regression suites in `tests/packs-*.test.ts`. In `support-triage`, `triager` references the exported `mask-pii` guardrail by full id: its `beforeAgent` script returns `modify` to mask the prompt before runtime execution, without changing ticket facts or adding a masking action/step.

`pack publish` validates then creates a local git tag `v<manifest-version>`; it never pushes. A monorepo tag addresses every subdirectory at that commit. Validate/test all packs first, commit their files, then tag once. The sample repository's exact publication commands are in [examples/packs/README.md](../examples/packs/README.md).

## Discovery and dashboard

```sh
arise pack search triage
arise pack search triage --index https://example.com/team/packs.json --no-github
```

Discovery combines GitHub's `arise-pack` topic with custom JSON indexes (`--index`, repeatable; or comma-separated `ARISE_PACK_INDEXES`). Search does not install or execute anything. An index has this shape:

```json
{
  "version": 1,
  "packs": [
    {
      "id": "arise-examples/support-triage",
      "description": "Support ticket triage",
      "source": "github:Fbin243/arise-packs/support-triage@v1.0.2",
      "version": "1.0.2",
      "tags": ["support"]
    }
  ]
}
```

Dashboard **Packs** (`g u`) lists versions, origins, permissions, configuration and enable state, with inspect/confirm installation and update review. Updates require explicit confirmation just like CLI installation.
