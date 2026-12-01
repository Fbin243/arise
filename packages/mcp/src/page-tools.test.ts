import { expect, test } from "bun:test";
import { setup } from "./test-fixture.js";

test("explicit identity tools return the bounded server resolution without a quest-list request", async () => {
  const { client, calls } = await setup({ reply: () => Response.json({ id: "literal-exact" }) });
  try {
    const result = await client.callTool({ name: "arise_quest_identity_resolve", arguments: { prefix: "literal" } });
    expect(result.structuredContent).toMatchObject({ data: { id: "literal-exact" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.pathname).toBe("/api/quest-identities/literal");
  } finally {
    await client.close();
  }
});

test("bounded summary tools preserve sparse windows and their mandatory continuation", async () => {
  const { client, calls } = await setup({
    reply: () =>
      Response.json({ items: [], next: "q-00200", truncated: true, examined: 201, scanLimit: 201, searchMode: "candidate-window" }),
  });
  try {
    const result = await client.callTool({
      name: "arise_quest_summary_page",
      arguments: { limit: 200, q: "sparse", after: "q-00000", repo: "r" },
    });
    expect(result.structuredContent).toMatchObject({ data: { items: [], next: "q-00200", truncated: true, examined: 201 } });
    expect(calls[0]?.url.pathname).toBe("/api/quest-summaries");
    expect(calls[0]?.url.searchParams.get("limit")).toBe("200");
    expect(calls[0]?.url.searchParams.get("q")).toBe("sparse");
    expect(calls[0]?.url.searchParams.get("after")).toBe("q-00000");
  } finally {
    await client.close();
  }
});

test("legacy prefix convenience uses bounded identity resolution and preserves ambiguity details", async () => {
  const { client, calls } = await setup({
    reply: (call) => {
      if (!call.url.pathname.startsWith("/api/quest-identities/")) throw new Error("Unbounded list must not be used");
      return Response.json({ error: "ambiguous", code: "QUEST_AMBIGUOUS", matches: ["q-one", "q-two"], truncated: true }, { status: 409 });
    },
  });
  try {
    const result = await client.callTool({ name: "arise_show", arguments: { id: "q-" } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: "QUEST_AMBIGUOUS", httpStatus: 409, matches: ["q-one", "q-two"], truncated: true },
    });
    expect(calls).toHaveLength(1);
  } finally {
    await client.close();
  }
});

test("bounded transcript tool forwards exact session budgets and retains unsupported markers", async () => {
  const { client, calls } = await setup({
    reply: () =>
      Response.json(
        {
          error: "unsupported",
          code: "transcript_page_unsupported",
          completeness: "unknown",
          actionNeeded: "Connect a bounded runtime",
        },
        { status: 501 },
      ),
  });
  try {
    const result = await client.callTool({
      name: "arise_quest_transcript_page",
      arguments: { id: "full/quest", sessionId: "session-exact", limit: 7, maxBytes: 4096, deadlineMs: 800, cursor: "opaque" },
    });
    expect(calls[0]?.url.pathname).toBe("/api/quests/full%2Fquest/transcript-page");
    expect(calls[0]?.url.searchParams.get("sessionId")).toBe("session-exact");
    expect(calls[0]?.url.searchParams.get("maxBytes")).toBe("4096");
    expect(calls[0]?.url.searchParams.get("cursor")).toBe("opaque");
    expect(result.structuredContent).toMatchObject({
      error: { code: "transcript_page_unsupported", httpStatus: 501, completeness: "unknown" },
    });
  } finally {
    await client.close();
  }
});
