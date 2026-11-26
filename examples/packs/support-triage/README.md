# Support ticket triage

A signed helpdesk webhook starts a repository-free pipeline that classifies a ticket and drafts a reply with an LLM. Routine drafts are posted to Slack; high-priority drafts wait for human approval first. **This pack does not send replies through a helpdesk API.**

## Prerequisites

- A running [daemon and CLI](../../../docs/setup.md#start-the-daemon-and-open-the-dashboard), plus Python 3 on the daemon's `PATH`.
- [LLM provider setup](../../../docs/setup.md#llm-providers) for `openai/...`, including the API-key variable and actual pricing if you rely on cost caps.
- A helpdesk sender using the sample [payload and HMAC format](tests/routine-ticket.yaml).
- Slack bot/channel access and a `SLACK_API_URL` that supports `/chat.postMessage` with bearer authentication.

Set `HELPDESK_WEBHOOK_SECRET`, `SLACK_API_URL`, `SLACK_BOT_TOKEN`, `SLACK_CHANNEL` and `OPENAI_API_KEY` in the daemon environment or `$ARISE_HOME/.env` (default `~/.arise/.env`, mode `0600`), then restart. Do not commit secret values.

## Test and install

From the arise repository root:

```sh
arise pack validate ./examples/packs/support-triage
arise pack test ./examples/packs/support-triage
arise pack add ./examples/packs/support-triage
```

The `routine-ticket.yaml` and `high-priority.yaml` scenarios use fake agents and a local Slack stand-in; no real helpdesk or model provider is contacted. They check prompt masking, routing and approval/delivery behavior, not live credentials.

Installation activates the hook and trigger. After reviewing its scripts and configuring services, send one test ticket to the **webhook listener**, `/hooks/helpdesk`. Inspect dashboard delivery history, the accepted quest and Slack messages. A `202` only means admitted work; inspect eventual completion or failure. See [Webhook ingress](../../../docs/api.md#webhook-ingress) before exposing the listener.

## Slack approvals and data handling

Each approval button's `value` is a complete decide signal, for example `{"kind":"decide","choice":"approve","quest":"<id>"}`. A relay must verify Slack interactivity requests, extract that value and authenticate its call to `POST /api/quests/<id>/signal`. No relay is included. Keep the daemon API private; do not expose it publicly to make buttons work. You can also decide through the dashboard.

Pack config `mention` prefixes approval requests. The exported mask-pii guardrail modifies the agent prompt to mask email addresses and phone numbers; **ticket facts remain unchanged**. It is not complete data redaction and does not remove original data from storage. There is no masking pipeline step or action.

## Components

| Piece                                           | Role                                                                                                                    |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `webhooks/helpdesk.yaml` + `helpdesk-parser.py` | Verifies the HMAC signature and turns a `ticket.created` payload into `custom.helpdesk.ticket.created`.                 |
| `triggers/ticket-created.yaml`                  | `if` skips spam, `dedupeKey` starts one quest per ticket, `then` runs `pipeline.start`.                                 |
| `guardrails/mask-pii.yaml` + `mask-pii.py`      | `beforeAgent` modifies the prompt to mask email addresses and phone numbers, attached to `triager` by its full pack id. |
| `agents/triager.yaml`                           | `runtime: llm`; the `classify` step declares `outputs`, so the answer is a typed object.                                |
| `pipelines/ticket-triage.yaml`                  | `when` branches on `steps.classify.outputs.priority`; `approval` waits for a human.                                     |
| `channels/slack.yaml` + `slack-send.py`         | Posts the message. Approval requests carry Approve and Reject buttons.                                                  |

Contributor regression coverage is in `tests/packs-support-triage.test.ts` at the arise repository root. It checks the installed guardrail and both Slack paths; it does not imply a helpdesk reply integration exists.
