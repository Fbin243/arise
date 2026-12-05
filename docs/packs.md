# Packs

A pack distributes configuration and scripts. It is not another extension point: Action, Watcher, Webhook parser, Runtime, Guardrail and Channel retain their existing contracts. Agents, pipelines, triggers, cron, skills, MCP definitions and event schemas are configuration. The daemon never imports user TypeScript; scripts run out of process.

Use this guide to install a reviewed pack, share its locked contents and author your own. Installation and daemon setup are in [Setup](setup.md); executable contracts are in [Scripts](scripts.md).

## Install and trust

Start the daemon. From the root of an arise source checkout, inspect a local sample without relying on a published remote:

```sh
arise pack validate ./examples/packs/general
arise pack test ./examples/packs/general
arise pack add ./examples/packs/general
arise pack list
arise pack verify
```

Use a reviewed copy of the sample directory if you installed only the binary. These are daemon-side paths; the CLI resolves relative paths from its current directory, but the daemon must be able to access them. Only `pack init` works without a daemon.

Before installation, arise lists scripts, commands, declared permissions, environment/secret names and required binaries. Inspect their source before installing. Inspection copies/downloads files but does not run pack scripts; testing does execute trusted scripts. Updates show changed manifest and script content. `pack add` prints that review and then installs without prompting.

