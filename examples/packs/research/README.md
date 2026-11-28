# Multi-agent research

A watcher polls a JSON feed. New items start a research quest that fans out one child quest per topic; when the research quest completes a trigger starts the synthesis pipeline.

## Prerequisites

- A running [daemon and CLI](../../../docs/setup.md#start-the-daemon-and-open-the-dashboard), plus Python 3.
- [OpenCode setup](../../../docs/setup.md#opencode-runtime) with access to each configured model. Replace the sample `research-agent/deep` name with an available model.
- A reachable JSON feed containing `{"items":[{"id":"unique-item-id","title":"Topic to research"}]}`. Use stable unique ids; the watcher remembers seen ids.

Authenticate providers through OpenCode. The completion filter calls the authenticated daemon API: it uses `ARISE_API_URL` or localhost `ARISE_PORT`, and `ARISE_API_TOKEN` or the home's token file. Set matching connection values for nondefault ports; do not log the token.

Restart after configuration or secret file edits. To bound researcher concurrency, merge this into your own config:

```yaml
limits:
  semaphores:
    model:
      research-agent/deep: 2
```

## Test and install

From the arise repository root:

```sh
arise pack validate ./examples/packs/research
arise pack test ./examples/packs/research
arise pack add ./examples/packs/research
```

The `feed-research.yaml` scenario uses fake agents and a local feed. It does not test a real model provider. Contributor coverage with a scripted runtime is in `tests/packs-research.test.ts` at the repository root.

## Start and stop a watch

Replace the URL with your actual feed, not a fictional public news service:

```sh
arise watch add research.feed --param url=https://your-feed-host/feed.json
arise watch ls --all
```

Capture the returned watch id. Use `arise watch runs <id>` to inspect polls and `arise status` to find research/synthesis quests. The first poll starts work for all unseen items; another unchanged poll starts nothing. Newly seen ids start another research quest. This template polls each minute and expires after seven days unless overridden.

Stop it when no longer needed with `arise watch rm <id>`. Full template id is `arise-examples/research:research.feed` when the short name is ambiguous. Research and child agents run without a repository in scratch workspaces; the synthesis delivers the briefing locally.

## Components

| Piece                                                | Role                                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `watchers/research.feed.yaml` + `feed-watch.py`      | Remembers the ids it has seen in `state`, emits `custom.research.topics` for new ones, `then: pipeline.start research`. |
| `pipelines/research.yaml`                            | `map` over `facts.topics` with `pipeline.call research-topic`; keeps the summaries as facts.                            |
| `pipelines/research-topic.yaml`                      | OpenCode `researcher` then `editor` with typed `outputs`. No repository: agents run in a scratch folder.                |
| `triggers/synthesize.yaml` + `research-completed.py` | `when: quest.completed`; the filter script reads the quest from the daemon API and stays silent for other pipelines.    |
| `pipelines/synthesis.yaml`                           | One agent combines the summaries and delivers the briefing.                                                             |

All sample agents use `runtime: opencode`. See [Watchers](../../../docs/scripts.md#watchers) for instance state, TTL and session bindings.
