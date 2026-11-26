# Periodic data report

A cron job starts a repository-free pipeline at **07:30 UTC** each day. A Python file action fetches regional totals, an LLM agent summarises them and an HTTP email service sends the summary.

## Prerequisites

- A running [daemon and CLI](../../../docs/setup.md#start-the-daemon-and-open-the-dashboard), with Python 3 on the daemon's `PATH`.
- [LLM provider setup](../../../docs/setup.md#llm-providers) for `openai/...`, including `llm.providers.openai.apiKey: OPENAI_API_KEY`. Set actual pricing if monetary caps must account for these runs.
- `REPORT_API_URL`: a service implementing `GET /orders?region=<region>&days=<days>` and returning `{"rows":[{"amount":10.5}]}`.
- `EMAIL_API_URL`: a service implementing `POST /send` with bearer authentication and JSON `{to, subject, text, kind}`. This is a sample API contract, not an adapter for every email provider.

Set `REPORT_API_URL`, `EMAIL_API_URL`, `EMAIL_API_KEY`, `REPORT_RECIPIENTS` (comma-separated addresses) and `OPENAI_API_KEY` in the daemon environment or `$ARISE_HOME/.env` (default `~/.arise/.env`, mode `0600`). Keep provider configuration in your own `config.yaml`; restart after file/secret changes.

## Test, install and run

From the arise repository root, test trusted scripts against fake agents and local service fixtures first:

```sh
arise pack validate ./examples/packs/data-report
arise pack test ./examples/packs/data-report
```

The `daily-report.yaml` scenario checks mapped fetch outputs and email requests without contacting a real provider or mail service. It does not verify your live endpoints.

After configuring the prerequisites and approving real report/email effects:

```sh
arise pack add ./examples/packs/data-report
arise cron list
arise cron run daily-report
arise cron history daily-report
arise status
```

Installation activates the schedule. The manual run starts the sales-report quest; inspect its steps and final email delivery rather than treating cron admission as completion. Use the full id `arise-examples/data-report:daily-report` if the short cron name is ambiguous.

To disable future automation from this pack, use `arise pack config arise-examples/data-report --disable`; `--enable` enables it again. This does not cancel a quest already executing. Individual installed cron entries cannot be toggled through `arise cron disable`; a separate user/project override is needed to change just that entry.

Pack config `subjectPrefix` prefixes the email subject; the sender reads it from `ARISE_PACK_CONFIG`. For example:

```sh
arise pack config arise-examples/data-report --json '{"subjectPrefix":"[Reports] "}'
```

## Components

| Piece                                           | Role                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `cron/daily-report.yaml`                        | `daily at 07:30` in UTC; `then: pipeline.start` with regions as facts.                                 |
| `actions/report.fetch.yaml` + `report-fetch.py` | A file action: JSON Schema for `with` and `outputs`, `parallelSafe`.                                   |
| `pipelines/sales-report.yaml`                   | `map` runs the action once per region, at most two at a time; then `agent` summarises; `channel.send`. |
| `agents/analyst.yaml`                           | `runtime: llm`.                                                                                        |
| `channels/email.yaml` + `email-send.py`         | Sends the message through an HTTP mail API.                                                            |

The fetch action reads its `with` options under stdin `params`, not the generic script step's `input`. See [file-declared actions](../../../docs/scripts.md#file-declared-actions). Contributor regression coverage is in `tests/packs-data-report.test.ts` at the arise repository root.
