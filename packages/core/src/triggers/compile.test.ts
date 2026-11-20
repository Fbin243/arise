import { expect, test } from "bun:test";
import { CronSchema, WebhookSchema } from "../registry/automation-schemas.js";
import { triggerFromCron, triggerFromDef, triggerFromWatcher, triggersFromWebhook } from "./compile.js";
import { TriggerSchema, WatcherFileSchema } from "./schema.js";

test("compiles yaml, webhook, cron and watcher then: into trigger rows", () => {
  const def = TriggerSchema.parse({
    id: "vip",
    when: "custom.a",
    debounce: "30s",
    then: { uses: "pipeline.start", with: { pipeline: "p" } },
  });
  expect(triggerFromDef(def).debounceMs).toBe(30_000);
  const hook = WebhookSchema.parse({
    id: "gh",
    events: ["github.pr.merged"],
    coalesce: { key: "{{pr}}", windowSec: 5, maxWaitSec: 20 },
    rateLimitPerMin: 10,
    prompt: "Review {title}",
    deliver: ["local"],
    then: [{ uses: "agent", with: { agent: "worker" }, filter: { action: "opened" } }],
  });
  const [stage, call] = triggersFromWebhook(hook);
  expect(stage).toMatchObject({
    id: "webhook:gh",
    when: ["hook.gh"],
    dedupeKey: "{{pr}}",
    debounceMs: 5000,
    maxWaitMs: 20_000,
    rateLimit: "10/m",
    filterScript: null,
    then: { stage: "webhook" },
  });
  expect(call).toMatchObject({
    id: "webhook:gh:0",
    when: ["hook.gh.ready"],
    ifExpr: '{"action":"opened"}',
    dedupeKey: null,
    debounceMs: null,
    then: { uses: "agent", with: { agent: "worker", prompt: "Review {title}" }, deliver: ["local"] },
  });
  expect(
    triggersFromWebhook(WebhookSchema.parse({ id: "d", deliverOnly: true, prompt: "x", deliver: ["local"], then: [{ uses: "agent" }] })),
  ).toEqual([]);
  expect(triggersFromWebhook(WebhookSchema.parse({ id: "n" }))).toEqual([]);
  const cron = CronSchema.parse({ id: "nightly", schedule: "0 1 * * *", then: { uses: "pipeline.start", with: { pipeline: "p" } } });
  expect(triggerFromCron(cron).id).toBe("cron:nightly");
  const watcher = WatcherFileSchema.parse({
    id: "tickets",
    run: "w.py",
    emits: ["zendesk.ticket.updated"],
    then: { uses: "event.emit", with: { event: "custom.a" } },
  });
  expect(triggerFromWatcher(watcher)?.id).toBe("watcher:tickets");
});
