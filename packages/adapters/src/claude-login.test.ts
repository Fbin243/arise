import { expect, test } from "bun:test";
import { ClaudeLogin, claudeLoginUrl, claudeSubscription, createClaudeLogin } from "./claude-login.js";
import { mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
  for (const subscriptionType of ["pro", "max"])
    expect(claudeSubscription({ loggedIn: true, authMethod: "claude.ai", subscriptionType })).toBe(true);
  for (const value of [
    null,
    {},
    { loggedIn: false },
    { loggedIn: true, authMethod: "api_key", subscriptionType: "pro" },
    { loggedIn: true, authMethod: "claude.ai", subscriptionType: "free" },
  ]) {
    expect(claudeSubscription(value)).toBe(false);
  }
  expect(claudeLoginUrl("Open https://claude.ai/oauth/authorize?state=test")).toBe("https://claude.ai/oauth/authorize?state=test");
  expect(
    claudeLoginUrl("https://claude.ai.evil.test/oauth/authorize https://console.anthropic.com/settings https://evil.test"),
  ).toBeUndefined();
  expect(claudeLoginUrl("https://[bad")).toBeUndefined();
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
  const directory = await mkdtemp(join(tmpdir(), "opencode", "arise-claude-test-"));
  try {
    await symlink("/usr/bin/false", join(directory, "claude"));
    await expect(createClaudeLogin({ PATH: directory, ANTHROPIC_API_KEY: "not-a-real-key" }).check()).rejects.toThrow(
      "could not report authentication status",
    );
  } finally {
    await rm(directory, { recursive: true });
  }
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

test("failed and cancelled namespaces are cleaned but committed accounts survive shutdown", async () => {
  const removed: string[] = [];
  let count = 0;
  const login = loginProcess();
  const native = new ClaudeLogin(
    (args) => (args[1] === "login" ? login.process : authenticated({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" })),
    () => `/owned/${++count}`,
    (directory) => removed.push(directory),
  );
  const attempt = native.start();
  login.finish(0);
  await Bun.sleep(5);
  native.commit(attempt.attemptId);
  await native.close();
  expect(removed).toEqual([]);
  const failed = new ClaudeLogin(
    () => {
      throw new Error("spawn failed");
    },
    () => "/owned/failed",
    (directory) => removed.push(directory),
  );
  expect(() => failed.start()).toThrow("spawn failed");
  expect(removed).toEqual(["/owned/failed"]);
  const pending = loginProcess();
  const cancelled = new ClaudeLogin(
    () => pending.process,
    () => "/owned/cancelled",
    (directory) => removed.push(directory),
  );
  const current = cancelled.start();
  await cancelled.cancel(current.attemptId);
  expect(removed).toContain("/owned/cancelled");
  expect(removed).not.toContain("/owned/1");
});

test("an unavailable login command removes the newly allocated namespace without touching existing accounts", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-login-cleanup-"));
  try {
    const existing = join(root, "existing");
    await Bun.write(join(existing, "claude", "auth.json"), "preserved");
    const native = createClaudeLogin({ PATH: "/no-such-command-directory" }, root);
    expect(() => native.start()).toThrow("not available");
    expect(await readdir(root)).toEqual(["existing"]);
    expect(await Bun.file(join(existing, "claude", "auth.json")).text()).toBe("preserved");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
