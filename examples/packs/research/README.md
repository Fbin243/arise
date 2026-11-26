# Multi-agent research

A watcher polls a JSON feed. New items start a research quest that fans out one child quest per topic; when the research quest completes a trigger starts the synthesis pipeline.

## Prerequisites

- A running [daemon and CLI](../../../docs/setup.md#start-the-daemon-and-open-the-dashboard), plus Python 3.
- An executable called `research-agent` on the daemon's `PATH` that speaks ACP. This sample declares that runtime; it does not supply a production research agent.
- [LLM provider setup](../../../docs/setup.md#llm-providers) for the editor and synthesizer's `openai/...` models. An API key alone does not configure the provider; supply actual pricing if you rely on monetary caps.
- A reachable JSON feed containing `{"items":[{"id":"unique-item-id","title":"Topic to research"}]}`. Use stable unique ids; the watcher remembers seen ids.

Set `RESEARCH_AGENT_KEY` and `OPENAI_API_KEY` in the daemon environment or `$ARISE_HOME/.env` (default `~/.arise/.env`, mode `0600`). The completion filter calls the authenticated daemon API: it uses `ARISE_API_URL` or localhost `ARISE_PORT`, and `ARISE_API_TOKEN` or the home's token file. Set matching connection values for nondefault ports; do not log the token.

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

The `feed-research.yaml` scenario uses fake agents and a local feed. It does not test your production ACP executable or provider. Contributor coverage with an ACP stand-in is in `tests/packs-research.test.ts` at the repository root.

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
| `pipelines/research-topic.yaml`                      | `researcher` (external ACP agent) then `editor` (llm, typed `outputs`). No repository: agents run in a scratch folder.  |
| `runtimes/research-agent.yaml`                       | Declares the ACP runtime (`command`, `args`, `env`). Install a command called `research-agent` that speaks ACP.         |
| `triggers/synthesize.yaml` + `research-completed.py` | `when: quest.completed`; the filter script reads the quest from the daemon API and stays silent for other pipelines.    |
| `pipelines/synthesis.yaml`                           | One agent combines the summaries and delivers the briefing.                                                             |

Agent `runtime: research-agent` selects the declared runtime id; `protocol: acp` belongs to its runtime definition. There is no universal runtime named `acp`. See [Watchers](../../../docs/scripts.md#watchers) for instance state, TTL and session bindings.
