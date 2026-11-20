import { expect, test } from "bun:test";
import { API_VERSION, defineProbe, z } from "@arise/sdk";
import { ActionRegistry } from "../actions/registry.js";
import { EventBus } from "../bus.js";
import { makeFakePorts } from "../__tests__/fakes.js";
import { buildSet, candidateOf } from "../modules/set.js";
import { Store } from "../store/index.js";
import { runProbe } from "./probes.js";

function rig() {
  const seen: string[] = [];
  const module = {
    id: "fx",
    apiVersion: API_VERSION,
    events: { "fx.ready": z.object({ id: z.string() }).passthrough() },
    probes: {
      "fx.look": defineProbe({
        schema: z.object({ id: z.string() }),
        async run(ctx) {
          seen.push(`${ctx.options.id}:${ctx.repoPath ?? "none"}`);
          ctx.quest?.facts.set("fx.seen", true);
          ctx.quest?.hint({ status: "looked", lane: "waiting" });
          return [
            { name: "fx.ready", payload: { id: ctx.options.id }, key: "k" },
            { name: "fx.ready", payload: { id: ctx.options.id }, key: "k" },
          ];
        },
      }),
    },
  };
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  const actions = new ActionRegistry(buildSet([candidateOf(module)], {}, () => undefined));
  const deps = { actions, store, bus: new EventBus(store), ports: makeFakePorts().ports, env: () => undefined };
  return { deps, store, seen };
}

test("runs a probe, emits its events once each and reports what was new", async () => {
  const t = rig();
  const run = await runProbe(t.deps, "fx.look", { id: "a" }, { source: "poll", repoPath: "/repo" });
  expect(run.events).toHaveLength(2);
  expect(run.emitted).toBe(1);
  expect(t.seen).toEqual(["a:/repo"]);
  expect(t.store.events.bus(["fx.ready"], 0)).toHaveLength(1);
});

test("a quest-bound probe can set facts and a status hint", async () => {
  const t = rig();
  await runProbe(t.deps, "fx.look", { id: "a" }, { source: "poll", questId: "q" });
  expect(t.store.facts.get("q", "fx.seen")).toBe(true);
  expect(t.store.stepState.hint("q")).toEqual({ status: "looked", lane: "waiting" });
  expect(t.seen).toEqual(["a:none"]);
});

test("an unknown probe explains why", async () => {
  const t = rig();
  await expect(runProbe(t.deps, "fx.nope", {}, { source: "poll" })).rejects.toThrow('unknown probe "fx.nope"');
});
