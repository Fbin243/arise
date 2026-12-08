import { describe, expect, it } from "bun:test";
import {
  cap,
  createOpenCodeTranscript,
  discoverSessions,
  listMessages,
  toTranscriptEntries,
  TRANSCRIPT_CAP,
  type RawMessage,
  type RawToolState,
  type TranscriptHost,
  type TranscriptSessionInfo,
} from "./transcript.js";

describe("transcript mapping", () => {
  const created = 5000;
  const tool = (name: string, state: RawToolState) => ({
    type: "tool",
    name,
    state,
    time: { created: created + 1 },
  });

  it("maps prompts and skips other message types", () => {
    const entries = toTranscriptEntries([
      { type: "user", text: "do it", time: { created } },
      { type: "synthetic", text: "note", time: { created: created + 1 } },
      { type: "agent-switched", time: { created } },
      { type: "idle", time: { created } },
    ]);
    expect(entries).toEqual([
      { kind: "prompt", ts: created, text: "do it", truncated: false },
      { kind: "prompt", ts: created + 1, text: "note", truncated: false },
    ]);
  });

  it("maps assistant text and reasoning, dropping empty parts", () => {
    const entries = toTranscriptEntries([
      {
        type: "assistant",
        time: { created },
        content: [
          { type: "reasoning", text: "hmm" },
          { type: "reasoning", text: "  " },
          { type: "text", text: "answer" },
        ],
      },
    ]);
    expect(entries).toEqual([
      { kind: "reasoning", ts: created, text: "hmm", truncated: false },
      { kind: "text", ts: created, text: "answer", truncated: false },
    ]);
  });

  it("maps completed, errored and running tools", () => {
    const entries = toTranscriptEntries([
      {
        type: "assistant",
        time: { created },
        content: [
          tool("bash", {
            status: "completed",
            input: { command: "ls  -la" },
            content: [{ type: "text", text: "a" }, { type: "file" }, { type: "text", text: "b" }],
          }),
          tool("edit", { status: "error", input: { path: "x.ts" }, error: { message: "no such file" } }),
          tool("read", { status: "running", input: { path: "y.ts" } }),
          tool("grep", { status: "streaming", input: '{"pat' }),
        ],
      },
    ]);
    expect(entries[0]).toEqual({
      kind: "tool",
      ts: created + 1,
      name: "bash",
      summary: "ls -la",
      input: JSON.stringify({ command: "ls  -la" }, null, 2),
      output: "a\nb",
      status: "completed",
      truncated: false,
    });
    expect(entries[1]).toMatchObject({ name: "edit", status: "error", output: "no such file", summary: "x.ts" });
    expect(entries[2]).toMatchObject({ name: "read", status: "running", output: "" });
    expect(entries[3]).toMatchObject({ name: "grep", status: "running", summary: "", input: '{"pat' });
  });

  it("maps assistant errors after content", () => {
    const entries = toTranscriptEntries([
      { type: "assistant", time: { created }, content: [{ type: "text", text: "partial" }], error: { message: "boom" } },
    ]);
    expect(entries.map((e) => e.kind)).toEqual(["text", "error"]);
    expect(entries[1]).toEqual({ kind: "error", ts: created, text: "boom" });
  });

  it("caps long text and flags truncation", () => {
    expect(cap("abc", 5)).toEqual({ text: "abc", truncated: false });
    expect(cap("abcdef", 5)).toEqual({ text: "abcde", truncated: true });
    const entries = toTranscriptEntries([
      {
        type: "assistant",
        time: { created },
        content: [
          { type: "text", text: "x".repeat(TRANSCRIPT_CAP + 10) },
          tool("bash", { status: "completed", input: {}, content: [{ type: "text", text: "y".repeat(TRANSCRIPT_CAP + 1) }] }),
        ],
      },
    ]);
    expect(entries[0]).toMatchObject({ kind: "text", truncated: true });
    expect(entries[0]?.kind === "text" && entries[0].text.length).toBe(TRANSCRIPT_CAP);
    expect(entries[1]).toMatchObject({ kind: "tool", truncated: true });
  });
});

