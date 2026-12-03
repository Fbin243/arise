import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { ProviderAuthFlow } from "./provider-auth-flow.js";
import { providerProfiles } from "./provider-profiles.js";
import type { OauthStatus } from "@arise/sdk/ports";
import { ClaudeLogin } from "./claude-login.js";
import { ClaudeAccounts } from "./claude-accounts.js";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

function setup(native?: ClaudeLogin, accounts?: ClaudeAccounts) {
  let status: OauthStatus = { status: "pending" };
  const credentials = [
    { id: "old", integrationID: "test", label: "Personal", active: true, value: { type: "key", key: "old-secret" } },
    { id: "standby", integrationID: "test", label: "Standby", active: false, value: { type: "key", key: "other-secret" } },
  ];
  let staging = "";
  let failure = "";
  const calls: string[] = [];
  function activate(path: string) {
    for (const credential of credentials) credential.active = path.endsWith(`/${credential.id}/activate`);
  }
  function createProfile(provider: string, id: string, body: string) {
    for (const credential of credentials) {
      if (credential.integrationID === provider) credential.active = false;
    }
    const input: { label: string } = JSON.parse(body);
    const created = credentials.some((entry) => entry.id === id) ? `${id}-${credentials.length}` : id;
    credentials.push({ id: created, integrationID: provider, label: input.label, active: true, value: { type: "key", key: "new-secret" } });
  }
  function mutate(path: string, method: string, body: string) {
    if (method === "PATCH") {
      const credential = credentials.find((entry) => path.endsWith(entry.id));
      if (credential) credential.label = JSON.parse(body).label;
    }
    if (path.endsWith("/activate")) activate(path);
    if (method === "DELETE" && path.includes("/credential/")) {
      const index = credentials.findIndex((credential) => path.endsWith(credential.id));
      if (index >= 0) credentials.splice(index, 1);
    }
  }
  function connect(path: string, method: string, body: string): Response | null {
    if (method !== "POST") return null;
    if (path.endsWith("/oauth")) {
      const input: { label: string } = JSON.parse(body);
      staging = input.label;
      return Response.json({
        data: { attemptID: "attempt", url: "https://login.test", mode: "auto", instructions: "Sign in", time: {} },
      });
    }
    if (path.endsWith("/external")) createProfile("claude-agent", "native", body);
    if (path.endsWith("/key")) createProfile("test", "fresh", body);
    return null;
  }
  const client = OpenCode.make({
    baseUrl: "http://runtime.test",
    fetch: Object.assign(
      async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const path = new URL(String(url)).pathname;
        const method = init?.method ?? "GET";
        const body = String(init?.body);
        calls.push(`${method} ${path}`);
        if (`${method} ${path}` === failure) return Response.json({ message: "Save failed" }, { status: 500 });
        if (path === "/api/credential") {
          if (method === "POST") createProfile("claude-agent", "native", body);
          return Response.json({ data: credentials });
        }
        if (path === "/api/integration") return Response.json({ data: [] });
        const connected = connect(path, method, body);
        if (connected) return connected;
        if (path.endsWith("/attempt") && method === "GET") return Response.json({ data: status });
        mutate(path, method, body);
        return new Response(null, { status: 204 });
      },
      { preconnect: fetch.preconnect },
    ),
  });
  const host = {
    ...client,
    sessions: client.session,
    close: async () => undefined,
    checkClaudeConnection: async () => undefined,
    ...(native ? { claudeLogin: native } : {}),
    ...(accounts
      ? {
          nativeAccounts: accounts,
          withProvider: <T>(_provider: string, _credential: string | undefined, run: () => Promise<T>) => run(),
        }
      : {}),
  };
  return {
    flow: new ProviderAuthFlow(host),
    host,
    manager: providerProfiles(host),
    calls,
    credentials,
    fail: (path: string) => {
      failure = path;
    },
    status: (value: OauthStatus) => {
      status = value;
    },
    created: () => {
      for (const credential of credentials) credential.active = false;
      credentials.push({ id: "fresh", integrationID: "test", label: staging, active: true, value: { type: "key", key: "fresh-secret" } });
    },
  };
}

