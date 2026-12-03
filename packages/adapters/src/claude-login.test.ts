import { expect, test } from "bun:test";
import { ClaudeLogin, claudeLoginUrl, claudeSubscription, createClaudeLogin } from "./claude-login.js";
import { mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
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

test("failed spawn removes only its freshly allocated UUID namespace and preserves pre-existing history", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-login-owned-"));
  try {
    const history = crypto.randomUUID();
    await mkdir(join(root, history, "claude"), { recursive: true });
    await Bun.write(join(root, history, "claude", "history"), "preserved");
    const native = createClaudeLogin({ PATH: "/missing/arise-test-binary" }, root);
    expect(() => native.start()).toThrow("not available");
    expect(await readdir(root)).toEqual([history]);
    expect(await Bun.file(join(root, history, "claude", "history")).text()).toBe("preserved");
    await native.close();
  } finally {
    await rm(root, { recursive: true });
  }
});

test("attempts clean failures, cancellation and shutdown but transfer committed namespaces", async () => {
  const cleaned: string[] = [];
  let next = 0;
  let login = loginProcess();
  const native = new ClaudeLogin(
    (args) => (args[1] === "login" ? login.process : authenticated({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" })),
    () => `/owned/${++next}`,
    (directory) => {
      cleaned.push(directory);
    },
  );
  const first = native.start();
  expect(() => native.commit(first.attemptId)).toThrow("not complete");
  login.finish(1);
  await Bun.sleep(5);
  expect(native.status(first.attemptId).status).toBe("failed");
  expect(cleaned).toEqual(["/owned/1"]);
  login = loginProcess();
  const second = native.start();
  await native.cancel(second.attemptId);
  expect(cleaned).toEqual(["/owned/1", "/owned/2"]);
  login = loginProcess();
  const saved = native.start();
  login.finish(0);
  await Bun.sleep(5);
  native.commit(saved.attemptId);
  login = loginProcess();
  native.start();
  await native.close();
  expect(cleaned).toEqual(["/owned/1", "/owned/2", "/owned/4"]);
  expect(native.directory(saved.attemptId)).toBeUndefined();
});

test("cleanup failures remain retryable without rejecting an unobserved login promise", async () => {
  const login = loginProcess();
  let fail = true;
  const native = new ClaudeLogin(
    () => login.process,
    () => "/owned/retry",
    () => {
      if (fail) throw new Error("Filesystem unavailable");
    },
  );
  const attempt = native.start();
  login.finish(1);
  await Bun.sleep(5);
  expect(native.status(attempt.attemptId)).toEqual({
    status: "failed",
    message: "Claude sign-in failed and its temporary namespace could not be removed. Retry cancellation.",
  });
  expect(native.directory(attempt.attemptId)).toBe("/owned/retry");
  fail = false;
  await native.cancel(attempt.attemptId);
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
