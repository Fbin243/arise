import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ClaudeAccounts } from "./claude-accounts.js";
import { ClaudeWorkers } from "./claude-workers.js";
import type { Host } from "./opencode-client.js";

function worker(calls: string[], name: string): Host {
  const client = OpenCode.make({ baseUrl: "http://fake.invalid" });
  return {
    ...client,
    sessions: client.session,
    configure: () => {
      calls.push(`configure:${name}`);
      return true;
    },
    apply: async () => {
      calls.push(`apply:${name}`);
    },
    close: async () => {
      calls.push(`close:${name}`);
    },
  };
}

test("accounts reuse workers while concurrent async contexts remain independently pinned", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-workers-"));
  try {
    const accounts = new ClaudeAccounts(root);
    const calls: string[] = [];
    for (const id of ["a", "b"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
    const pool = new ClaudeWorkers(
      accounts,
      async (directory) => worker(calls, directory),
      () => {
        calls.push("attached");
      },
    );
    pool.configure([]);
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const a = pool.withAccount("a", async () => {
      first.resolve();
      await second.promise;
      expect((await pool.target())?.credential).toBe("a");
      return (await pool.target())?.host;
    });
    const b = pool.withAccount("b", async () => {
      await first.promise;
      second.resolve();
      expect((await pool.target())?.credential).toBe("b");
      return (await pool.target())?.host;
    });
    const [one, two] = await Promise.all([a, b]);
    if (one === undefined || two === undefined) throw new Error("Native workers did not resolve");
    expect(one).not.toBe(two);
    expect(await pool.worker("a")).toBe(one);
    expect(calls.filter((call) => call === "attached")).toHaveLength(2);
    expect(await pool.target()).toBeUndefined();
    expect(await pool.withAccount("legacy", async () => pool.target())).toBeUndefined();
    expect(await pool.withAccount(undefined, async () => pool.target())).toBeUndefined();
    accounts.pin("saved", "a");
    expect((await pool.target("saved"))?.host).toBe(one);
    await pool.apply();
    expect(calls.filter((call) => call.startsWith("apply:"))).toHaveLength(4);
    await pool.close();
    expect(calls.filter((call) => call.startsWith("close:"))).toHaveLength(2);
    await expect(pool.worker("a")).rejects.toThrow("closed");
  } finally {
    await rm(root, { recursive: true });
  }
});

test("worker startup failures are retryable, close partial workers, and reject unknown identities", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-workers-"));
  try {
    const accounts = new ClaudeAccounts(root);
    accounts.bind("a", join(accounts.root, crypto.randomUUID(), "claude"));
    const calls: string[] = [];
    let fail = true;
    const pool = new ClaudeWorkers(
      accounts,
      async () => ({
        ...worker(calls, "a"),
        apply: async () => {
          if (fail) throw new Error("fixture failure");
        },
      }),
      () => {
        calls.push("attached");
      },
    );
    await expect(pool.worker("missing")).rejects.toThrow("not isolated");
    await expect(pool.worker("a")).rejects.toThrow("fixture failure");
    expect(calls).toContain("close:a");
    fail = false;
    await pool.worker("a");
    expect(calls).toContain("attached");
    await pool.close();
  } finally {
    await rm(root, { recursive: true });
  }
});

test("worker preparation and cleanup failures retain both causes and permit retry", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-workers-"));
  try {
    const accounts = new ClaudeAccounts(root);
    accounts.bind("a", join(accounts.root, crypto.randomUUID(), "claude"));
    const primary = new Error("preparation");
    const cleanup = new Error("cleanup");
    const pool = new ClaudeWorkers(
      accounts,
      async () => ({
        ...worker([], "a"),
        apply: async () => {
          throw primary;
        },
        close: async () => {
          throw cleanup;
        },
      }),
      () => undefined,
    );
    const error = await pool.worker("a").catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error) || !(error.cause instanceof AggregateError)) throw new Error("Missing aggregate cause");
    expect(error.cause.errors).toEqual([primary, cleanup]);
    await expect(pool.worker("a")).rejects.toThrow("preparation and cleanup");
    await pool.close();
  } finally {
    await rm(root, { recursive: true });
  }
});
