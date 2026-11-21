import { expect, test } from "bun:test";
import type {
  JobsTable,
  SemaphoreHoldsTable,
  SubscriptionsTable,
  TriggerRunsTable,
  TriggerWhenTable,
  TriggersTable,
} from "./durable-tables.js";

test("durable table shapes include lease, cursor and unique run keys", () => {
  const job: JobsTable = {
    id: "j",
    kind: "quest.run",
    payload: "{}",
    run_at: 1,
    lease_owner: null,
    lease_until: null,
    attempts: 0,
    dedupe_key: "k",
    next_run_at: null,
    next_payload: null,
    failed: 0,
    last_error: null,
  };
  const sub: SubscriptionsTable = {
    id: "s",
    quest_id: "q",
    step_id: "w",
    event_name: "custom.a",
    correlation_key: null,
    match_expr: "{}",
    cursor: 0,
  };
  const trigger: TriggersTable = {
    wait_token: null,
    id: "t",
    source: "yaml",
    when_json: "[]",
    if_expr: null,
    filter_script: null,
    dedupe_key: null,
    debounce_ms: null,
    max_wait_ms: null,
    rate_limit: null,
    concurrency: 1,
    then_json: "{}",
  };
  const when: TriggerWhenTable = { trigger_id: "t", event_name: "custom.a" };
  const run: TriggerRunsTable = { trigger_id: "t", event_id: "e", dedupe_key: "d", status: "done", at: 1 };
  const hold: SemaphoreHoldsTable = { id: "h", key: "global", holder: "q", until: null };
  expect(job.kind).toBe("quest.run");
  expect(sub.cursor).toBe(0);
  expect(trigger.concurrency).toBe(1);
  expect(when.event_name).toBe("custom.a");
  expect(run.status).toBe("done");
  expect(hold.key).toBe("global");
});