test("replacement keeps old auth until successful completion, hides staged profiles and is idempotent", async () => {
  const fixture = setup();
  const attempt = await fixture.flow.connect("test", { kind: "oauth", methodId: "web", replaceProfile: "old", label: "Home" });
  expect(attempt?.attemptId).toBe("attempt");
  const pending = { kind: "oauth" as const, attemptId: "attempt" };
  expect((await fixture.flow.status("test", pending)).status).toBe("pending");
  expect(fixture.credentials.some((credential) => credential.id === "old")).toBe(true);
  fixture.created();
  expect((await fixture.manager.list()).map((profile) => profile.id)).toEqual(["old", "standby"]);
  fixture.status({ status: "complete" });
  expect(await Promise.all([fixture.flow.status("test", pending), fixture.flow.status("test", pending)])).toEqual([
    { status: "complete" },
    { status: "complete" },
  ]);
  expect(fixture.credentials.map((credential) => credential.id)).toEqual(["standby", "fresh"]);
  expect(fixture.credentials.find((credential) => credential.id === "fresh")?.label).toBe("Home");
  await fixture.flow.status("test", pending);
  expect(fixture.calls.filter((call) => call === "DELETE /api/credential/old")).toHaveLength(1);
  await expect(fixture.flow.status("other", pending)).rejects.toThrow("another provider");
  expect(JSON.stringify(await fixture.manager.list())).not.toContain("fresh-secret");
});

test("both native login paths gate before commands, allocation or credential mutation", async () => {
  const native = new ClaudeLogin(
    () => {
      throw new Error("Must not spawn");
    },
    () => {
      throw new Error("Must not allocate");
    },
  );
  const fixture = setup(native);
  fixture.host.checkClaudeConnection = async () => {
    throw new Error("Runtime incompatible: POST /api/integration/claude-agent/connect/external");
  };
  for (const methodId of ["claude-login", "claude-login-existing"]) {
    await expect(fixture.flow.connect("claude-agent", { kind: "command", methodId })).rejects.toThrow("Runtime incompatible");
  }
  expect(fixture.calls).toEqual([]);
  expect(fixture.credentials).toHaveLength(2);
});

test("cancelling a third isolated login retains both existing native accounts and the active account", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-auth-cancel-"));
  try {
    const accounts = new ClaudeAccounts(root);
    let pending = false;
    const cancelled = Promise.withResolvers<number>();
    const native = new ClaudeLogin(
      () => ({
        stdout: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}'));
            controller.close();
          },
        }),
        stderr: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        }),
        exited: pending ? cancelled.promise : Promise.resolve(0),
        kill: () => cancelled.resolve(1),
      }),
      () => join(accounts.root, crypto.randomUUID(), "claude"),
    );
    const fixture = setup(native, accounts);
    for (const label of ["One", "Two"]) {
      const attempt = await fixture.flow.connect("claude-agent", { kind: "command", methodId: "claude-login", label });
      if (attempt === null) throw new Error("Expected native login");
      await Bun.sleep(5);
      expect((await fixture.flow.status("claude-agent", attempt)).status).toBe("complete");
    }
    const saved = fixture.credentials.filter((credential) => credential.integrationID === "claude-agent");
    const directories = saved.map((credential) => accounts.directory(credential.id));
    expect(new Set(directories).size).toBe(2);
    expect(directories.every((directory) => directory !== undefined)).toBe(true);
    const active = saved.find((credential) => credential.active)?.id;
    pending = true;
    const third = await fixture.flow.connect("claude-agent", { kind: "command", methodId: "claude-login" });
    if (third === null) throw new Error("Expected pending login");
    await fixture.flow.cancel("claude-agent", third);
    expect(fixture.credentials.filter((credential) => credential.integrationID === "claude-agent")).toHaveLength(2);
    expect(fixture.credentials.find((credential) => credential.integrationID === "claude-agent" && credential.active)?.id).toBe(active);
    expect(saved.map((credential) => accounts.directory(credential.id))).toEqual(directories);
    await native.close();
  } finally {
    await rm(root, { recursive: true });
  }
});

