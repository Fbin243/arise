import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAccounts } from "./claude-accounts.js";
import { ClaudeLogin } from "./claude-login.js";
import { validateClaude } from "./claude-preparation.js";
import { ProviderAuthFlow } from "./provider-auth-flow.js";
import type { Host } from "./opencode-client.js";

interface Credential {
  id: string;
  integrationID: string;
  label: string;
  active: boolean;
  value: { type: string; key: string };
}

function updateCredentials(credentials: Credential[], path: string, init?: RequestInit): void {
  if (init?.method === "DELETE")
    credentials.splice(
      credentials.findIndex((item) => path.endsWith(item.id)),
      1,
    );
  if (path.endsWith("/activate")) {
    for (const item of credentials) item.active = path.endsWith(`/${item.id}/activate`);
  }
  if (init?.method === "PATCH") {
    const item = credentials.find((entry) => path.endsWith(entry.id));
    if (item) item.label = JSON.parse(String(init.body)).label;
  }
}

function fixture(root: string) {
  const accounts = new ClaudeAccounts(root);
  const old = join(accounts.root, crypto.randomUUID(), "claude");
  const directory = join(accounts.root, crypto.randomUUID(), "claude");
  accounts.bind("old", old);
  const removed: string[] = [];
  const credentials: Credential[] = [
    { id: "old", integrationID: "claude-agent", label: "Personal", active: true, value: { type: "key", key: "secret" } },
  ];
  const calls: string[] = [];
  const client = OpenCode.make({
    baseUrl: "http://runtime.test",
    fetch: Object.assign(
      async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const path = new URL(String(url)).pathname;
        calls.push(`${init?.method ?? "GET"} ${path}`);
        if (path === "/api/credential" && init?.method === "POST") {
          const body: { label: string } = JSON.parse(String(init.body));
          for (const item of credentials) item.active = false;
          credentials.push({
            ...credentials[0],
            id: "fresh",
            integrationID: "claude-agent",
            label: body.label,
            active: true,
            value: { type: "key", key: "new" },
          });
        }
        updateCredentials(credentials, path, init);
        if (path === "/api/credential") return Response.json({ data: credentials });
        return new Response(null, { status: 204 });
      },
      { preconnect: fetch.preconnect },
    ),
  });
  const native = new ClaudeLogin(
    () => ({
      stdout: new Blob(['{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}']).stream(),
      stderr: new Blob([]).stream(),
      exited: Promise.resolve(0),
      kill: () => {
        throw new Error("Already exited");
      },
    }),
    () => directory,
    (owned) => removed.push(owned),
  );
  const host: Host = {
    ...client,
    sessions: client.session,
    close: async () => undefined,
    nativeAccounts: accounts,
    claudeLogin: native,
    prepareNative: async () => undefined,
    withProvider: async (_provider, _credential, run) => run(),
  };
  return { accounts, old, directory, removed, credentials, calls, host, native, flow: new ProviderAuthFlow(host) };
}

test("native worker 404 survives public connection status while unrelated save errors remain redacted", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-auth-diagnostics-"));
  const state = fixture(root);
  try {
    const worker: Host = {
      ...state.host,
      credential: { ...state.host.credential, list: async () => [] },
      endpoint: {
        url: "http://runtime.test",
        headers: { authorization: "secret-header" },
        request: Object.assign(
          async (input: Parameters<typeof fetch>[0]) =>
            new URL(String(input)).pathname.endsWith("/external")
              ? new Response("private authentication output", { status: 404 })
              : Response.json({ data: { id: "claude-agent", methods: [{ id: "claude-login", type: "external" }] } }),
          {
            preconnect: fetch.preconnect,
          },
        ),
      },
    };
    state.host.prepareNative = () =>
      validateClaude(
        async () => worker,
        () => undefined,
      );
    const attempt = await state.flow.connect("claude-agent", { kind: "command", methodId: "claude-login", replaceProfile: "old" });
    if (attempt === null) throw new Error("Missing attempt");
    await Bun.sleep(5);
    const result = await state.flow.status("claude-agent", attempt);
    expect(result.status).toBe("failed");
    expect(result.message).toContain("/api/integration/claude-agent/connect/external failed (HTTP 404)");
    expect(JSON.stringify(result)).not.toMatch(/secret-header|private authentication output/);
    expect(state.credentials.map((item) => item.id)).toEqual(["old"]);
    state.host.prepareNative = async () => undefined;
    state.host.credential.update = async () => {
      throw new Error("private authentication output");
    };
    const next = await state.flow.connect("claude-agent", { kind: "command", methodId: "claude-login", replaceProfile: "old" });
    if (next === null) throw new Error("Missing retry");
    await Bun.sleep(5);
    expect((await state.flow.status("claude-agent", next)).message).toBe(
      "The new authentication could not be saved. The previous profile was kept.",
    );
  } finally {
    await state.native.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("binding write failure during replacement preserves the original credential and routing", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-bind-replacement-"));
  const state = fixture(root);
  const file = join(root, "native-accounts.json");
  try {
    await rename(file, `${file}.backup`);
    await mkdir(file);
    const attempt = await state.flow.connect("claude-agent", { kind: "command", methodId: "claude-login", replaceProfile: "old" });
    if (attempt === null) throw new Error("Missing attempt");
    await Bun.sleep(5);
    expect((await state.flow.status("claude-agent", attempt)).status).toBe("failed");
    expect(state.calls).not.toContain("DELETE /api/credential/old");
    expect(state.credentials.map((item) => [item.id, item.active])).toEqual([["old", true]]);
    expect(state.accounts.directory("old")).toBe(state.old);
    expect(state.accounts.directory("fresh")).toBeUndefined();
    expect(state.removed).toEqual([state.directory]);
    await rm(file, { recursive: true });
    await rename(`${file}.backup`, file);
    expect(new ClaudeAccounts(root).directory("old")).toBe(state.old);
    expect(new ClaudeAccounts(root).directory("fresh")).toBeUndefined();
  } finally {
    await state.native.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("failed old-credential removal rolls back the staged binding on disk and retains old auth", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-bind-rollback-"));
  const state = fixture(root);
  const remove = state.host.credential.remove;
  state.host.credential.remove = async (input) => {
    if (input.credentialID === "old") throw new Error("private removal error");
    await remove(input);
  };
  try {
    const attempt = await state.flow.connect("claude-agent", { kind: "command", methodId: "claude-login", replaceProfile: "old" });
    if (attempt === null) throw new Error("Missing attempt");
    await Bun.sleep(5);
    expect((await state.flow.status("claude-agent", attempt)).status).toBe("failed");
    expect(state.credentials.map((item) => [item.id, item.active])).toEqual([["old", true]]);
    expect(state.accounts.directory("fresh")).toBeUndefined();
    expect(new ClaudeAccounts(root).directory("fresh")).toBeUndefined();
    expect(new ClaudeAccounts(root).directory("old")).toBe(state.old);
    expect(state.removed).toEqual([state.directory]);
  } finally {
    await state.native.close();
    await rm(root, { recursive: true, force: true });
  }
});
