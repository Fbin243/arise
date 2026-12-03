import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAccounts } from "./claude-accounts.js";

test("account identity and session pins survive restart without storing authentication", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-accounts-"));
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
  } finally {
    await rm(root, { recursive: true });
  }
});

test("binding persistence failures are atomic and rollback cannot remove saved history", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-account-rollback-"));
  try {
    const accounts = new ClaudeAccounts(root);
    const saved = join(accounts.root, crypto.randomUUID(), "claude");
    const fresh = join(accounts.root, crypto.randomUUID(), "claude");
    accounts.bind("saved", saved);
    accounts.pin("history", "saved");
    accounts.bind("fresh", fresh);
    expect(() => accounts.unbind("saved")).toThrow("saved history");
    const file = join(root, "native-accounts.json");
    const state = await readFile(file, "utf8");
    await rm(file);
    await mkdir(file);
    expect(() => accounts.bind("failed", join(accounts.root, crypto.randomUUID(), "claude"))).toThrow();
    expect(accounts.directory("failed")).toBeUndefined();
    expect(() => accounts.bind("saved", saved)).toThrow();
    expect(accounts.directory("saved")).toBe(saved);
    expect(() => accounts.unbind("fresh")).toThrow();
    expect(accounts.directory("fresh")).toBe(fresh);
    accounts.unbind("absent");
    await rm(file, { recursive: true });
    await writeFile(file, state);
    accounts.unbind("fresh");
    expect(new ClaudeAccounts(root).directory("fresh")).toBeUndefined();
    expect(new ClaudeAccounts(root).credential("history")).toBe("saved");
  } finally {
    await rm(root, { recursive: true });
  }
});

test("invalid persisted routing state fails closed", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode", "arise-native-accounts-"));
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