test("isolated native authentication registers only a verified account namespace, never the shared external login", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-auth-flow-"));
  try {
    const accounts = new ClaudeAccounts(root);
    const directory = join(accounts.root, crypto.randomUUID(), "claude");
    const commands: (string | undefined)[] = [];
    const native = new ClaudeLogin(
      (_args, _timeout, namespace) => {
        commands.push(namespace);
        return {
          stdout: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max"}'));
              controller.close();
            },
          }),
          stderr: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.close();
            },
          }),
          exited: Promise.resolve(0),
          kill() {
            throw new Error("Completed fake process");
          },
        };
      },
      () => directory,
    );
    const fixture = setup(native, accounts);
    const attempt = await fixture.flow.connect("claude-agent", { kind: "command", methodId: "claude-login", label: "Isolated" });
    if (attempt === null) throw new Error("Expected native login");
    await Bun.sleep(5);
    expect((await fixture.flow.status("claude-agent", attempt)).status).toBe("complete");
    expect(accounts.directory("native")).toBe(directory);
    expect(commands.every((namespace) => namespace === directory)).toBe(true);
    expect(fixture.calls).toContain("POST /api/credential");
    expect(fixture.calls.some((call) => call.endsWith("/external"))).toBe(false);
    await native.close();
  } finally {
    await rm(root, { recursive: true });
  }
});

test("an isolated login cannot be saved without native runtime routing", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-auth-unavailable-"));
  try {
    const accounts = new ClaudeAccounts(root);
    const native = new ClaudeLogin(
      () => ({
        stdout: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}'));
            controller.close();
          },
        }),
        stderr: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        }),
        exited: Promise.resolve(0),
        kill() {
          throw new Error("Fake process finished");
        },
      }),
      () => join(accounts.root, crypto.randomUUID(), "claude"),
    );
    const fixture = setup(native, accounts);
    delete fixture.host.withProvider;
    const attempt = await fixture.flow.connect("claude-agent", { kind: "command", methodId: "claude-login" });
    if (attempt === null) throw new Error("Expected native attempt");
    await Bun.sleep(5);
    expect((await fixture.flow.status("claude-agent", attempt)).status).toBe("failed");
    expect(fixture.credentials.map((credential) => credential.id)).toEqual(["old", "standby"]);
    expect(fixture.calls).not.toContain("POST /api/credential");
    await native.close();
  } finally {
    await rm(root, { recursive: true });
  }
});

test("failed finalization rolls back new synchronous and asynchronous credentials without replacing old auth", async () => {
  const fixture = setup();
  fixture.fail("PATCH /api/credential/fresh");
  await expect(fixture.flow.connect("test", { kind: "key", methodId: "key", key: "new-secret", replaceProfile: "old" })).rejects.toThrow();
  expect(fixture.credentials.map((credential) => credential.id)).toEqual(["old", "standby"]);
  expect(fixture.credentials.find((credential) => credential.active)?.id).toBe("old");
  expect(fixture.manager.connecting.size).toBe(0);
  const attempt = await fixture.flow.connect("test", { kind: "oauth", methodId: "web", replaceProfile: "old" });
  if (!attempt) throw new Error("Expected sign-in attempt");
  fixture.created();
  fixture.status({ status: "complete" });
  expect((await fixture.flow.status("test", attempt)).status).toBe("failed");
  expect(fixture.credentials.map((credential) => credential.id)).toEqual(["old", "standby"]);
  expect(fixture.calls).not.toContain("DELETE /api/credential/old");
  expect(fixture.manager.connecting.size).toBe(0);
});

