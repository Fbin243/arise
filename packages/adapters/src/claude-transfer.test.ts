import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAccounts } from "./claude-accounts.js";
import { ClaudeWorkers } from "./claude-workers.js";
import { claudeRouting } from "./claude-routing.js";
import { transferClaudeSession } from "./claude-transfer.js";
import type { Host } from "./opencode-client.js";

interface Scenario {
  outcome?: string;
  exportID?: string;
  importID?: string;
  failImport?: boolean;
}

const transcript = {
  info: {
    id: "session-a",
    outcome: "failed",
    model: { providerID: "claude-agent", id: "same-model", variant: "default" },
    location: { directory: "/workspace" },
    metadata: { questId: "quest-one" },
  },
  messages: [
    { id: "user-one", type: "user", text: "original task" },
    { id: "assistant-one", type: "assistant", text: "partial progress" },
  ],
};

function transport(name: string, scenario: Scenario, calls: string[], payloads: unknown[]): Host {
  const request: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      calls.push(`${name}:${init?.method ?? "GET"}:${path}`);
      expect(new Headers(init?.headers).get("authorization")).toBe(`fake-${name}`);
      if (path.endsWith("/export")) {
        return Response.json({ data: { ...transcript, info: { ...transcript.info, id: scenario.exportID ?? "session-a" } } });
      }
      if (path.endsWith("/import")) {
        payloads.push(JSON.parse(String(init?.body)));
        if (scenario.failImport) throw new Error("transfer failed");
        return Response.json({ data: { ...transcript.info, id: scenario.importID ?? "session-a" } });
      }
      if (path.endsWith("/prompt")) return Response.json({ data: { id: "continued" } });
      return Response.json({ data: { ...transcript.info, outcome: scenario.outcome ?? "failed" } });
    },
    { preconnect: fetch.preconnect },
  );
  const url = `http://${name}.invalid`;
  const headers = { authorization: `fake-${name}` };
  const client = OpenCode.make({ baseUrl: url, fetch: request, headers });
  return { ...client, sessions: client.session, endpoint: { url, headers, request }, close: async () => undefined };
}

async function fixture(scenario: Scenario = {}) {
  const root = await mkdtemp(join(tmpdir(), "arise-native-transfer-"));
  const accounts = new ClaudeAccounts(root);
  for (const id of ["a", "b"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
  accounts.pin("session-a", "a");
  accounts.pin("unrelated", "a");
  const calls: string[] = [];
  const payloads: unknown[] = [];
  const pool = new ClaudeWorkers(
    accounts,
    (directory) => Promise.resolve(transport(directory === accounts.directory("a") ? "a" : "b", scenario, calls, payloads)),
    () => undefined,
  );
  return {
    accounts,
    calls,
    payloads,
    pool,
    move: (expected = "a", credential = "b") =>
      transferClaudeSession(accounts, (id) => pool.worker(id), { sessionID: "session-a", expected, credential }),
    restore: () => new ClaudeAccounts(root),
    close: async () => {
      await pool.close();
      await rm(root, { recursive: true });
    },
  };
}

test("transfers the complete transcript before persisting the same session on its new isolated account", async () => {
  const f = await fixture();
  try {
    await f.move();
    expect(f.payloads).toEqual([transcript]);
    expect(f.calls).toEqual([
      "a:GET:/api/session/session-a",
      "a:GET:/api/experimental/session/session-a/export",
      "b:POST:/api/experimental/session/import",
    ]);
    expect(f.restore().credential("session-a")).toBe("b");
    expect(f.accounts.credential("unrelated")).toBe("a");
    const routed = claudeRouting(transport("base", {}, f.calls, []), f.pool);
    await f.pool.withAccount("a", () => routed.sessions.prompt({ sessionID: "session-a", text: "continue" }));
    await routed.sessions.get({ sessionID: "unrelated" });
    expect(f.calls.slice(-2)).toEqual(["b:POST:/api/session/session-a/prompt", "a:GET:/api/session/unrelated"]);
  } finally {
    await f.close();
  }
});

test("failed exports, imports and identity mismatches never repin or replay the original session", async () => {
  for (const scenario of [
    { failImport: true },
    { exportID: "wrong" },
    { importID: "wrong" },
    { outcome: "succeeded" },
    { outcome: "running" },
  ]) {
    const f = await fixture(scenario);
    try {
      await expect(f.move()).rejects.toThrow();
      expect(f.restore().credential("session-a")).toBe("a");
      expect(f.accounts.credential("session-a")).toBe("a");
      expect(f.calls.some((call) => call.endsWith("/prompt"))).toBe(false);
      if (scenario.exportID !== undefined || scenario.outcome !== undefined) expect(f.payloads).toEqual([]);
    } finally {
      await f.close();
    }
  }
});

test("stale ownership, identical accounts and non-isolated destinations fail before transport", async () => {
  for (const [expected, credential] of [
    ["b", "a"],
    ["a", "a"],
    ["a", "shared"],
  ]) {
    const f = await fixture();
    try {
      await expect(f.move(expected, credential)).rejects.toThrow();
      expect(f.calls).toEqual([]);
      expect(f.restore().credential("session-a")).toBe("a");
    } finally {
      await f.close();
    }
  }
});
