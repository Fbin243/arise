import { expect, test } from "bun:test";
import { setup } from "./test-fixture.js";

test("chat tools forward messages, Apply and history with exact quest IDs", async () => {
  const { client, calls } = await setup({ reply: () => Response.json({ state: "queued" }) });
  try {
    await client.callTool({ name: "arise_quest_chat", arguments: { id: "q", step: "build", text: "why?" } });
    await client.callTool({ name: "arise_quest_chat_apply", arguments: { id: "q", step: "build" } });
    await client.callTool({ name: "arise_quest_chat_history", arguments: { id: "q", before: 12 } });
    expect(calls.map((call) => call.url.pathname)).toEqual(["/api/quests/q/chat", "/api/quests/q/chat/apply", "/api/quests/q/chat"]);
    expect(calls[0]?.body).toEqual({ step: "build", text: "why?" });
    expect(calls[2]?.url.searchParams.get("before")).toBe("12");
  } finally {
    await client.close();
  }
});

test("read-only MCP refuses provider-invoking chat operations but allows history", async () => {
  const { client, calls } = await setup({ options: { readOnly: true }, reply: () => Response.json({ items: [] }) });
  try {
    expect((await client.callTool({ name: "arise_quest_chat", arguments: { id: "q", text: "hi" } })).isError).toBe(true);
    expect((await client.callTool({ name: "arise_quest_chat_apply", arguments: { id: "q" } })).isError).toBe(true);
    expect((await client.callTool({ name: "arise_quest_chat_history", arguments: { id: "q" } })).isError).not.toBe(true);
    expect(calls).toHaveLength(1);
  } finally {
    await client.close();
  }
});