Expect `general` in `pack list` and an `ok` result from `pack verify`. This confirms installation and locked content, not model or agent readiness. Read [general's prerequisites](../examples/packs/general/README.md) before running a quest. Installation can report reload warnings for missing models or unrelated bundled integration credentials; do not ignore warnings about the workflow you intend to run.

**Scripts are unsandboxed processes running with your permissions.** Manifest permissions are declarations, not enforced restrictions. Credential scanning is a safety check, not proof that a pack contains no secrets. Never embed secret values. Declare names under `requires.env` or `permissions.secrets`, and supply values through the [daemon's environment or home `.env`](setup.md#local-data). Pack config is non-secret configuration.

### Source formats and pinning

Supported formats, using placeholder owners, repositories and URLs:

- `github:owner/repo[/subdir][@ref]`.
- `git+https://host/team/packs.git@ref#subdir`, `git+ssh://...` or `git+file:///absolute/repository@ref#subdir`.
- A local directory, such as `./my-pack`, or `file:/absolute/my-pack`.
- An HTTP(S) tarball URL, optionally with `#subdir`.

Use an actual source you trust; these forms do not assert any remote publication exists. Git sources resolve to a commit SHA. A full 40-character lowercase commit reference stays pinned; branch/no-ref updates track commits, while version-tag updates look for newer non-prerelease semver tags. A moved tag is reported rather than silently adopted.

The lock records a content hash of sorted file paths, executable flags and file hashes. This is not an archive checksum or publisher signature. Commit/hash pinning detects changes relative to the reviewed lock, not the author's identity; there is no install checksum flag or signing guarantee.

Local paths and arbitrary tarballs may have no commit provenance. Archives cannot contain links, devices or paths escaping their root. Staging is hashed again before activation; a mismatched confirmation token or changed staged content is refused.

### Scope, updates and restore

User installations live under `$ARISE_HOME/packs/<owner>/<pack>/<version>/` (`~/.arise/packs/` by default); project installations under `<repo>/.arise/packs/`. Scope flags are `--project --repo /absolute/repository`; `--repo` also selects project scope. Commit a project's `.arise/packs.lock` to share the exact resolved set. Locks are deterministic and include dependency versions. Conflicts, incompatible arise versions and dependency cycles fail explicitly.

Choose the command for the task; replace `owner/pack` with an installed id:

- `arise pack outdated`: inspect upstream versions or commits.
- `arise pack update owner/pack`: show changes and install the update.
- `arise pack verify`: compare installed contents with the selected scope's lock.
- `arise pack restore`: review and install missing locked contents, using the recorded commit and hash even if a tag moved.
- `arise pack remove owner/pack`: remove the pack, update the lock and prune orphaned implicit dependencies.

Update and restore install without prompting. Installed files are read-only and version contents are immutable through the installer. The owning user can still change file permissions; this is not tamper-proof storage. Updates remove superseded installed versions, so do not rely on them as a rollback archive. Changing contents requires a new version or explicit removal before reinstalling that version.

Restore will not overwrite an existing mismatched immutable version. To repair tampering, first stop relevant automation and preserve `packs.lock` and the affected contents. Move only that exact installed version directory to a recovery location, then restore and verify. Do not remove broad pack/home directories. `pack remove` is not a repair shortcut: it changes the lock and dependency set.

Removal refuses while another installed pack depends on the target unless `--force` is explicitly supplied. Force can leave dependents broken.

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

The manifest's JSON Schema validates config and can supply defaults. Project settings replace the user's setting for that pack. Invalid config disables that pack with diagnostics. Script processes receive `ARISE_PACK_ID`, `ARISE_PACK_VERSION`, `ARISE_PACK_DIR` and JSON `ARISE_PACK_CONFIG`.

```sh
arise pack config arise-examples/data-report --json '{"subjectPrefix":"[Reports] "}'
arise pack config arise-examples/data-report --disable
arise pack config arise-examples/data-report --enable
```

`arise/code`, `arise/github` and `arise/router` are bundled packs. Their TypeScript contributions remain individual builtin definitions. The integration owns whether a bundled pack runs; the pack owns its schema config.

| What                                                                                                               | Owner       | Written to               |
| ------------------------------------------------------------------------------------------------------------------ | ----------- | ------------------------ |
| Whether the code runs (steps, probes, webhook providers, services, channels) and whether a bundled pack is enabled | Integration | `modules.<id>.enabled`   |
| Integration options such as tokens                                                                                 | Integration | `modules.<id>.*`         |
| Bundled pack config validated by the pack schema                                                                   | Pack        | `packs.<packId>.config`  |
| Enable state of an installed (user or project) pack                                                                | Pack        | `packs.<packId>.enabled` |

`PUT /api/packs/:owner/:name/settings` and `arise pack config --enable/--disable` reject `enabled` for a bundled pack with `409`. Toggle the integration instead, for example with `arise integration enable code --scope user`, `arise integration disable code --scope user`, or `PATCH /api/integrations/:id`. This also removes a stale `packs.<packId>.enabled` from the same file. A pack entry that sets only `config` never changes whether the integration is enabled.

A legacy `packs.<packId>.enabled` on a bundled pack is still honoured for one release and reported as a conflict (`GET /api/integrations`, `arise integration list --scope user`) and as deprecated. For the project-scoped CLI forms, see [Built-in integrations in Setup](setup.md#built-in-integrations).

An installed pack never enables an integration; `requires.integrations` only declares a dependency: an unknown integration makes the pack invalid and blocks installation, an inactive one adds a warning to `pack list` and the dashboard, and `pack verify` reports it as a failure. Telegram remains a Channel and daemon client. General-purpose work is available separately in `examples/packs/general`.

## Build, test and publish

The product major version equals SDK `API_VERSION`, currently 1. Changing it requires a product major release and updated pack compatibility ranges. Packs for this release use `arise: ">=1.0 <2"`; pack versions are independent.

```sh
arise pack init ./my-pack --id acme/my-pack
arise pack validate ./my-pack
arise pack test ./my-pack
```

Run those commands from the directory where you want `my-pack` created. Init writes a skeleton locally; validation, scenarios, source inspection and publication run through daemon HTTP. CLI paths must therefore also exist on the daemon machine. Validate/tests do not require real provider credentials for fake agents, but scripts and their interpreters must be available.

A manifest for a pack containing `pipelines/hello.yaml`:

```yaml
id: acme/my-pack
version: 1.0.0
arise: ">=1.0 <2"
description: A reusable workflow
requires:
  packs: {}
  integrations: []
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

Manifest reference:

- Required `id` is lowercase `owner/name`; `version` is exact semver and `arise` is a compatibility range.
- `description` defaults to empty; `requires.packs`, `requires.sources` and `conflicts` default to `{}`; `requires.integrations`, `requires.env` and `requires.bins` default to `[]`. `requires.integrations` lists built-in integration ids such as `github` (no `owner/`); it declares a dependency and never enables the integration.
- `permissions.network` and `permissions.secrets` default to `[]`, workspace to `none` (`none|read|write`), repo to `false`. These are declarations, not restrictions.
- Optional `config` is an object JSON Schema. `exports` lists existing entry names for agents, pipelines, triggers, cron, actions, watchers, webhooks, channels, guardrails, skills, mcps and events; lists default to empty.
- A file-declared action's `requires` list is the gate for which script result fields (`facts`, `events`, `notify`, `repo`) arrive; it is not a sandbox. See [Step contract](scripts.md#step-contract).

`tests/*.yaml` holds declarative scenarios, fixtures and expected outcomes. Fake agent responses run through the real executor without contacting a provider; local HTTP stand-ins replace remote services. Scripts still execute unsandboxed, so test only trusted code.

The [four example packs](../examples/packs/README.md) contain five scenarios covering starts, webhook signatures, watcher polls, cron, approvals, outputs and fake services. In support-triage, triager references the exported mask-pii guardrail by full id: its beforeAgent script masks the prompt without changing ticket facts or adding a masking action/step.

Use a `checkpoint` in `run` to check settled state before the next action. A mismatch stops that scenario and reports the checkpoint's one-based position in `run`.

```yaml
run:
  - start: { pipeline: review }
  - checkpoint:
      quests:
        - pipeline: review
          completed: false
          steps: { approval: needs_human }
      requests:
        slack:
          - method: POST
            path: /chat.postMessage
  - decide: { quest: 1, choice: approve }
expect:
  quests:
    - { pipeline: review, completed: true }
```

A checkpoint must specify `quests`, `requests`, or both. Use `quests: []` to assert that no quests exist, or an empty request list for a service to assert that it received no requests. Each service's request list matches in order and gives the exact count from the start of the scenario, including requests seen at earlier checkpoints. Top-level `expect` still runs after the last entry; prompt and load-problem checks belong there.

### Publish

Before publication, put the pack in a Git repository, review and commit its files, and validate/test the intended version. Even a dry run requires committed pack contents. From that checkout, check publication without creating a tag:

```sh
arise pack publish ./my-pack --dry-run
```

`pack publish` without `--dry-run` validates and creates a local Git tag `v<manifest-version>` at HEAD; it never pushes or signs the tag. `--tag` selects a different tag. Publication does not run every scenario automatically. An existing tag at HEAD is accepted; one pointing elsewhere is refused.

A monorepo tag addresses every subdirectory at that commit. Validate/test all packs first, commit only the intended files, then tag once. See [sample-pack publication](../examples/packs/README.md#publish-a-new-version) for layout and commands.

## Discovery and dashboard

```sh
arise pack search triage
arise pack search triage --index https://example.com/team/packs.json --no-github
```

Replace the example index URL with your own. Discovery combines GitHub's `arise-pack` topic with custom JSON indexes (`--index`, repeatable; or comma-separated `ARISE_PACK_INDEXES`). Indexes may also be local files accessible to the daemon. Search makes discovery requests but does not install or execute packs. An index has this shape, using placeholder publication coordinates:

```json
{
  "version": 1,
  "packs": [
    {
      "id": "owner/triage",
      "description": "Support ticket triage",
      "source": "github:owner/packs/triage@v1.0.0",
      "version": "1.0.0",
      "tags": ["support"]
    }
  ]
}
```

Dashboard **Extensions** (`g x`; the old `#/integrations` and `#/packs` links redirect there) shows each built-in integration with its bundled pack, plus the installed packs with versions, origins, permissions, configuration and enable state, inspect/confirm installation, update review and verification. Updates require explicit confirmation just like CLI installation.
