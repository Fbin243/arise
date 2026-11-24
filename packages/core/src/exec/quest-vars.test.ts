import { expect, test } from "bun:test";
import { makeFakePorts } from "../__tests__/fakes.js";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import type { EngineDeps } from "./deps.js";
import { renderDeep } from "./template.js";
import { eventVars, questValues, questVars, renderTemplate } from "./quest-vars.js";

test("exposes quest fields, step outputs and event vars to templates", async () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  store.outputs.setAll(questId, "plan", 1, { url: "https://x.test", count: 7 });
  const d = { store, config: parseConfig(""), ports: makeFakePorts().ports } as EngineDeps;
  expect(questVars(d, questId)["quest.title"]).toBe("do it");
  expect(questVars(d, questId)["steps.plan.outputs.url"]).toBe("https://x.test");
  expect(questVars(d, questId)["steps.plan.outputs.count"]).toBe("7");
  expect(questValues(d, questId)["steps.plan.outputs.count"]).toBe(7);
  expect(eventVars({ sha: "abc" })["event.sha"]).toBe("abc");
  expect(await renderTemplate(d, questId, "see {{quest.title}}")).toBe("see do it");
  expect(renderDeep({ n: "{{steps.plan.outputs.count}}" }, questValues(d, questId))).toEqual({ n: 7 });
  store.stepState.setMark(questId, "@quest", "last_event", {
    name: "custom.ready",
    source: "watch:test",
    key: "k",
    payload: { body: { n: 3 }, name: "payload-name" },
  });
  expect(renderTemplate(d, questId, "{{ event.body.n }} {{ eventName }} {{ eventSource }} {{ eventKey }}")).toBe(
    "3 custom.ready watch:test k",
  );
  expect(renderDeep("{{ event.body }}", questValues(d, questId))).toEqual({ n: 3 });
  expect(renderTemplate(d, questId, "{{ payload.body.n }} {{ body.n }}")).toBe("{{ payload.body.n }} {{ body.n }}");
});