describe("transcript discovery", () => {
  const info = (id: string, createdAt: number, metadata?: Record<string, unknown>, title?: string): TranscriptSessionInfo => ({
    id,
    cost: 0.25,
    time: { created: createdAt },
    ...(metadata === undefined ? {} : { metadata }),
    ...(title === undefined ? {} : { title }),
  });

  function stubHost(
    pages: TranscriptSessionInfo[][],
    byId: Record<string, TranscriptSessionInfo>,
    messages: Record<string, RawMessage[][]>,
  ) {
    const searches: { search: string; cursor: string | undefined }[] = [];
    const fetched: string[] = [];
    const host: TranscriptHost = {
      sessions: {
        list(input) {
          searches.push({ search: input.search, cursor: input.cursor });
          const index = input.cursor === undefined ? 0 : Number(input.cursor);
          const next = index + 1 < pages.length ? String(index + 1) : null;
          return Promise.resolve({ data: pages[index] ?? [], cursor: { next } });
        },
        get(input) {
          fetched.push(input.sessionID);
          const found = byId[input.sessionID];
          return found === undefined ? Promise.reject(new Error("deleted")) : Promise.resolve(found);
        },
      },
      message: {
        list(input) {
          if (input.cursor !== undefined && input.order !== undefined) {
            return Promise.reject(new Error("Cursor cannot be combined with order"));
          }
          const chunks = messages[input.sessionID] ?? [];
          const index = input.cursor === undefined ? 0 : Number(input.cursor);
          const next = index + 1 < chunks.length ? String(index + 1) : null;
          return Promise.resolve({ data: chunks[index] ?? [], cursor: { next } });
        },
      },
    };
    return { host, searches, fetched };
  }

  const questId = "12345678-aaaa-bbbb-cccc-000000000000";

  it("filters by metadata, merges known ids, de-duplicates and sorts oldest first", async () => {
    const a = info("a", 300, { questId, agent: "ink" });
    const b = info("b", 100, { questId });
    const other = info("other", 50, { questId: "99999999-x" });
    const noMeta = info("nometa", 60);
    const planKnown = info("plan", 200);
    const { host, searches, fetched } = stubHost(
      [
        [a, other],
        [b, noMeta, a],
      ],
      { a, plan: planKnown },
      {},
    );
    const problems: string[] = [];
    const found = await discoverSessions(host, questId, ["a", "plan", "gone"], (message) => {
      problems.push(message);
    });
    expect(found.map((s) => s.id)).toEqual(["b", "plan", "a"]);
    expect(searches).toEqual([
      { search: "12345678", cursor: undefined },
      { search: "12345678", cursor: "1" },
    ]);
    expect(fetched).toEqual(["plan", "gone"]);
    expect(problems.some((message) => message.includes("gone") && message.includes("deleted"))).toBe(true);
  });

  it("pages messages until no cursor is left and builds sessions", async () => {
    const s = info("s", 10, { questId }, "reviewer:12345678");
    const { host } = stubHost(
      [[s]],
      {},
      {
        s: [
          [{ type: "user", text: "go", time: { created: 11 } }],
          [{ type: "assistant", time: { created: 12 }, content: [{ type: "text", text: "ok" }] }],
        ],
      },
    );
    const sessions = await createOpenCodeTranscript(host).transcript(questId, []);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ sessionId: "s", agent: "reviewer", title: "reviewer:12345678", created: 10, cost: 0.25 });
    expect(sessions[0]?.entries.map((e) => e.kind)).toEqual(["prompt", "text"]);
  });

  it("skips malformed messages instead of failing", async () => {
    const s = info("s", 10, { questId });
    const bad: unknown[] = [
      null,
      7,
      "x",
      { type: 5 },
      { type: "assistant", content: [null] },
      { type: "user", text: "ok", time: { created: 1 } },
    ];
    const host: TranscriptHost = {
      sessions: {
        list: () => Promise.resolve({ data: [s], cursor: { next: null } }),
        get: () => Promise.reject(new Error("none")),
      },
      message: { list: () => Promise.resolve({ data: bad, cursor: { next: null } }) },
    };
    const [session] = await createOpenCodeTranscript(host).transcript(questId, []);
    expect(session?.entries.map((e) => e.kind)).toEqual(["prompt"]);
  });

  it("records a known session lookup failure on the transcript", async () => {
    const s = info("s", 10, { questId });
    const host: TranscriptHost = {
      sessions: {
        list: () => Promise.resolve({ data: [s], cursor: { next: null } }),
        get: () => Promise.reject(new Error("deleted")),
      },
      message: { list: () => Promise.resolve({ data: [], cursor: { next: null } }) },
    };
    const sessions = await createOpenCodeTranscript(host).transcript(questId, ["gone"]);
    const errors = sessions.flatMap((session) => session.entries.filter((e) => e.kind === "error"));
    expect(errors.some((e) => e.kind === "error" && e.text.includes("deleted"))).toBe(true);
  });

  it("limits messages per session and reports it", async () => {
    const chunk = (n: number): RawMessage[] => Array.from({ length: n }, () => ({ type: "user", text: "m", time: { created: 1 } }));
    const { host } = stubHost([[]], {}, { s: [chunk(3), chunk(3)] });
    const listing = await listMessages(host, "s", 4);
    expect(listing.messages).toHaveLength(4);
    expect(listing.more).toBe(true);
    const all = await listMessages(host, "s", 100);
    expect(all.messages).toHaveLength(6);
    expect(all.more).toBe(false);
  });

  it("reports a truncated transcript as a notice, not an error", async () => {
    const s = info("s", 10, { questId });
    const chunks = Array.from({ length: 51 }, (): RawMessage[] =>
      Array.from({ length: 200 }, () => ({ type: "user", text: "m", time: { created: 1 } })),
    );
    const { host } = stubHost([[s]], {}, { s: chunks });
    const [session] = await createOpenCodeTranscript(host).transcript(questId, []);
    const last = session?.entries[session.entries.length - 1];
    expect(last).toMatchObject({ kind: "text", truncated: true });
    expect(session?.entries.some((e) => e.kind === "error")).toBe(false);
  });

  it("prefers metadata agent over the title prefix", async () => {
    const s = info("s", 10, { questId, agent: "planner" }, "other:12345678");
    const { host } = stubHost([[s]], {}, {});
    const [session] = await createOpenCodeTranscript(host).transcript(questId, []);
    expect(session?.agent).toBe("planner");
  });

  it("exposes the current agent and both prompts after the same session is reused", async () => {
    const writer = info("s", 1000, { questId, agent: "writer", step: "draft" }, "writer:12345678");
    const reviewer = info("s", 1000, { questId, agent: "reviewer", step: "review" }, "quest:12345678");
    const messages: RawMessage[] = [{ type: "user", text: "Draft", time: { created: 1100 } }];
    const page = [writer];
    const { host } = stubHost([page], {}, { s: [messages] });
    const port = createOpenCodeTranscript(host);
    expect(await port.transcript(questId, [])).toMatchObject([{ sessionId: "s", agent: "writer" }]);
    page[0] = reviewer;
    messages.push({ type: "user", text: "Review", time: { created: 3000 } });
    const sessions = await port.transcript(questId, ["s"]);
    expect(sessions).toMatchObject([{ sessionId: "s", agent: "reviewer", title: "quest:12345678" }]);
    expect(sessions[0]?.entries.map((entry) => entry.ts)).toEqual([1100, 3000]);
  });
});
