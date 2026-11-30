import { expect, test } from "bun:test";
import { cronJob, triggerDef, watcherDef, webhookDef } from "../__tests__/automation.js";
import { triggerFromCron, triggerFromDef, triggerFromWatcher, triggerOrigin, triggersFromWebhook } from "./compile.js";

test("compiles yaml, webhook, cron and watcher then: into trigger rows", () => {
  const def = triggerDef({
    id: "vip",
    when: "custom.a",
    debounce: "30s",
    rateLimit: "20/min",
    if: "event.priority == 'urgent'",
    then: { uses: "pipeline.start", with: { pipeline: "p" } },
  });
  expect(triggerFromDef(def)).toMatchObject({ debounceMs: 30_000, rateLimit: "20/m", ifExpr: "event.priority == 'urgent'" });
  expect(triggerFromDef(triggerDef({ id: "m", when: "a", match: { priority: "high" }, then: { uses: "x" } })).ifExpr).toBe(
    '{"priority":"high"}',
  );
  expect(triggerFromDef(triggerDef({ id: "ms", when: "a", debounce: "500ms", then: { uses: "x" } })).debounceMs).toBe(500);
  const hook = webhookDef({
    id: "gh",
    events: ["github.pr.merged"],
    coalesce: { key: "{{ pr }}", window: "5s", maxWait: "20s" },
    rateLimit: "10/min",
    prompt: "Review {{ title }}",
    deliver: ["local"],
    then: [
      { uses: "agent", with: { agent: "worker" }, match: { action: "opened" } },
      { when: "stripe.payment.failed", uses: "event.emit", with: { event: "custom.x" } },
    ],
  });
  const [stage, call, named] = triggersFromWebhook(hook);
  expect(stage).toMatchObject({
    id: "webhook:gh",
    when: ["hook.gh"],
    dedupeKey: "{{ pr }}",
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
    then: { uses: "agent", with: { agent: "worker", prompt: "Review {{ title }}" }, deliver: ["local"] },
  });
  expect(named).toMatchObject({ id: "webhook:gh:1", when: ["stripe.payment.failed"], ifExpr: null });
  expect(
    triggersFromWebhook(webhookDef({ id: "d", deliverOnly: true, prompt: "x", deliver: ["local"], then: [{ uses: "agent" }] })),
  ).toEqual([]);
  expect(triggersFromWebhook(webhookDef({ id: "n" }))).toEqual([]);
  const cron = cronJob("nightly", "pipeline.start", { pipeline: "p" }, { schedule: "0 1 * * *" });
  expect(triggerFromCron(cron).id).toBe("cron:nightly");
  const watcher = watcherDef({
    id: "tickets",
    run: "w.py",
    emits: ["zendesk.ticket.updated"],
    then: { uses: "event.emit", with: { event: "custom.a" } },
  });
  expect(triggerFromWatcher(watcher)?.id).toBe("watcher:tickets");
});

test("classifies trigger sources into origins and owners", () => {
  expect(triggerOrigin("yaml")).toEqual({ origin: "managed", owner: null });
  expect(triggerOrigin("cron:nightly")).toEqual({ origin: "cron", owner: "nightly" });
  expect(triggerOrigin("webhook:gh")).toEqual({ origin: "webhook", owner: "gh" });
  expect(triggerOrigin("watcher:ci")).toEqual({ origin: "watcher", owner: "ci" });
  expect(triggerOrigin("wait:tok")).toEqual({ origin: "wait", owner: "tok" });
  expect(triggerOrigin("mystery")).toEqual({ origin: "other", owner: null });
});
