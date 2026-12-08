import { expect, test } from "bun:test";
import { ClaudeLogin, claudeLoginUrl, claudeSubscription, createClaudeLogin } from "./claude-login.js";
import { mkdtemp, rm, symlink, mkdir, access } from "node:fs/promises";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

function loginProcess() {
  const exit = Promise.withResolvers<number>();
  let output: ReadableStreamDefaultController<Uint8Array> | undefined;
  const process = {
    stdout: new ReadableStream<Uint8Array>({
      start(controller) {
        output = controller;
      },
    }),
    stderr: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    }),
    exited: exit.promise,
    kill() {
      output?.close();
      exit.resolve(1);
    },
  };
  return {
    process,
    write: (text: string) => output?.enqueue(new TextEncoder().encode(text)),
    finish: (code: number) => {
      output?.close();
      exit.resolve(code);
    },
  };
}

function authenticated(value: unknown, code = 0) {
  return {
    stdout: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(value)));
        controller.close();
      },
    }),
    stderr: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    }),
    exited: Promise.resolve(code),
    kill() {
      throw new Error("Completed status process cannot be killed");
    },
  };
}

test("only official Claude subscription login is accepted and only official URLs are exposed", () => {
  for (const subscriptionType of ["pro", "max", "team", "enterprise"])
    expect(claudeSubscription({ loggedIn: true, authMethod: "claude.ai", subscriptionType })).toBe(true);
  for (const value of [
    null,
    {},
    { loggedIn: false },
    { loggedIn: true, authMethod: "api_key", subscriptionType: "pro" },
    { loggedIn: true, authMethod: "claude.ai", subscriptionType: "free" },
    { loggedIn: true, authMethod: "claude.ai", subscriptionType: ["enterprise"] },
    { loggedIn: false, authMethod: "claude.ai", subscriptionType: "enterprise" },
    { loggedIn: true, authMethod: "api_key", subscriptionType: "enterprise" },
    { loggedIn: true, authMethod: "claude.ai" },
  ]) {
    expect(claudeSubscription(value)).toBe(false);
  }
  expect(claudeLoginUrl("Open https://claude.ai/oauth/authorize?state=test")).toBe("https://claude.ai/oauth/authorize?state=test");
  expect(
    claudeLoginUrl("https://claude.ai.evil.test/oauth/authorize https://console.anthropic.com/settings https://evil.test"),
  ).toBeUndefined();
  expect(claudeLoginUrl("https://[bad")).toBeUndefined();
});

test("Enterprise status verifies through the CLI boundary and invalid subscriptions stay rejected", async () => {
  for (const subscriptionType of ["enterprise", "team"]) {
    const calls: string[][] = [];
    const login = new ClaudeLogin((args) => {
      calls.push(args);
      return authenticated({ loggedIn: true, authMethod: "claude.ai", subscriptionType });
    });
    await login.check("/isolated/claude");
    expect(calls).toEqual([["auth", "status", "--json"]]);
    await login.close();
  }
  for (const value of [
    {},
    { loggedIn: true, authMethod: "claude.ai", subscriptionType: "free" },
    { loggedIn: false, authMethod: "claude.ai", subscriptionType: "enterprise" },
    { loggedIn: true, authMethod: "api_key", subscriptionType: "enterprise" },
  ]) {
    const login = new ClaudeLogin(() => authenticated(value));
    await expect(login.check()).rejects.toThrow("Enterprise subscription");
    await login.close();
  }
});

