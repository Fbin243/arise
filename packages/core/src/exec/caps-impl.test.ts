import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import { EventBus } from "../bus.js";
import { Store } from "../store/index.js";
import { agentsCap, channelsCap, eventsCap, humanCap, pipelinesCap } from "./caps-impl.js";
import type { EngineDeps } from "./deps.js";
import { StepRuns } from "./step-runs.js";
import { StepSchema } from "../registry/schemas/pipeline.js";

test("capability facades expose agents, events, human, channels and pipelines", async () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const notes: string[] = [];
  const d = {
    store,
    life,
    bus: new EventBus(store),
    config: parseConfig(""),
    agents: new Map([
      [
        "planner",
        {
          id: "planner",
          source: "user",
          path: "",
          enabled: true,
          value: {
            id: "planner",
            role: "",
            model: "m",
            runtime: "opencode",
            runtimeOptions: { opencode: { tools: {} } },
            guardrails: [],
            deliver: [],
            description: "",
            permissions: { workspace: "read" },
            system: "",
            aliases: [],
            fallbackModels: [],
            skills: [],
            mcps: [],
            enabled: true,
          },
        },
      ],
    ]),
    pipelines: new Map([
      [
        "p",
        {
          id: "p",
          source: "user",
          path: "",
          enabled: true,
          value: { id: "p", description: "pipe", guardrails: [], deliver: [], steps: [], enabled: true },
        },
      ],
    ]),
    ports: {
      notifier: {
        notify: async (e: { text: string }) => {
          notes.push(e.text);
        },
      },
    },
    channelSet: {
      deliver: async (_targets: string[], message: { text: string }) => {
        notes.push(message.text);
      },
    },
    startPipeline: async () => "child",
  } as unknown as EngineDeps;
  const scope = {
    d,
    questId,
    step: StepSchema.parse({ id: "a", uses: "agent" }),
    input: undefined,
    entering: true,
    run: new StepRuns().begin(questId, "a"),
    source: "quest:q",
  };
  expect(agentsCap(scope).info("planner")?.id).toBe("planner");
  expect(eventsCap(scope).emit("custom.x", { n: 1 })).toBe(true);
  await humanCap(scope).approve("ok?");
  expect(notes.join("")).toContain("ok?");
  await channelsCap(scope).send({ kind: "info", text: "hi" });
  expect(await pipelinesCap(scope).start({ pipeline: "p", prompt: "x" })).toBe("child");
  expect(pipelinesCap(scope).list()).toEqual([{ id: "p", description: "pipe" }]);
});
