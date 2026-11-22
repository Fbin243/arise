# Multi-agent research

A watcher polls a JSON feed. New items start a research quest that fans out one child quest per topic; when the research quest completes a trigger starts the synthesis pipeline.

| Piece                                                | Role                                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `watchers/research.feed.yaml` + `feed-watch.py`      | Remembers the ids it has seen in `state`, emits `custom.research.topics` for new ones, `then: pipeline.start research`. |
| `pipelines/research.yaml`                            | `map` over `facts.topics` with `pipeline.call research-topic`; keeps the summaries as facts.                            |
| `pipelines/research-topic.yaml`                      | `researcher` (external ACP agent) then `editor` (llm, typed `outputs`). No repository: agents run in a scratch folder.  |
| `runtimes/research-agent.yaml`                       | Declares the ACP runtime (`command`, `args`, `env`). Install a command called `research-agent` that speaks ACP.         |
| `config.yaml`                                        | `limits.semaphores.model` allows two concurrent runs of the researcher model.                                           |
| `triggers/synthesize.yaml` + `research-completed.py` | `when: quest.completed`; the filter script reads the quest from the daemon API and stays silent for other pipelines.    |
| `pipelines/synthesis.yaml`                           | One agent combines the summaries and delivers the briefing.                                                             |

Start the watch with `arise watch add research.feed --param url=https://news.example.com/feed.json`. Set `RESEARCH_AGENT_KEY` and `OPENAI_API_KEY` in `~/.arise/.env`; `ARISE_PORT` (or `ARISE_API_URL`) tells the filter script where the daemon listens.

The end-to-end test is `tests/examples-research.test.ts` (an ACP stand-in process behind the declared runtime, fake llm runtime, local HTTP for the feed).
