import { describe, expect, it } from "bun:test";
import { AriseApi } from "./api.js";
import { formatQuestLine, formatWorktree } from "./format.js";

const ACCEPTED = { id: "abc", pipeline: "p", route: { by: "static" as const, rule: "0" } };

describe("client", () => {
  it("requests and prints a one-time dashboard URL without exposing the API token", async () => {
    let seen = "";
    const client = new AriseApi({
      baseUrl: "http://127.0.0.1:8888",
      fetchImpl: (input, init) => {
        seen = `${init?.method} ${String(input)}`;
        return Promise.resolve(Response.json({ path: "/auth?token=one-time-code" }));
      },
    });
    expect(await client.dashboardUrl()).toBe("http://127.0.0.1:8888/auth?token=one-time-code");
    expect(seen).toBe("POST http://127.0.0.1:8888/api/dashboard/login");
  });
  it("posts quests as json", async () => {
    let seen: { url: string; body: string } | undefined;
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, body: init.body as string };
        return new Response(JSON.stringify(ACCEPTED), { status: 201 });
      }) as never,
    });
    expect(await c.start("r", "do it")).toEqual(ACCEPTED);
    expect(String(seen?.url)).toBe("http://localhost/api/requests");
    expect(JSON.parse(seen?.body ?? "{}")).toEqual({ repo: "r", text: "do it", source: "cli" });
  });

  it("posts quests without a repo and with labels", async () => {
    let body = "";
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: (async (_url: string, init: RequestInit) => {
        body = init.body as string;
        return new Response(JSON.stringify(ACCEPTED), { status: 201 });
      }) as never,
    });
    await c.start(undefined, "do it", { labels: { team: "support" }, source: "mcp", pipeline: "p" });
    expect(JSON.parse(body)).toEqual({ text: "do it", source: "mcp", pipeline: "p", labels: { team: "support" } });
  });

  it("marks quests that have no repository in the status line", () => {
    const quest = {
      id: "abcdef123456",
      title: "t",
      branch: null,
      stage: "build",
      status: "working",
      lane: "working" as const,
      costUsd: 0,
      needsHumanReason: null,
      facts: {},
    };
    expect(formatQuestLine({ ...quest, repoId: null })).toContain("[no repo]");
    expect(formatQuestLine({ ...quest, repoId: "r1" })).not.toContain("[no repo]");
    expect(formatQuestLine(quest)).not.toContain("[no repo]");
  });

  it("posts script tests with every arg and env entry", async () => {
    let body = "";
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: (async (_url: string, init: RequestInit) => {
        body = init.body as string;
        return new Response(JSON.stringify({ ok: true, result: { kind: "silent" } }), { status: 200 });
      }) as never,
    });
    await c.testScript({ run: "s.sh", kind: "cron", input: {}, args: ["a", "b"], env: { K: "v" } });
    expect(JSON.parse(body)).toEqual({ run: "s.sh", kind: "cron", input: {}, args: ["a", "b"], env: { K: "v" } });
  });

  it("surfaces api errors", async () => {
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: async () => new Response(JSON.stringify({ error: "nope" }), { status: 400 }),
    });
    await expect(c.quests()).rejects.toThrow("nope");
  });

  it("formats quest lines with themed lanes", () => {
    const line = formatQuestLine({
      id: "12345678-aaaa",
      title: "t",
      status: "needs_input",
      facts: { "pr.number": 3 },
      lane: "needs_you",
      costUsd: 1.5,
      needsHumanReason: "why",
    });
    expect(line).toContain("Penalty zone");
    expect(line).toContain("PR#3");
    expect(line).toContain("(why)");
  });

  it("lists worktrees", async () => {
    let url = "";
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: (async (u: string) => {
        url = u;
        return new Response(JSON.stringify([{ dir: "/w/a", branch: "arise/a", head: "1", current: true, usedBy: null }]), { status: 200 });
      }) as never,
    });
    const list = await c.worktrees("q1");
    expect(url).toBe("http://localhost/api/quests/q1/worktrees");
    expect(formatWorktree(list[0] ?? { dir: "", branch: null, head: "", current: false, usedBy: null })).toBe("* arise/a  /w/a");
  });

  it("formats used and detached worktrees", () => {
    expect(formatWorktree({ dir: "/w/b", branch: null, head: "1", current: false, usedBy: "12345678-x" })).toBe(
      "  detached  /w/b  (used by 12345678)",
    );
  });

  it("switches worktrees and sends the confirm flag", async () => {
    let seen: { url: string; body: string } | undefined;
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, body: init.body as string };
        return new Response(JSON.stringify({ ok: true, worktree: "/w/a", branch: "arise/a" }), { status: 200 });
      }) as never,
    });
    expect(await c.switchWorktree("q1", "a", true)).toEqual({ needsConfirm: false, worktree: "/w/a", branch: "arise/a" });
    expect(seen).toEqual({ url: "http://localhost/api/quests/q1/worktree", body: JSON.stringify({ target: "a", confirm: true }) });
  });

  it("treats a 409 as a value, not an error", async () => {
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: async () => new Response(JSON.stringify({ needsConfirm: true, reasons: ["dirty"] }), { status: 409 }),
    });
    expect(await c.switchWorktree("q1", "a", false)).toEqual({ needsConfirm: true, reasons: ["dirty"] });
  });

  it("throws the refusal message on 422", async () => {
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: async () => new Response(JSON.stringify({ error: "target is the base branch main" }), { status: 422 }),
    });
    await expect(c.switchWorktree("q1", "a", true)).rejects.toThrow("base branch");
  });

  it("posts config validate and init", async () => {
    let seen: { url: string; body: string } | undefined;
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, body: init.body as string };
        return new Response(JSON.stringify({ ok: true, files: 1, problems: [] }), { status: 200 });
      }) as never,
    });
    expect(await c.validateConfig({ path: "/tmp/a.yaml" })).toMatchObject({ ok: true, files: 1 });
    expect(seen).toEqual({ url: "http://localhost/api/registry/validate", body: JSON.stringify({ path: "/tmp/a.yaml" }) });
    await c.initConfig({ scope: "user" });
    expect(seen?.url).toBe("http://localhost/api/registry/init");
  });
});