test("status stream failure waits for process exit before owned directory cleanup", async () => {
  const process = loginProcess();
  const exit = Promise.withResolvers<number>();
  const removed: string[] = [];
  const native = new ClaudeLogin(
    (args) =>
      args[1] === "login"
        ? process.process
        : {
            ...authenticated({}),
            stdout: new ReadableStream<Uint8Array>({
              start(controller) {
                controller.error(new Error("sensitive output"));
              },
            }),
            exited: exit.promise,
          },
    () => "/owned/attempt/claude",
    (directory) => removed.push(directory),
  );
  const attempt = native.start();
  process.finish(0);
  await Bun.sleep(0);
  expect(removed).toEqual([]);
  exit.resolve(1);
  await Bun.sleep(0);
  expect(native.status(attempt.attemptId).status).toBe("failed");
  expect(removed).toEqual(["/owned/attempt/claude"]);
  expect(JSON.stringify(native.status(attempt.attemptId))).not.toContain("sensitive");
  await native.close();
});

test("spawn failure removes only the newly allocated UUID directory and retries allocate fresh state", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-login-owned-"));
  const historical = join(root, crypto.randomUUID(), "claude");
  await mkdir(historical, { recursive: true });
  const owned: string[] = [];
  try {
    const native = new ClaudeLogin(
      () => {
        throw new Error("spawn failed");
      },
      () => {
        const directory = join(root, crypto.randomUUID(), "claude");
        mkdirSync(directory, { recursive: true });
        owned.push(directory);
        return directory;
      },
      (directory) => rmSync(dirname(directory), { recursive: true, force: true }),
    );
    expect(() => native.start()).toThrow("spawn failed");
    expect(() => native.start()).toThrow("spawn failed");
    expect(new Set(owned).size).toBe(2);
    for (const directory of owned)
      expect(
        await access(dirname(directory)).then(
          () => true,
          () => false,
        ),
      ).toBe(false);
    expect(await access(historical).then(() => true)).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("failed auth, cancellation and shutdown remove attempt-owned directories after exit, while saved accounts remain", async () => {
  const removed: string[] = [];
  const processes: ReturnType<typeof loginProcess>[] = [];
  let count = 0;
  const native = new ClaudeLogin(
    (args) => {
      if (args[1] !== "login") return authenticated({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" });
      const process = loginProcess();
      processes.push(process);
      return process.process;
    },
    () => `/owned/${++count}/claude`,
    (directory) => removed.push(directory),
  );
  const failed = native.start();
  processes[0]?.finish(1);
  await Bun.sleep(5);
  expect(native.status(failed.attemptId).status).toBe("failed");
  expect(removed).toEqual(["/owned/1/claude"]);
  await native.cancel(failed.attemptId);
  expect(removed).toHaveLength(1);
  const saved = native.start();
  processes[1]?.finish(0);
  await Bun.sleep(5);
  native.retain(saved.attemptId);
  const cancelled = native.start();
  await native.cancel(cancelled.attemptId);
  await native.cancel(cancelled.attemptId);
  expect(removed).toEqual(["/owned/1/claude", "/owned/3/claude"]);
  native.start();
  await native.close();
  expect(removed).toEqual(["/owned/1/claude", "/owned/3/claude", "/owned/4/claude"]);
  expect(() => native.start()).toThrow("closed");
});

test("shutdown and cancellation wait for in-flight profile persistence and never delete transferred ownership", async () => {
  const removed: string[] = [];
  const login = loginProcess();
  const native = new ClaudeLogin(
    (args) => (args[1] === "login" ? login.process : authenticated({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" })),
    () => "/owned/uuid/claude",
    (directory) => removed.push(directory),
  );
  const attempt = native.start();
  login.finish(0);
  await Bun.sleep(5);
  const gate = Promise.withResolvers<void>();
  const saving = native.persist(attempt.attemptId, async () => {
    await gate.promise;
    native.retain(attempt.attemptId);
  });
  const closing = native.close();
  await Promise.resolve();
  expect(removed).toEqual([]);
  gate.resolve();
  await Promise.all([saving, closing]);
  expect(removed).toEqual([]);
  await native.cancel(attempt.attemptId);
  expect(removed).toEqual([]);
});

test("failed persistence releases owned state on shutdown and cancellation before save prevents persistence", async () => {
  const removed: string[] = [];
  const native = new ClaudeLogin(
    () => authenticated({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" }),
    () => "/owned/uuid/claude",
    (directory) => removed.push(directory),
  );
  const attempt = native.start();
  await Bun.sleep(5);
  await expect(
    native.persist(attempt.attemptId, async () => {
      throw new Error("save failed");
    }),
  ).rejects.toThrow("save failed");
  const cancelling = native.cancel(attempt.attemptId);
  await expect(native.persist(attempt.attemptId, async () => undefined)).rejects.toThrow("no longer available");
  await cancelling;
  expect(removed).toEqual(["/owned/uuid/claude"]);
  expect(() => native.retain(attempt.attemptId)).toThrow("no longer available");
  await native.close();
});

test("cleanup failure reports safe status and shutdown retries only the owned directory", async () => {
  const removed: string[] = [];
  const native = new ClaudeLogin(
    () => authenticated({}, 1),
    () => "/owned/uuid/claude",
    (directory) => {
      removed.push(directory);
      if (removed.length === 1) throw new Error("sensitive filesystem error");
    },
  );
  const attempt = native.start();
  await Bun.sleep(5);
  expect(native.status(attempt.attemptId).message).toContain("retry cleanup");
  expect(native.directory(attempt.attemptId)).toBe("/owned/uuid/claude");
  expect(JSON.stringify(native.status(attempt.attemptId))).not.toContain("sensitive");
  await native.close();
  expect(removed).toEqual(["/owned/uuid/claude", "/owned/uuid/claude"]);
  expect(native.directory(attempt.attemptId)).toBeUndefined();
});

test("native login starts the official subscription command and becomes complete only after a verified subscription", async () => {
  const login = loginProcess();
  const commands: string[][] = [];
  const native = new ClaudeLogin((args) => {
    commands.push(args);
    return args[1] === "login" ? login.process : authenticated({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" });
  });
  const attempt = native.start();
  expect(commands[0]).toEqual(["auth", "login", "--claudeai"]);
  expect(native.status(attempt.attemptId).status).toBe("pending");
  expect(() => native.start()).toThrow("already running");
  login.write("Visit https://claude.ai/oauth/authorize?state=example\n");
  await Bun.sleep(5);
  expect(native.status(attempt.attemptId).url).toContain("https://claude.ai/oauth/authorize");
  login.finish(0);
  await Bun.sleep(5);
  expect(native.status(attempt.attemptId)).toEqual({ status: "complete" });
  expect(commands[1]).toEqual(["auth", "status", "--json"]);
  expect(native.status("missing")).toEqual({ status: "expired" });
});

test("cancel, unsuccessful login and unavailable subscription never report success", async () => {
  const cancelled = loginProcess();
  const native = new ClaudeLogin(() => cancelled.process);
  const attempt = native.start();
  await native.cancel(attempt.attemptId);
  await native.cancel("missing");
  expect(native.status(attempt.attemptId).status).toBe("expired");
  const failed = loginProcess();
  const denied = new ClaudeLogin((args) => (args[1] === "login" ? failed.process : authenticated({ loggedIn: false })));
  const other = denied.start();
  failed.finish(0);
  await Bun.sleep(5);
  expect(denied.status(other.attemptId).status).toBe("failed");
  expect(JSON.stringify(denied.status(other.attemptId))).not.toContain("loggedIn");
  await expect(createClaudeLogin({ PATH: "/missing/arise-test-path" }).check()).rejects.toThrow("not available");
  const active = loginProcess();
  const closing = new ClaudeLogin(() => active.process);
  closing.start();
  await closing.close();
  expect(closing.status("missing").status).toBe("expired");
});

test("a failed native executable reports an actionable error without exposing command output", async () => {
  const directory = await mkdtemp(join(tmpdir(), "arise-claude-test-"));
  try {
    await symlink("/usr/bin/false", join(directory, "claude"));
    await expect(
      createClaudeLogin({ PATH: directory, ARISE_HOME: directory, ANTHROPIC_API_KEY: "not-a-real-key" }).check(),
    ).rejects.toThrow("could not report authentication status");
  } finally {
    await rm(directory, { recursive: true });
  }
});

test("cancellation while registration is pending kills the eventual process and never verifies it", async () => {
  const ready = Promise.withResolvers<ReturnType<typeof loginProcess>["process"]>();
  const login = loginProcess();
  const commands: string[][] = [];
  const native = new ClaudeLogin((args) => {
    commands.push(args);
    return ready.promise;
  });
  const attempt = native.start();
  const cancelled = native.cancel(attempt.attemptId);
  ready.resolve(login.process);
  await cancelled;
  expect(await login.process.exited).toBe(1);
  expect(commands).toEqual([["auth", "login", "--claudeai"]]);
  expect(native.status(attempt.attemptId)).toEqual({ status: "expired" });
});

test("cancellation also stops subscription verification that is still registering", async () => {
  const login = loginProcess();
  const verification = loginProcess();
  const ready = Promise.withResolvers<ReturnType<typeof loginProcess>["process"]>();
  const started = Promise.withResolvers<void>();
  const native = new ClaudeLogin((args) => {
    if (args[1] === "login") return login.process;
    started.resolve();
    return ready.promise;
  });
  const attempt = native.start();
  login.finish(0);
  await started.promise;
  const cancelled = native.cancel(attempt.attemptId);
  ready.resolve(verification.process);
  await cancelled;
  expect(await verification.process.exited).toBe(1);
  expect(native.status(attempt.attemptId)).toEqual({ status: "expired" });
});

test("registration failures report a safe failure and cancelled registration failures stay expired", async () => {
  const native = new ClaudeLogin(() => Promise.reject(new Error("private command credentials")));
  const attempt = native.start();
  await Bun.sleep(5);
  expect(native.status(attempt.attemptId).status).toBe("failed");
  expect(JSON.stringify(native.status(attempt.attemptId))).not.toContain("private command credentials");
  await native.close();
  const ready = Promise.withResolvers<ReturnType<typeof loginProcess>["process"]>();
  const cancelledLogin = new ClaudeLogin(() => ready.promise);
  const cancelledAttempt = cancelledLogin.start();
  const cancelled = cancelledLogin.cancel(cancelledAttempt.attemptId);
  ready.reject(new Error("registration failed"));
  await cancelled;
  expect(cancelledLogin.status(cancelledAttempt.attemptId)).toEqual({ status: "expired" });
});

test("two official logins use independent namespaces and status verification stays in the matching namespace", async () => {
  const commands: { args: string[]; directory: string | undefined }[] = [];
  const logins = [loginProcess(), loginProcess(), loginProcess()];
  let nextLogin = 0;
  let nextDirectory = 0;
  const native = new ClaudeLogin(
    (args, _timeout, directory) => {
      commands.push({ args, directory });
      const process = logins[nextLogin];
      if (args[1] === "login" && process) {
        nextLogin += 1;
        return process.process;
      }
      return authenticated({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" });
    },
    () => `/fake/account-${++nextDirectory}`,
  );
  const first = native.start();
  logins[0]?.finish(0);
  await Bun.sleep(5);
  const second = native.start();
  logins[1]?.finish(0);
  await Bun.sleep(5);
  expect(native.status(first.attemptId).status).toBe("complete");
  expect(native.status(second.attemptId).status).toBe("complete");
  expect(native.directory(first.attemptId)).toBe("/fake/account-1");
  expect(native.directory(second.attemptId)).toBe("/fake/account-2");
  expect(commands.map((command) => command.directory)).toEqual([
    "/fake/account-1",
    "/fake/account-1",
    "/fake/account-2",
    "/fake/account-2",
  ]);
  expect(first.instructions).toContain("other accounts are unchanged");
  const cancelled = native.start();
  await native.cancel(cancelled.attemptId);
  expect(native.status(first.attemptId).status).toBe("complete");
  expect(native.status(second.attemptId).status).toBe("complete");
  await native.close();
});
