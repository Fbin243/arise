import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { AriseClient } from "@arise/cli";
import { createServer } from "./server.js";

interface Call {
  method: string;
  url: string;
  body: string | undefined;
}

const quest = {
  id: "12345678-aaaa",
  title: "t",
  branch: null,
  stage: "planning",
  status: "awaiting_plan",
  planState: "approval",
  planText: "the plan",
  pendingQuestions: null,
  questions: [],
  lane: "needs_you",
  costUsd: 0.5,
  needsHumanReason: null,
  pr: null,
  events: [{ kind: "plan_ready", detail: "ok", ts: 1 }],
};

function respondFor(url: string, method: string | undefined): unknown {
  if (url.endsWith(`/api/quests/${quest.id}`)) return quest;
  if (url.endsWith("/api/quests") && method !== "POST") return [quest];
  return { id: quest.id };
}

async function connect(calls: Call[]): Promise<Client> {
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ method: init.method ?? "GET", url, body: init.body as string | undefined });
    const body = respondFor(url, init.method);
    return new Response(JSON.stringify(body), { status: 200 });
  }) as never;
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(new AriseClient({ baseUrl: "http://x", fetchImpl })).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return client;
}

function textOf(result: unknown): string {
  const content = (result as { content: { text: string }[] }).content;
  return content.map((c) => c.text).join("");
}

describe("arise mcp", () => {
  it("exposes the control tools", async () => {
    const client = await connect([]);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "arise_status",
        "arise_show",
        "arise_start_quest",
        "arise_answer",
        "arise_approve",
        "arise_stop_all",
        "arise_set_model",
      ]),
    );
  });

  it("shows a quest by id prefix with its plan", async () => {
    const client = await connect([]);
    const text = textOf(await client.callTool({ name: "arise_show", arguments: { id: "1234" } }));
    expect(text).toContain("the plan");
    expect(text).toContain("plan_ready: ok");
  });

  it("starts quests with the plan mode", async () => {
    const calls: Call[] = [];
    const client = await connect(calls);
    const text = textOf(await client.callTool({ name: "arise_start_quest", arguments: { prompt: "do it", repo: "r", planMode: "grill" } }));
    expect(text).toBe("quest 12345678 accepted");
    expect(calls.at(-1)?.body).toBe(JSON.stringify({ repo: "r", prompt: "do it", planMode: "grill" }));
  });

  it("reports unknown quests as tool errors", async () => {
    const client = await connect([]);
    const result = await client.callTool({ name: "arise_stop", arguments: { id: "ffff" } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("no quest ffff");
  });
});
