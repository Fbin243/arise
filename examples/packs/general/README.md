# General work

A single-agent pipeline for research, writing, analysis and small changes that do not need a specialised pipeline. The agent has workspace **write** access; a read-only task description is not a filesystem sandbox.

## Prerequisites

Install the [shared managed OpenCode runtime](../../../docs/setup.md#opencode-runtime), start the [daemon](../../../docs/setup.md#start-the-daemon-and-open-the-dashboard) and complete [provider/model setup](../../../docs/setup.md#connect-a-provider-and-choose-a-model). The agent defaults to the OpenCode runtime and has no hardcoded model or display name; it inherits `model` from your user/project config unless overridden per agent.

## Test and install

From the arise repository root:

```sh
arise pack validate ./examples/packs/general
arise pack test ./examples/packs/general
arise pack add ./examples/packs/general
```

The `general-work.yaml` scenario uses a fake agent; it does not test your actual provider or require OpenCode. Review the trust prompt before installing, and inspect any reload warnings.

## Run

Run from outside a Git repository for repository-free work, or select a trusted managed repository with `--repo /absolute/project`:

```sh
arise quest "Summarise the documentation" --pipeline general
arise status
```

Use the accepted id with `arise show <id>` or the dashboard. The pipeline asks the agent to write produced documents as Markdown in its workdir and return a short summary. If you need to retain repository-free output files, set `workspace.keep: true` before the run; scratch workdirs are otherwise cleaned up.

To offer general through the builtin router, merge it into the intended route's allowlist:

```yaml
routes:
  - pipeline: router
    with:
      pipelines: [general]
      mode: "{{ event.mode }}"
  - else: reject
```

Preserve any other pipelines/routes you want to serve, then restart after disk edits. These `with` values become the quest's `route.with` fact. There is no implicit general fallback. See [Routes](../../../docs/config.md#routes).
