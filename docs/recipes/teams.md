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

## Prerequisites

- A running [daemon and CLI](../setup.md#start-the-daemon-and-open-the-dashboard), with access to its home (`$ARISE_HOME`, default `~/.arise/`).
- An installed, enabled target pipeline and its runtime, model, credentials and services. The `ticket-triage` and `docs-review` names below are examples, not bundled defaults. If using [support-triage](../../examples/packs/support-triage/README.md), configure its LLM provider and Slack delivery dependencies first, or substitute your own enabled pipeline.
- Permission to create a Teams-triggered Power Automate Workflow and use an HTTP action in your tenant.
- A public HTTPS proxy for the **webhook listener only**, or `cloudflared` on the daemon's `PATH` for a quick tunnel.
- Python 3 only if using the optional local test below. Any target pipeline scripts need their own interpreters.

## 1. Secret

Pick a long random token and add this entry to `$ARISE_HOME/.env`, keeping mode `0600`. Replace the placeholder with your token; do not commit or print it:

```text
TEAMS_HOOK_TOKEN=change-me-to-a-long-random-value
```

Restart after saving the secret and both configuration files below.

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

A delivery without the right `x-arise-token` is answered `401` and starts nothing. `deliveryHeader` makes a redelivery with the same `x-delivery-id` a no-op; omit it if your Workflow cannot send one. This `then` entry does not forward the delivery body to the request: it deliberately copies the channel id into labels and the sender into facts. The route below therefore matches labels, not webhook body fields.

## 3. Routes

Merge this into `$ARISE_HOME/config.yaml`, preserving other settings and intended routes. Replace the channel id and pipeline name with your own:

```yaml
routes:
  - id: teams-support
    match: { source: "webhook:teams", labels.teamsChannel: "19:abc" }
    pipeline: ticket-triage
  - else: reject
```

The request arrives with `source: webhook:teams` and defaults to `mode: autonomous`. In this route list, messages from other channels are rejected, recorded as `request.rejected` and visible as errors in webhook delivery history. If you preserve other matching routes, they may handle those messages instead.

To let the LLM router choose instead, use pipeline `router` with `with: { pipelines: [ticket-triage, docs-review], mode: "{{ event.mode }}" }`, substituting enabled pipeline ids. Passing autonomous mode prevents questions and fails closed when clarification is needed. See [Routes](../config.md#routes).

Restart the daemon after saving the files so disk edits and secrets are loaded. Check validation and route selection before wiring Teams:

```bash
arise config validate
arise route test "printer is down" --source webhook:teams --label teamsChannel=19:abc
```

Resolve problems affecting the target workflow. The route test should select your pipeline with rule `teams-support`; it creates no quest. Route/filter scripts, if configured, still run. Use [model setup](../setup.md#connect-a-provider-and-choose-a-model) for missing model credentials and the target pipeline's README for its other dependencies.

## 4. Expose the webhook listener

Teams needs a public HTTPS URL. The webhook listener serves only `POST /hooks/:id` and `GET /health`. Its port is `ARISE_WEBHOOK_PORT`, defaulting to `ARISE_PORT + 1` (`7778` for the default API port).

Set `ARISE_TUNNEL=quick` in the daemon process environment before starting it to create a cloudflared quick tunnel against only that listener. The random tunnel hostname is added to its Host allowlist automatically.

For your own proxy, set its public hostname in the daemon process's `ARISE_ALLOWED_HOSTS` before restarting. This boot setting is not loaded from the home `.env`; see [Credentials and listeners](../setup.md#credentials-and-listeners). Never expose the main API port (`7777` by default), even to make callbacks easier. The hook URL is `https://<public-host>/hooks/teams`.

## 5. Workflow

In Power Automate, create a Workflow with a Teams trigger such as "When a new channel message is added", then an HTTP action (this connector can require a premium licence; action names vary by tenant):

- Method: `POST`, URI: `https://<public-host>/hooks/teams`
- Headers: `Content-Type: application/json`, `x-arise-token: <the TEAMS_HOOK_TOKEN value>`, and optionally `x-delivery-id: <the message id>`
- Body: `{ "text": "<message text>", "channelId": "<channel id>", "from": "<sender name>" }` filled from the trigger's dynamic content

### Test locally before enabling the Workflow

On the daemon machine, run the following with Python 3. Paste your token at the hidden prompt; it is not placed in shell history or printed:

```bash
python3 - <<'PY'
import getpass
import json
import os
import urllib.request

port = os.environ.get("ARISE_WEBHOOK_PORT") or str(int(os.environ.get("ARISE_PORT", "7777")) + 1)
body = {"text": "printer is down", "channelId": "19:abc", "from": "ana"}
request = urllib.request.Request(
    "http://127.0.0.1:" + port + "/hooks/teams",
    data=json.dumps(body).encode(),
    headers={"Content-Type": "application/json", "x-arise-token": getpass.getpass("Teams hook token: ")},
)
with urllib.request.urlopen(request, timeout=10) as response:
    print(response.status, response.read().decode())
PY
arise status
```

Replace `19:abc` if you changed the matching channel id. This test can start real target work; use a test pipeline or approve its effects first. Expect `202 accepted` for admitted work, not completed work. A wrong token produces `401` and starts nothing.

Then enable the Workflow and send one test Teams message. Inspect the dashboard Webhooks delivery history for the eventual outcome, and the quest detail for "Routed by route teams-support". The request event carries `source: webhook:teams`. A `202` followed by an error commonly means routing or pipeline prerequisites failed after admission; Teams receives no later progress or result.
