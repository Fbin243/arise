# Support ticket triage

A helpdesk webhook starts a repo-less pipeline that classifies the ticket with an LLM, replies on its own to routine tickets and asks a human on Slack before replying to high priority ones.

| Piece                                           | Role                                                                                                    |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `webhooks/helpdesk.yaml` + `helpdesk-parser.py` | Verifies the HMAC signature and turns a `ticket.created` payload into `custom.helpdesk.ticket.created`. |
| `triggers/ticket-created.yaml`                  | `if` skips spam, `dedupeKey` starts one quest per ticket, `then` runs `pipeline.start`.                 |
| `guardrails/mask-pii.yaml` + `mask-pii.py`      | `beforeAgent`: masks email addresses and phone numbers in the prompt (attached to the `triager` agent). |
| `agents/triager.yaml`                           | `runtime: llm`; the `classify` step declares `outputs`, so the answer is a typed object.                |
| `pipelines/ticket-triage.yaml`                  | `when` branches on `steps.classify.outputs.priority`; `approval` waits for a human.                     |
| `channels/slack.yaml` + `slack-send.py`         | Posts the message. Approval requests carry Approve and Reject buttons.                                  |

Each button's `value` is a complete `decide` signal (`{"kind":"decide","choice":"approve","quest":"<id>"}`). Point the Slack interactivity request at a small relay that posts that value to `POST /api/quests/<id>/signal` on the daemon.

Set `HELPDESK_WEBHOOK_SECRET`, `SLACK_API_URL`, `SLACK_BOT_TOKEN`, `SLACK_CHANNEL` and `OPENAI_API_KEY` in `~/.arise/.env`.

The end-to-end test is `tests/examples-support-triage.test.ts` (fake llm runtime, local HTTP for the webhook and for the Slack API).
