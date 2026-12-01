import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OwnerPolicy, OwnerPolicySchema } from "./owner-policy.js";

const homes: string[] = [];
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "opencode", "cli-policy-"));
  homes.push(home);
  return {
    home,
    directory: join(home, ".arise", "cli-policy"),
    file: join(home, ".arise", "cli-policy", "policy.json"),
    policy: new OwnerPolicy(home),
  };
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

test("owner grants are daemon-scoped, persistent and revocable", () => {
  const { home, policy } = fixture();
  const daemon = "http://127.0.0.1:7777";
  expect(policy.allows(daemon, "start")).toBe(false);
  policy.replace(daemon, ["start", "retry"]);
  expect(new OwnerPolicy(home).allows(daemon, "retry")).toBe(true);
  expect(policy.allows("http://127.0.0.1:8888", "start")).toBe(false);
  expect(policy.allows(daemon, "connectKey")).toBe(false);
  policy.replace(daemon, []);
  expect(policy.allows(daemon, "start")).toBe(false);
});

test("schema rejects sensitive, wildcard, unknown and project-supplied policy fields", () => {
  for (const operation of ["*", "connectKey", "installPack", "publishPack", "removePack", "owner_policy_grant", "unknown"]) {
    expect(OwnerPolicySchema.safeParse({ version: 1, grants: [{ daemon: "http://localhost", operations: [operation] }] }).success).toBe(
      false,
    );
  }
  expect(OwnerPolicySchema.safeParse({ version: 1, grants: [], project: "fixture" }).success).toBe(false);
});

test("corrupt and public policy files fail closed", () => {
  const { directory, file, policy } = fixture();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeFileSync(file, "{", { mode: 0o600 });
  expect(policy.allows("http://localhost", "start")).toBe(false);
  expect(() => policy.read()).toThrow();
  writeFileSync(file, JSON.stringify({ version: 1, grants: [{ daemon: "http://localhost", operations: ["start"] }] }));
  chmodSync(file, 0o644);
  expect(policy.allows("http://localhost", "start")).toBe(false);
  expect(() => policy.replace("http://localhost", [])).toThrow();
});

test("symlinked policy files and directories are rejected", () => {
  const { home, directory, file, policy } = fixture();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const target = join(home, "target");
  writeFileSync(target, JSON.stringify({ version: 1, grants: [{ daemon: "http://localhost", operations: ["start"] }] }), { mode: 0o600 });
  symlinkSync(target, file);
  expect(policy.allows("http://localhost", "start")).toBe(false);
  rmSync(directory, { recursive: true });
  const other = join(home, "other");
  mkdirSync(other, { mode: 0o700 });
  symlinkSync(other, directory);
  expect(() => policy.replace("http://localhost", ["start"])).toThrow();
});
