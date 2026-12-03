import { expect, it } from "bun:test";
import { Store } from "@arise/core";
import { type eventsFromSnapshot, observeSnapshots } from "../packages/builtins/src/github/events.js";
import { createFakeGithub } from "./harness.js";

it("does not publish an unchanged failed commit status while an identified failed run is retrying", () => {
  const store = new Store();
  const completionEvents = ["github.checks.completed", "github.ci.finished"];
  const legacy = { name: "legacy", state: "failure" as const };
  const run = { name: "test", id: 41, state: "failure" as const, completedAt: "2026-12-03T10:00:00Z" };
  const failed = { ...createFakeGithub().pr, ciState: "failure" as const, checks: [legacy, run] };
  const write = (events: ReturnType<typeof eventsFromSnapshot>) =>
    events.map((event) => store.addEvent({ ...event, source: "webhook" }, event.keyLabel));
  const observe = observeSnapshots();
  const initial = observe("o/p", failed, false);
  expect(write(initial.events).map((event) => event?.name)).toEqual(completionEvents);

  const retry = { ...run, id: 42, state: "pending" as const, completedAt: null };
  const pending = { ...failed, checks: [legacy, retry] };
  const eventKeys = (name: string, prefix: string, labels?: readonly string[]) => store.eventKeys(name, prefix, labels);
  expect(write(observeSnapshots()("o/p", pending, false, { eventKeys }).events)).toEqual([]);
  expect(observe("o/p", pending, false).events).toEqual([]);
  expect(observeSnapshots()("o/p", pending, false, { saved: initial.state }).events).toEqual([]);

  const unrelated = { ...pending, checks: [legacy, { ...retry, name: "lint" }] };
  const legacyPending = { ...pending, checks: [legacy, { name: run.name, state: retry.state }] };
  expect(observeSnapshots()("o/p", unrelated, false, { eventKeys }).events.map((event) => event.key)).toEqual([
    "o/p#1@sha1:checks:failure",
    "o/p#1@sha1:failure",
  ]);
  expect(observeSnapshots()("o/p", legacyPending, false, { eventKeys }).events).toHaveLength(2);

  const finished = { ...failed, checks: [legacy, { ...run, id: retry.id, completedAt: "2026-12-03T10:01:00Z" }] };
  expect(write(observeSnapshots()("o/p", finished, false, { eventKeys }).events).map((event) => event?.name)).toEqual(completionEvents);
  for (const name of completionEvents) expect(store.events.bus([name], 0)).toHaveLength(2);
  store.close();
});