test("failed, cancelled and invalid replacements keep old auth, reject overlapping attempts and never delete another provider", async () => {
  const fixture = setup();
  await expect(fixture.flow.connect("other", { kind: "oauth", methodId: "web", replaceProfile: "old" })).rejects.toThrow("does not belong");
  const pending = { kind: "oauth" as const, attemptId: "attempt" };
  await fixture.flow.connect("test", { kind: "oauth", methodId: "web", replaceProfile: "old" });
  expect((await fixture.flow.connect("test", { kind: "oauth", methodId: "web" }))?.instructions).toContain("Resuming");
  expect(fixture.calls.filter((call) => call.endsWith("/oauth"))).toHaveLength(1);
  await expect(fixture.flow.cancel("other", pending)).rejects.toThrow("another provider");
  fixture.status({ status: "failed", message: "Denied" });
  expect((await fixture.flow.status("test", pending)).status).toBe("failed");
  expect(fixture.credentials).toHaveLength(2);
  await fixture.flow.cancel("test", pending);
  await fixture.flow.connect("test", { kind: "oauth", methodId: "web" });
  await fixture.flow.cancel("test", pending);
  expect(fixture.calls.some((call) => call.startsWith("DELETE /api/credential"))).toBe(false);
  expect(fixture.manager.connecting.size).toBe(0);
});

test("re-authenticating a standby profile restores the previously active profile", async () => {
  const fixture = setup();
  await fixture.flow.connect("test", { kind: "oauth", methodId: "web", replaceProfile: "standby" });
  fixture.created();
  fixture.status({ status: "complete" });
  await fixture.flow.status("test", { kind: "oauth", attemptId: "attempt" });
  expect(fixture.credentials.find((credential) => credential.active)?.id).toBe("old");
  expect(fixture.credentials.find((credential) => credential.id === "fresh")?.label).toBe("Standby");
  expect(fixture.credentials.some((credential) => credential.id === "standby")).toBe(false);
});

test("official Claude login must finish and verify Pro or Max before a native profile is created", async () => {
  const exit = Promise.withResolvers<number>();
  const stream = () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    });
  const native = new ClaudeLogin((args) => ({
    stdout:
      args[1] === "login"
        ? stream()
        : new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}'));
              controller.close();
            },
          }),
    stderr: stream(),
    exited: args[1] === "login" ? exit.promise : Promise.resolve(0),
    kill() {
      exit.resolve(1);
    },
  }));
  const fixture = setup(native);
  const attempt = await fixture.flow.connect("claude-agent", { kind: "command", methodId: "claude-login", label: "My Pro" });
  if (!attempt) throw new Error("Expected a native sign-in attempt");
  expect((await fixture.flow.status("claude-agent", attempt)).status).toBe("pending");
  expect(fixture.credentials.some((credential) => credential.integrationID === "claude-agent")).toBe(false);
  exit.resolve(0);
  await Bun.sleep(5);
  expect((await fixture.flow.status("claude-agent", attempt)).status).toBe("complete");
  expect(fixture.credentials.find((credential) => credential.integrationID === "claude-agent")?.label).toBe("My Pro");
  await fixture.flow.status("claude-agent", attempt);
  expect(fixture.calls.filter((call) => call.endsWith("/external"))).toHaveLength(1);
  await native.close();
});

test("cancelling after a staged credential appeared removes only that new credential and restores old active auth", async () => {
  const fixture = setup();
  const attempt = await fixture.flow.connect("test", { kind: "oauth", methodId: "web", replaceProfile: "old" });
  if (!attempt) throw new Error("Expected a sign-in attempt");
  fixture.created();
  await fixture.flow.cancel("test", attempt);
  expect(fixture.credentials.map((credential) => credential.id)).toEqual(["old", "standby"]);
  expect(fixture.credentials.find((credential) => credential.active)?.id).toBe("old");
  expect(fixture.manager.connecting.size).toBe(0);
  expect(fixture.calls).not.toContain("DELETE /api/credential/old");
});

