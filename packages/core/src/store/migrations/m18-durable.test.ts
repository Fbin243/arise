import { expect, test } from "bun:test";
import { DURABLE_SQL } from "./m18-durable.js";

test("durable sql creates jobs, subscriptions, triggers and semaphore tables", () => {
  expect(DURABLE_SQL).toContain("CREATE TABLE jobs");
  expect(DURABLE_SQL).toContain("CREATE TABLE subscriptions");
  expect(DURABLE_SQL).toContain("CREATE TABLE triggers");
  expect(DURABLE_SQL).toContain("CREATE TABLE trigger_runs");
  expect(DURABLE_SQL).toContain("CREATE TABLE semaphore_holds");
  expect(DURABLE_SQL).toContain("published_at");
  expect(DURABLE_SQL).toContain("UNIQUE (trigger_id, dedupe_key)");
});
