import { expect, test } from "bun:test";
import { conditionOf, triggerIfMatches } from "./match.js";

const event = {
  id: "e",
  name: "custom.a",
  key: null,
  payload: { priority: "high", n: 1 },
  source: "t",
  createdAt: 1,
};

test("matches object if expressions and empty if", () => {
  expect(conditionOf({})).toBeNull();
  expect(conditionOf({ match: { n: 1 } })).toBe('{"n":1}');
  expect(conditionOf({ if: "event.n == 1" })).toBe("event.n == 1");
  expect(triggerIfMatches(null, event)).toBe(true);
  expect(triggerIfMatches(JSON.stringify({ priority: "high" }), event)).toBe(true);
  expect(triggerIfMatches(JSON.stringify({ priority: "low" }), event)).toBe(false);
});

test("json filters on hook events are relative to the normalized payload", () => {
  const hook = {
    id: "e",
    name: "hook.gh.ready",
    key: null,
    payload: { body: { action: "opened", pr: { n: 3 } }, headers: { "x-event": "pr" }, repo: "proj" },
    source: "hook:gh",
    createdAt: 0,
  };
  expect(triggerIfMatches('{"body.action":"opened"}', hook)).toBe(true);
  expect(triggerIfMatches('{"body.action":"closed"}', hook)).toBe(false);
  expect(triggerIfMatches('{"headers.x-event":"pr","body.pr.n":3}', hook)).toBe(true);
  expect(triggerIfMatches('{"action":"opened"}', { ...hook, name: "custom.x" })).toBe(false);
});
