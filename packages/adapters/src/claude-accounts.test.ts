import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAccounts } from "./claude-accounts.js";

test("account identity and session pins survive restart without storing authentication", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-accounts-"));
  try {
    const accounts = new ClaudeAccounts(root);
    const directory = join(accounts.root, crypto.randomUUID(), "claude");
    accounts.bind("credential-one", directory);
    accounts.bind("credential-one", directory);
    expect(() => accounts.bind("alias", directory)).toThrow("another account");
    accounts.pin("session-one", "credential-one");
    accounts.pin("session-one", "credential-one");
    expect(new ClaudeAccounts(root).directory("credential-one")).toBe(directory);
    expect(new ClaudeAccounts(root).credential("session-one")).toBe("credential-one");
    expect(accounts.sessions()).toEqual(["session-one"]);
    expect((await stat(join(root, "native-accounts.json"))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(root, "native-accounts.json"), "utf8")).not.toContain("accessToken");
    expect(() => accounts.bind("other", "/outside/claude")).toThrow("outside");
    expect(() => accounts.pin("missing", "unknown")).toThrow("not isolated");
    const second = join(accounts.root, crypto.randomUUID(), "claude");
    expect(() => accounts.bind("credential-one", second)).toThrow("cannot be changed");
    accounts.bind("two", second);
    expect(() => accounts.pin("session-one", "two")).toThrow("cannot be changed");
    expect(() => accounts.move("session-one", "wrong", "two")).toThrow("changed during transfer");
    expect(() => accounts.move("session-one", "credential-one", "unknown")).toThrow("not isolated");
    accounts.move("session-one", "credential-one", "two");
    expect(new ClaudeAccounts(root).credential("session-one")).toBe("two");
    expect(accounts.credential("session-one")).toBe("two");
  } finally {
    await rm(root, { recursive: true });
  }
});

test("invalid persisted routing state fails closed", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-accounts-"));
  try {
    for (const value of [
      null,
      {},
      { accounts: [], sessions: {} },
      { accounts: { id: 1 }, sessions: {} },
      { accounts: { id: "/outside/claude" }, sessions: {} },
      { accounts: {}, sessions: { id: "missing" } },
    ]) {
      await writeFile(join(root, "native-accounts.json"), JSON.stringify(value));
      expect(() => new ClaudeAccounts(root)).toThrow();
    }
  } finally {
    await rm(root, { recursive: true });
  }
});

test("staged binding rollback persists atomically and never unbinds session-owned identities", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-staged-accounts-"));
  const file = join(root, "native-accounts.json");
  try {
    const accounts = new ClaudeAccounts(root);
    const directory = join(accounts.root, crypto.randomUUID(), "claude");
    accounts.bind("staged", directory);
    await rename(file, `${file}.backup`);
    await mkdir(file);
    expect(() => accounts.unbind("staged")).toThrow();
    expect(accounts.directory("staged")).toBe(directory);
    await rm(file, { recursive: true });
    await rename(`${file}.backup`, file);
    accounts.unbind("staged");
    accounts.unbind("missing");
    expect(accounts.directory("staged")).toBeUndefined();
    expect(new ClaudeAccounts(root).directory("staged")).toBeUndefined();
    accounts.bind("saved", directory);
    accounts.pin("session", "saved");
    expect(() => accounts.unbind("saved")).toThrow("still owns sessions");
    expect(accounts.directory("saved")).toBe(directory);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("failed account transfer persistence keeps both the in-memory and durable session pin unchanged", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-transfer-pin-"));
  const file = join(root, "native-accounts.json");
  try {
    const accounts = new ClaudeAccounts(root);
    for (const id of ["a", "b"]) accounts.bind(id, join(accounts.root, crypto.randomUUID(), "claude"));
    accounts.pin("session", "a");
    await rename(file, `${file}.backup`);
    await mkdir(file);
    expect(() => accounts.move("session", "a", "b")).toThrow();
    expect(accounts.credential("session")).toBe("a");
    await rm(file, { recursive: true });
    await rename(`${file}.backup`, file);
    expect(new ClaudeAccounts(root).credential("session")).toBe("a");
  } finally {
    await rm(root, { recursive: true });
  }
});
