import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { beginAgentActivity, finishAgentActivity } from "./activity-tap.js";
import type { EngineDeps } from "./deps.js";

test("marks activity and blocks when the runtime needs input", async () => {
  const store = new Store();
  const life = new Lifecycle(store);
  const questId = life.createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  const notes: string[] = [];
  const d = {
    store,
    life,
    config: parseConfig(""),
    pipelines: new Map(),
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
  } as unknown as EngineDeps;
  beginAgentActivity(d, questId);
  expect(store.quests.must(questId).activity).toBe("active");
  await finishAgentActivity(d, questId, "planner", { sessionId: "s", text: "ask", costUsd: 0, tokens: 0, needsInput: true });
  expect(store.quests.must(questId).needs_human).toBe(1);
  expect(notes.join("")).toContain("needs input");
});
