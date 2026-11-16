import { describe, expect, it } from "vitest";
import { AriseClient, formatQuestLine } from "./client.js";

describe("client", () => {
  it("posts quests as json", async () => {
    let seen: { url: string; body: string } | undefined;
    const c = new AriseClient({
      baseUrl: "http://x",
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, body: init.body as string };
        return new Response(JSON.stringify({ id: "abc" }), { status: 200 });
      }) as never,
    });
    expect(await c.start("r", "do it")).toEqual({ id: "abc" });
    expect(seen).toEqual({ url: "http://x/api/quests", body: JSON.stringify({ repo: "r", prompt: "do it" }) });
  });

  it("surfaces api errors", async () => {
    const c = new AriseClient({
      baseUrl: "http://x",
      fetchImpl: async () => new Response(JSON.stringify({ error: "nope" }), { status: 400 }),
    });
    await expect(c.quests()).rejects.toThrow("nope");
  });

  it("formats quest lines with themed lanes", () => {
    const line = formatQuestLine({
      id: "12345678-aaaa",
      title: "t",
      branch: null,
      stage: "x",
      status: "needs_input",
      planState: "none",
      planText: null,
      pendingQuestions: null,
      questions: [],
      lane: "needs_you",
      costUsd: 1.5,
      needsHumanReason: "why",
      pr: { number: 3, url: "u" },
    });
    expect(line).toContain("Penalty zone");
    expect(line).toContain("PR#3");
    expect(line).toContain("(why)");
  });
});
