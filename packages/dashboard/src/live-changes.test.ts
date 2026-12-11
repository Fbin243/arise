import { expect, test } from "bun:test";
import { changeMatcher, fallbackKey } from "./live-changes";

test("change batches match only affected quest details, timelines and transcripts", () => {
  const matches = changeMatcher(JSON.stringify([
    { entity: "quests", entity_id: "one", questId: "one" },
    { entity: "step_transitions", entity_id: "build", questId: "one" },
    { entity: "quest_events", entity_id: "event", questId: "two" },
    { entity: "watch_runs", entity_id: "watch", questId: null },
  ]));
  expect(matches(["quests"])).toBe(true);
  expect(matches(["timeline", "one"])).toBe(true);
  expect(matches(["transcript", "two"])).toBe(true);
  expect(matches(["watches"])).toBe(true);
  expect(matches(["quest", "three"])).toBe(false);
  expect(matches(["config", "value", "user", null])).toBe(false);
});

test("project entries match only their repo and definition, while home inputs include inherited views", () => {
  const frame = (repoId: string | null) => changeMatcher(JSON.stringify([{ entity: "registry", kind: "agents", entity_id: "a", repoId }]));
  const project = frame("r");
  expect(project(["registry", "list", "agents", "r"])).toBe(true);
  expect(project(["registry", "get", "agents", "a", "r"])).toBe(true);
  expect(project(["registry", "get", "agents", "b", "r"])).toBe(false);
  expect(project(["registry", "get", "agents", "a", "s"])).toBe(false);
  expect(project(["registry", "list", "skills", "r"])).toBe(false);
  expect(frame(null)(["registry", "get", "agents", "a", "s"])).toBe(true);
});

test("run changes refresh the cron list and only the relevant history", () => {
  const matches = changeMatcher('[{"entity":"cron_runs","entity_id":"run","jobKey":"r:demo"}]');
  expect(matches(["cron"])).toBe(true);
  expect(matches(["cron", "runs", "r:demo"])).toBe(true);
  expect(matches(["cron", "runs", "s:demo"])).toBe(false);
  expect(matches(["compiled-triggers"])).toBe(false);
  expect(changeMatcher('[{"entity":"cron_runs"}]')(["cron", "runs", "s:demo"])).toBe(true);
});

test("global derived triggers include project edits without broadening scoped routes", () => {
  const key = ["compiled-triggers"];
  expect(changeMatcher('[{"entity":"cron","repoId":"r"}]')(key)).toBe(true);
  expect(changeMatcher('[{"entity":"config","repoId":"r"}]')(key)).toBe(true);
  const pipeline = changeMatcher('[{"entity":"registry","kind":"pipelines","repoId":"r"}]');
  expect(pipeline(key)).toBe(true);
  expect(pipeline(["routes", "r"])).toBe(true);
  expect(pipeline(["routes", null])).toBe(false);
});

test("malformed notices reconcile local reads without remote checks; unrelated valid entities are ignored", () => {
  for (const frame of ["oops", "{}", "[null]"]) {
    expect(changeMatcher(frame)(["config", "value", "user", null])).toBe(true);
    expect(changeMatcher(frame)(["packs", "outdated", "user", null])).toBe(false);
  }
  expect(fallbackKey(["quests"])).toBe(false);
  expect(fallbackKey(["webhooks", "deliveries", "example"])).toBe(false);
  expect(changeMatcher('[{"entity":"accounts"}]')(["config"])).toBe(false);
  expect(changeMatcher('[{"entity":"quest_events"}]')(["quest", "one"])).toBe(true);
});

test("facts and step notices identify the quest by entity ID rather than a child row ID", () => {
  const matches = changeMatcher(JSON.stringify([
    { entity: "quest_facts", entity_id: "one", questId: null },
    { entity: "quest_steps", entity_id: "two", questId: null },
  ]));
  const keys = [["quests"], ["quest", "one"], ["quest", "two"], ["quest", "other"], ["timeline", "one"]];
  expect(keys.filter(matches)).toEqual(keys.slice(0, 3));
  expect(keys.filter(changeMatcher('[{"entity":"quest_facts","entity_id":null,"questId":null}]'))).toEqual(keys.slice(0, 4));
});

test("cost notices use the explicit owner or reconcile without mistaking a cost row ID for a quest", () => {
  const keys = [["quests"], ["quest", "one"], ["timeline", "one"], ["quest", "two"], ["timeline", "two"], ["transcript", "one"]];
  expect(keys.filter(changeMatcher('[{"entity":"costs","entity_id":"row","questId":"one"}]'))).toEqual(keys.slice(0, 3));
  expect(keys.filter(changeMatcher('[{"entity":"costs","entity_id":"row","questId":null}]'))).toEqual(keys.slice(0, 5));
});

test("runtime form notices refresh the board and owning detail without reading history", () => {
  const matches = changeMatcher('[{"entity":"runtime_forms","entity_id":"one","questId":"one"}]');
  const keys = [["quests"], ["quest", "one"], ["quest", "two"], ["transcript", "one"], ["timeline", "one"]];
  expect(keys.filter(matches)).toEqual(keys.slice(0, 2));
});
