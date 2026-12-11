import { expect, test } from "bun:test";
import { setup } from "./test-fixture.js";

test("agent chat tools call every chat route with exact ids", async () => {
  const { client, calls } = await setup({ reply: () => Response.json({ ok: true }) });
  try {
    await client.callTool({ name: "arise_chat_list", arguments: { quest: "q1" } });
    await client.callTool({ name: "arise_chat_list", arguments: {} });
    await client.callTool({ name: "arise_chat_create", arguments: { text: "hi", quest: "q1" } });
    await client.callTool({ name: "arise_chat_get", arguments: { id: "c1", before: 3 } });
    await client.callTool({ name: "arise_chat_get", arguments: { id: "c1" } });
    await client.callTool({ name: "arise_chat_send", arguments: { id: "c1", text: "more" } });
    await client.callTool({ name: "arise_chat_mark", arguments: { id: "c1", pinned: true, done: false } });
    await client.callTool({ name: "arise_chat_interrupt", arguments: { id: "c1" } });
    await client.callTool({ name: "arise_chat_stop", arguments: { id: "c1" } });
    await client.callTool({ name: "arise_chat_delete", arguments: { id: "c1" } });
    await client.callTool({ name: "arise_chat_transcript", arguments: { id: "c1" } });
    expect(calls.map((call) => `${call.url.pathname}${call.url.search}`)).toEqual([
      "/api/chats?quest=q1",
      "/api/chats",
      "/api/chats",
      "/api/chats/c1?before=3",
      "/api/chats/c1",
      "/api/chats/c1/messages",
      "/api/chats/c1",
      "/api/chats/c1/interrupt",
      "/api/chats/c1/stop",
      "/api/chats/c1",
      "/api/chats/c1/transcript",
    ]);
    expect(calls[2]?.body).toEqual({ text: "hi", quest: "q1" });
    expect(calls[5]?.body).toEqual({ text: "more" });
    expect(calls[6]?.body).toEqual({ pinned: true, done: false });
  } finally {
    await client.close();
  }
});

test("read-only MCP refuses provider-invoking chat tools", async () => {
  const { client, calls } = await setup({ options: { readOnly: true }, reply: () => Response.json({ items: [] }) });
  try {
    expect((await client.callTool({ name: "arise_chat_send", arguments: { id: "c1", text: "hi" } })).isError).toBe(true);
    expect((await client.callTool({ name: "arise_chat_list", arguments: {} })).isError).not.toBe(true);
    expect(calls).toHaveLength(1);
  } finally {
    await client.close();
  }
});
