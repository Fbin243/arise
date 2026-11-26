# arise sample packs

Four local sample packs demonstrate different extension surfaces. Each directory contains `arise-pack.yaml`, definitions, a README and `tests/` scenarios:

- [general](general/README.md), id `arise-examples/general`: one OpenCode agent for general work.
- [data-report](data-report/README.md), id `arise-examples/data-report`: cron, mapped file actions, an LLM summary and HTTP email delivery.
- [research](research/README.md), id `arise-examples/research`: feed watcher, external ACP agent, child quests and synthesis.
- [support-triage](support-triage/README.md), id `arise-examples/support-triage`: signed webhook, prompt guardrail, classification, approval and Slack delivery.

All four manifests are version `1.0.2`, compatible with `arise: ">=1.0 <2"`. The commands below use the copies in this checkout; they do not require or assert an externally published sample repository.

## Install

Start the [daemon and CLI](../../docs/setup.md#start-the-daemon-and-open-the-dashboard). The examples below run from the **arise repository root**, not this directory. The daemon must be able to read the checkout.

Test a trusted sample before activating it:

```sh
arise pack validate ./examples/packs/general
arise pack test ./examples/packs/general
arise pack add ./examples/packs/general
arise pack list
arise pack verify
```

Substitute `data-report`, `research` or `support-triage` for general to test another pack. Their five YAML scenarios use fake agents and local HTTP stand-ins, not real model providers or external delivery services. Python-based samples need Python 3. Scripts are still unsandboxed, so test only reviewed code.

Before a live install, complete that pack's prerequisites; installation activates its enabled cron, hooks and triggers. `pack add` shows scripts, permissions, secrets and binaries and asks for confirmation. Noninteractive `--yes` explicitly approves that trust request.

For general and builtin agents, configure an available default `model`. Config `agents.<id>.model` overrides an agent's file model, which overrides the global model. The other three samples have file models using `openai/...` and need [LLM provider configuration](../../docs/setup.md#llm-providers), not just an API key. Research also needs its ACP executable.

Installed entries are reachable by full `owner/pack:entry` ids, or short name when unambiguous. Install/verify success does not prove registry or runtime readiness: inspect reload warnings and fix missing models or integration credentials before running the affected workflow. See [Packs](../../docs/packs.md) for scope, locks and trust.

## Publish a new version

This is a maintainer task, not part of trying the samples. Copy all four pack directories into the root of a **separate repository you control**, along with its README. Update their manifests to the intended release version. A daemon must be running; fake-agent scenarios do not require paid provider credentials.

From that publication checkout, validate and test every pack:

```sh
arise pack validate support-triage
arise pack validate data-report
arise pack validate research
arise pack validate general
arise pack test support-triage
arise pack test data-report
arise pack test research
arise pack test general
```

Review and commit only the intended pack files in that Git repository. Even a publication dry run requires committed pack contents. Check publication without creating a tag:

```sh
arise pack publish support-triage --dry-run
```

Then `arise pack publish support-triage` validates that pack and creates one local repository-wide `v<manifest-version>` tag at HEAD. It never pushes. One monorepo tag addresses all four subdirectories; do not publish separate tags for the same version.

Push your reviewed commit and tag through your repository's release process. After publishing, install with `github:<owner>/<repository>/support-triage@v<version>`, substituting actual coordinates; a local Git equivalent is `git+file:///absolute/publication-checkout@v<version>#support-triage`. Those paths assume the separate root-level layout above. This arise checkout instead has `examples/packs/` and does not acquire a sample-pack tag from these instructions.
