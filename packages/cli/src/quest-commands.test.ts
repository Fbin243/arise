import { describe, expect, it } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { questCommands } from "./quest-commands.js";

function recorder() {
  const calls: { url: string; body: unknown }[] = [];
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
      return Response.json({ ok: true });
    }) as never,
  });
  return { calls, client };
}

describe("current quest commands", () => {
  it.each([
    ["decide", ["1234", "approve"], "decide", { choice: "approve" }],
    ["decide", ["1234", "answer", "--note", "yes"], "decide", { choice: "answer", note: "yes" }],
    ["message", ["1234", "guidance"], "message", { text: "guidance" }],
    ["restart", ["1234"], "restart", {}],
    ["restart", ["1234", "--from-start"], "restart", { fromStart: true }],
  ] as const)("%s resolves the id and posts the expected payload", async (name, args, route, body) => {
    const { calls, client } = recorder();
    const commands = questCommands(client, async (prefix) => `${prefix}-full`);
    await runCommand({ subCommands: commands }, { rawArgs: [name, ...args] });
    expect(calls).toEqual([{ url: `http://localhost/api/quests/1234-full/${route}`, body }]);
  });

  it("keeps convenience methods on current routes", async () => {
    const { calls, client } = recorder();
    await client.approve("q");
    await client.answer("q", "yes");
    await client.feedback("q", "revise");
    await client.steer("q", "guidance");
    await client.reject("q");
    await client.stopQuest("q");
    await client.retry("q");
    await client.retry("q", true);
    expect(calls).toEqual([
      { url: "http://localhost/api/quests/q/decide", body: { choice: "approve" } },
      { url: "http://localhost/api/quests/q/decide", body: { choice: "answer", note: "yes" } },
      { url: "http://localhost/api/quests/q/message", body: { text: "revise" } },
      { url: "http://localhost/api/quests/q/message", body: { text: "guidance" } },
      { url: "http://localhost/api/quests/q/stop", body: { reason: "rejected by human" } },
      { url: "http://localhost/api/quests/q/stop", body: {} },
      { url: "http://localhost/api/quests/q/restart", body: {} },
      { url: "http://localhost/api/quests/q/restart", body: { fromStart: true } },
    ]);
  });
});
