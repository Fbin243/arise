import { expect, test } from "bun:test";
import { changeKeys } from "./live-changes";

test("change batches invalidate only affected details, timelines and watch runs", () => {
  expect(changeKeys(JSON.stringify([
    { entity: "quests", entity_id: "one", questId: "one" },
    { entity: "step_transitions", entity_id: "build", questId: "one" },
    { entity: "quest_events", entity_id: "event", questId: "two" },
    { entity: "watch_runs", entity_id: "watch", questId: null },
  ]))).toEqual([
    ["quests"], ["quest", "one"], ["timeline", "one"], ["transcript", "one"],
    ["quest", "two"], ["timeline", "two"], ["transcript", "two"], ["watches"],
  ]);
});

test("unrelated changes do not refetch every detail and malformed frames reconcile safely", () => {
  expect(changeKeys(JSON.stringify([{ entity: "accounts", entity_id: "account", questId: null }]))).toEqual([]);
  expect(changeKeys("invalid")).toEqual([["quests"], ["quest"], ["timeline"], ["transcript"], ["watches"]]);
  expect(changeKeys("{}")).toEqual(changeKeys("invalid"));
  expect(changeKeys('[{"entity":"quests","entity_id":"deleted","questId":null}]')).toEqual([
    ["quests"], ["quest", "deleted"], ["timeline", "deleted"], ["transcript", "deleted"],
  ]);
});

test("deleted child records without a remaining owner reconcile quest queries", () => {
  expect(changeKeys('[{"entity":"quest_events","entity_id":"deleted","questId":null}]')).toEqual([
    ["quests"], ["quest"], ["timeline"], ["transcript"],
  ]);
  expect(changeKeys('[{"entity":"step_transitions","entity_id":"unknown","questId":null}]')).toEqual([
    ["quests"], ["quest"], ["timeline"], ["transcript"],
  ]);
});

test("facts and step notices identify the quest by entity ID rather than a child row ID", () => {
  expect(changeKeys(JSON.stringify([
    { entity: "quest_facts", entity_id: "one", questId: null },
    { entity: "quest_steps", entity_id: "two", questId: null },
  ]))).toEqual([["quests"], ["quest", "one"], ["quest", "two"]]);
  expect(changeKeys('[{"entity":"quest_facts","entity_id":null,"questId":null}]')).toEqual([["quests"], ["quest"]]);
});

test("cost notices use the explicit owner or reconcile without mistaking a cost row ID for a quest", () => {
  expect(changeKeys('[{"entity":"costs","entity_id":"row","questId":"one"}]')).toEqual([
    ["quests"], ["quest", "one"], ["timeline", "one"],
  ]);
  expect(changeKeys('[{"entity":"costs","entity_id":"row","questId":null}]')).toEqual([
    ["quests"], ["quest"], ["timeline"],
  ]);
});
