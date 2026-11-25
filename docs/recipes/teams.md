# Recipe: Microsoft Teams

Start quests from Teams messages. A Power Automate Workflow posts each message to an arise webhook; the webhook starts a request, and `routes:` picks the pipeline.

```text
Teams message -> Workflow HTTP action -> POST /hooks/teams (webhook listener)
  -> verify token -> pipeline.start -> request.received (source webhook:teams)
  -> routes -> quest.routed -> quest
```

## Not supported yet

- **HMAC verification.** The classic Teams Outgoing Webhook signs requests with an HMAC in the `Authorization` header. arise cannot verify that format yet, so do not use that app. This recipe authenticates with a shared token header that the Workflow sends.
- **Replying into Teams.** arise does not post back into the Teams conversation. Rejections, quest progress and results are not sent to Teams; the Workflow only receives the HTTP status of the webhook (`202` once accepted).

## 1. Secret

Pick a long random token and store it in `~/.arise/.env` (mode `0600`), then restart the daemon:

```bash
TEAMS_HOOK_TOKEN=change-me-to-a-long-random-value
```

## 2. Webhook entry

`~/.arise/webhooks/teams.yaml`:

```yaml
description: Microsoft Teams messages
verify:
  token: { secret: TEAMS_HOOK_TOKEN, header: x-arise-token }
deliveryHeader: x-delivery-id
then:
  - uses: pipeline.start
    with:
      prompt: "{{ event.body.text }}"
      labels:
        teamsChannel: "{{ event.body.channelId }}"
      facts:
        teams.user: "{{ event.body.from }}"
```

A delivery without the right `x-arise-token` is answered `401` and starts nothing. `deliveryHeader` makes a redelivery with the same `x-delivery-id` a no-op; drop it if your Workflow cannot send one. The `then` entry does not forward the delivery body to the request, so copy what you route on into `labels` (or `facts`). Route matching reads `labels`, not `body`.

## 3. Routes

In `~/.arise/config.yaml`:

```yaml
routes:
  - id: teams-support
    match: { source: "webhook:teams", labels.teamsChannel: "19:abc" }
    pipeline: ticket-triage
  - else: reject
```

The request arrives with `source: webhook:teams` and `mode: autonomous`. Requests from other Teams channels match no route and are rejected (recorded as `request.rejected`, visible in the dashboard delivery history of the webhook as an error). To let the LLM router choose instead, route to the `router` pipeline with `with: { pipelines: [ticket-triage, docs-review], mode: "{{ event.mode }}" }`; because the request is autonomous, the router never asks questions and fails closed when it is not confident. See [Routes](../config.md#routes).

Check the file and the route before wiring Teams:

```bash
arise config validate
arise route test "printer is down" --source webhook:teams --label teamsChannel=19:abc
```

## 4. Expose the webhook listener

Teams needs a public HTTPS URL. The webhook listener (`ARISE_WEBHOOK_PORT`, default `7778`) serves only `POST /hooks/:id` and `GET /health`. `ARISE_TUNNEL=quick` starts a cloudflared quick tunnel against only this listener; or put your own HTTPS proxy in front of it. Never expose the API port (`7777`). The hook URL is `https://<public-host>/hooks/teams`.

## 5. Workflow

In Power Automate, create a Workflow with a Teams trigger such as "When a new channel message is added", then an HTTP action (this connector can require a premium licence; action names vary by tenant):

- Method: `POST`, URI: `https://<public-host>/hooks/teams`
- Headers: `Content-Type: application/json`, `x-arise-token: <the TEAMS_HOOK_TOKEN value>`, and optionally `x-delivery-id: <the message id>`
- Body: `{ "text": "<message text>", "channelId": "<channel id>", "from": "<sender name>" }` filled from the trigger's dynamic content

You can test the listener without Teams:

```bash
curl -X POST http://127.0.0.1:7778/hooks/teams \
  -H 'content-type: application/json' -H 'x-arise-token: change-me-to-a-long-random-value' \
  -d '{"text":"printer is down","channelId":"19:abc","from":"ana"}'
arise status
```

The dashboard Webhooks page shows each delivery and its outcome. The quest's detail shows "Routed by route teams-support", and the `request.received` event carries `source: webhook:teams`.
