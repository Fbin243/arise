import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import type { EngineDeps } from "./deps.js";
import { bail, block, bumpLoop, maxFixLoops, needsHuman, notify } from "./human.js";

test("notifies, blocks and bails on a stop file", async () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const notes: string[] = [];
  const d = {
    store,
    life,
    config: parseConfig(""),
    pipelines: new Map([
      [
        "p",
        {
          id: "p",
          source: "user",
          path: "",
          enabled: true,
          value: { id: "p", description: "", guardrails: [], deliver: ["local"], steps: [], enabled: true },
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
    stopFileExists: () => true,
  } as unknown as EngineDeps;
  await notify(d, questId, { kind: "info", text: "hi" });
  expect(notes).toContain("hi");
  await needsHuman(d, questId, "please", ["approve"]);
  expect(store.quests.must(questId).needs_human).toBe(1);
  store.quests.patch(questId, { needs_human: 0, needs_human_reason: null });
  expect(await bail(d, questId)).toBe(true);
  expect(store.quests.must(questId).needs_human_reason).toBe("STOP file present");
  expect(maxFixLoops(d, questId)).toBe(3);
  expect(await bumpLoop(d, questId, { max: 0, exhausted: "done" })).toBe(false);
  await block(d, questId, "blocked");
  expect(store.quests.must(questId).needs_human_reason).toBe("blocked");
});
