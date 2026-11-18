import { describe, expect, it } from "bun:test";
import { AriseClient } from "./client.js";
import { formatWatch, formatWatcherDef } from "./watch-format.js";
import { parseParamFlags } from "./watch-command.js";

describe("watch command", () => {
  it("parses repeated --param flags", () => {
    expect(parseParamFlags(["namespace=dev", "filter=a=b"])).toEqual({ namespace: "dev", filter: "a=b" });
    expect(() => parseParamFlags(["broken"])).toThrow("KEY=VALUE");
  });

  it("formats watches and watcher definitions", () => {
    const line = formatWatch(
      {
        id: "abcdef12-0000",
        short: "abcdef12",
        watcherId: "k8s-pods",
        params: { namespace: "dev" },
        origin: "agent",
        questId: null,
        sessionId: "ses_1",
        everyMs: 60_000,
        expiresAt: 1_000_000 + 30 * 60_000,
        status: "active",
        stopReason: null,
        lastError: null,
        runs: 2,
        nextRunAt: null,
        lastRun: { id: "r", status: "success", startedAt: 1, finishedAt: 2, detail: "", events: 0 },
      },
      1_000_000,
    );
    expect(line).toContain("abcdef12");
    expect(line).toContain("namespace=dev");
    expect(line).toContain("every 1m");
    expect(line).toContain("30m left");
    expect(line).toContain("session ses_1");
    const def = formatWatcherDef({
      id: "k8s-pods",
      source: "user",
      enabled: true,
      problems: [],
      value: {
        description: "pod health",
        every: "1m",
        ttlMin: 120,
        deliver: ["local"],
        params: [
          { name: "namespace", description: "", required: true },
          { name: "level", description: "", required: false, default: "ERROR" },
        ],
        background: [],
      },
    });
    expect(def).toContain("namespace* level=ERROR");
  });

  it("posts a watch with params, ttl and binding", async () => {
    let seen: { url: string; method: string; body: string } | undefined;
    const c = new AriseClient({
      baseUrl: "http://x",
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, method: init.method ?? "", body: init.body as string };
        return new Response(JSON.stringify({ created: true, watch: {} }), { status: 200 });
      }) as never,
    });
    await c.addWatch({ watcher: "k8s-pods", params: { namespace: "dev" }, ttlMin: 30, session: "ses_1", origin: "agent" });
    expect(seen?.url).toBe("http://x/api/watches");
    expect(JSON.parse(seen?.body ?? "{}")).toEqual({
      watcher: "k8s-pods",
      params: { namespace: "dev" },
      ttlMin: 30,
      session: "ses_1",
      origin: "agent",
    });
  });
});
