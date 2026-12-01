---

name: arise-automation
description: Configure and diagnose Arise routes, triggers, cron, webhooks, watches and outbound channels. Use for schedules and timezones, authenticated event ingress, watcher TTL or delivery verification.
compatibility: Arise API 1, config 1, protocol 2; capability-gated administrative workflows.
---

# Arise automation

## Prerequisites

Read the [automation reference](references/automation.md). Inspect `arise version`, CLI help, MCP schemas and existing definitions/origins. Ask source, cadence/timezone, dedupe, failure behavior, delivery target, maximum lifetime and authority.

## Procedure

1. Choose manual submission, route, managed trigger, cron or webhook. Separate request routing from event fanout. Do not edit compiled triggers as managed files.
2. Define cron with an explicit IANA timezone, bounded overlap/catch-up policy and initially disabled schedule. Disabling does not prevent a manual run.
3. For webhooks configure verification before exposure. Use the separate ingress listener; never proxy the API listener publicly. Distinguish payload match paths from template event roots.
4. For watches distinguish template from instance. Inspect template parameters, select positive TTL/cadence, bind quest or session (not both), and review delivery targets. State reset loses dedupe/progress.
5. For outbound delivery define send-only channels and explicit events/targets. A channel registry file is not the live target inventory.
6. Present exact scope/configuration and external effects, then ask before saving/enabling. Use registry save for cron/webhooks/channels/triggers, settings operations for routes and constrained definition authoring for watcher templates. Confirm the installed named operation and fields first; if absent, report unavailable rather than use a generic HTTP workaround.
7. Obtain execution consent for preview, webhook/script/guardrail tests, cron/watch runs or MCP probes. Validate first; observe actual history/results after authorized execution.

## Exact mappings

- `arise cron list`, `arise cron history <id>`: operational reads; `arise cron run <id>` executes, even disabled. `arise cron enable <id>` and `arise cron disable <id>` mutate writable entries.
- `arise watch watchers`, `arise watch ls --all`, `arise watch runs <id>` read templates/instances/history.
- `arise watch add <watcher> --param target=example --every 1m --ttl 120`, `arise watch run <id>`, `arise watch reset <id>`, `arise watch rm <id>` mutate or execute, only after consent.
- `arise route test "<text>" --source cli --json` previews selection while route/filter scripts execute.
- MCP `arise_registry_get/save` accepts kind cron/webhooks/channels/triggers. `arise_registry_test` accepts a kind-specific input object; custom webhook parser tests cannot prove ingress signatures.
- Compiled-trigger/channel-target/result views and webhook histories/tests need an advertised named tool/command; if absent, report unavailable and use the dashboard where supported, not invented CLI/MCP names.

## Safety

No automatic enablement, installs, approvals, public tunnels or provider spend. Never include secret values; use configured names/private input. Scheduling and delivery are external effects. Test endpoints bypassing ingress checks do not authorize production exposure.

## Verification

Check effective origin and validation, explicit timezone, instance TTL/binding, bounded history and actual delivery outcome. An accepted webhook is asynchronous; a passing parser test does not prove delivery or authentication. Disclose unavailable observations.

## Recovery

Stop only the exact owned watch/schedule before changing state. Preserve evidence and script state before reset/replay. Investigate duplicate effects and rejected starts instead of rerunning blindly; global STOP is work control, not process shutdown.
