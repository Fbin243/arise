import { expect, test } from "bun:test";
import { setup } from "./test-support.js";
import { chatHistory, submitChat } from "./step-chat.js";
import { readFileSync } from "node:fs";

const conversation = readFileSync(new URL("../../../builtins/assets/code/pipelines/conversation.yaml", import.meta.url), "utf8");

async function pump(t: ReturnType<typeof setup>) {
  await t.rt.dispatcher.idle();
  await t.engine.worker.tick(Date.now() + 5000);
  await t.engine.worker.idle();
}

test("a conversation stays open for follow-up chat on the same session until it is closed", async () => {
  const t = setup({ replies: { worker: ["hello", "sure"] } }, undefined, { "pipelines/conversation.yaml": conversation });
  const res = await t.app.request("/api/pipelines/conversation/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo: t.rt.name, prompt: "hi", facts: { "conversation.agent": "worker" } }),
  });
  expect(res.status).toBe(200);
  const { id } = (await res.json()) as { id: string };
  await pump(t);
  expect(t.engine.life.machine.state(id, "talk")).toBe("succeeded");
  expect(t.engine.life.machine.state(id, "open")).toBe("waiting");
  expect(submitChat(t.engine, id, { text: "again?" }).step).toBe("talk");
  await pump(t);
  expect(chatHistory(t.engine, id).items.map((item) => item.text)).toEqual(["again?", "sure"]);
  expect(t.engine.store.quests.must(id).completed).toBe(0);
  t.engine.bus.emit("custom.conversation.close", { quest: id });
  await pump(t);
  expect(t.engine.life.machine.state(id, "open")).toBe("succeeded");
  expect(t.engine.store.quests.must(id).completed).toBe(1);
  await t.engine.close();
});