test("using an existing native session verifies the subscription without starting a new login", async () => {
  let valid = true;
  const commands: string[][] = [];
  const native = new ClaudeLogin((args) => {
    commands.push(args);
    return {
      stdout: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(JSON.stringify({ loggedIn: valid, authMethod: "claude.ai", subscriptionType: "max" })),
          );
          controller.close();
        },
      }),
      stderr: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.close();
        },
      }),
      exited: Promise.resolve(0),
      kill() {
        throw new Error("Unexpected login process");
      },
    };
  });
  const fixture = setup(native);
  valid = false;
  await expect(fixture.flow.connect("claude-agent", { kind: "external", methodId: "claude-login-existing" })).rejects.toThrow("Pro or Max");
  expect(fixture.credentials.some((credential) => credential.integrationID === "claude-agent")).toBe(false);
  valid = true;
  expect(
    await fixture.flow.connect("claude-agent", { kind: "external", methodId: "claude-login-existing", label: "Existing Max" }),
  ).toBeNull();
  expect(fixture.credentials.find((credential) => credential.integrationID === "claude-agent")?.label).toBe("Existing Max");
  expect(commands.every((args) => args.join(" ") === "auth status --json")).toBe(true);
});

test.each(["label", "binding", "replacement"])("native %s failure rolls back and permits a clean retry", async (failure) => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-save-"));
  const cleaned: string[] = [];
  let next = 0;
  const accounts = new ClaudeAccounts(root);
  const native = new ClaudeLogin(
    () => ({
      stdout: new Blob(['{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}']).stream(),
      stderr: new Blob([]).stream(),
      exited: Promise.resolve(0),
      kill() {
        throw new Error("Completed process");
      },
    }),
    () => {
      next += 1;
      return join(accounts.root, crypto.randomUUID(), "claude");
    },
    (directory) => {
      cleaned.push(directory);
    },
  );
  const fixture = setup(native, accounts);
  try {
    const first = await fixture.flow.connect("claude-agent", { kind: "command", methodId: "claude-login", label: "Saved" });
    if (!first) throw new Error("Missing login");
    await Bun.sleep(5);
    expect((await fixture.flow.status("claude-agent", first)).status).toBe("complete");
    const savedDirectory = accounts.directory("native");
    const bind = accounts.bind.bind(accounts);
    if (failure === "binding")
      accounts.bind = () => {
        throw new Error("Routing write failed");
      };
    fixture.fail(failure === "replacement" ? "DELETE /api/credential/native" : "PATCH /api/credential/native-3");
    const failed = await fixture.flow.connect("claude-agent", {
      kind: "command",
      methodId: "claude-login",
      ...(failure === "replacement" ? { replaceProfile: "native" } : {}),
    });
    if (!failed) throw new Error("Missing login");
    await Bun.sleep(5);
    const failedDirectory = native.directory(failed.attemptId);
    if (!failedDirectory) throw new Error("Missing failed attempt directory");
    expect((await fixture.flow.status("claude-agent", failed)).status).toBe("failed");
    expect(cleaned).toContain(failedDirectory);
    expect(accounts.directory("native-3")).toBeUndefined();
    expect(accounts.directory("native")).toBe(savedDirectory);
    expect(fixture.credentials.filter((item) => item.integrationID === "claude-agent").map((item) => item.id)).toEqual(["native"]);
    expect(fixture.credentials.find((item) => item.integrationID === "claude-agent" && item.active)?.id).toBe("native");
    fixture.fail("");
    accounts.bind = bind;
    const retry = await fixture.flow.connect("claude-agent", { kind: "command", methodId: "claude-login" });
    if (!retry) throw new Error("Missing retry");
    await Bun.sleep(5);
    expect((await fixture.flow.status("claude-agent", retry)).status).toBe("complete");
    await native.close();
    expect(cleaned).not.toContain(savedDirectory);
    expect(next).toBe(3);
  } finally {
    await native.close();
    await rm(root, { recursive: true });
  }
});
