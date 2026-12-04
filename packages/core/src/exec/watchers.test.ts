import { expect, test } from "bun:test";
import { API_VERSION, defineWatcher, z } from "@arise/sdk";
import { ActionRegistry } from "../actions/registry.js";
import { EventBus } from "../bus.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { buildSet, candidateOf } from "../modules/set.js";
import { Store } from "../store/index.js";
import { runWatcher } from "./watchers.js";

function rig() {
  const seen: string[] = [];
  const module = {
    id: "fx",
    apiVersion: API_VERSION,
    events: { "fx.ready": z.object({ id: z.string() }).passthrough() },
    watchers: [
      defineWatcher({
        id: "fx.look",
        options: z.object({ id: z.string() }),
        async run(ctx) {
          seen.push(`${ctx.params.id}:${ctx.repoPath ?? "none"}`);
          ctx.quest?.facts.set("fx.seen", true);
          ctx.quest?.hint({ status: "looked", lane: "waiting" });
          return {
            events: [
              { name: "fx.ready", payload: { id: ctx.params.id }, key: "k" },
              { name: "fx.ready", payload: { id: ctx.params.id }, key: "k" },
            ],
            state: ctx.state,
          };
        },
      }),
    ],
  };
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  const actions = new ActionRegistry(buildSet([candidateOf(module)], {}, () => undefined));
  const deps = { actions, store, bus: new EventBus(store), ports: makeFakePorts().ports, env: () => undefined };
  return { deps, store, seen };
}

test("runs a watcher, emits its events once each and reports what was new", async () => {
  const t = rig();
  const run = await runWatcher(t.deps, "fx.look", { id: "a" }, { source: "watch", repoPath: "/repo" });
  expect(run.events).toHaveLength(2);
  expect(run.emitted).toBe(1);
  expect(t.seen).toEqual(["a:/repo"]);
  expect(t.store.events.bus(["fx.ready"], 0)).toHaveLength(1);
});

test("a quest-bound watcher can set facts and a status hint", async () => {
  const t = rig();
  await runWatcher(t.deps, "fx.look", { id: "a" }, { source: "watch", questId: "q" });
  expect(t.store.facts.get("q", "fx.seen")).toBe(true);
});

test("passes saved state to a module watcher", async () => {
  const t = rig();
  const run = await runWatcher(t.deps, "fx.look", { id: "a" }, { source: "watch", state: { cursor: 12 } });
  expect(run.state).toEqual({ cursor: 12 });
});
