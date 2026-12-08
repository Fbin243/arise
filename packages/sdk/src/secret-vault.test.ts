import { expect, spyOn, test } from "bun:test";
import * as managed from "./managed-command.js";
import { secretVault } from "./secret-vault.js";

const key = { service: "arise.local", name: "/home/fixture:credential" };

test("the default command reader uses the managed lifecycle without exposing credentials", async () => {
  const command = spyOn(managed, "runManagedCommand").mockResolvedValue({ exitCode: 0, stdout: "stored\n", stderr: "" });
  try {
    const vault = secretVault("darwin", undefined);
    if (vault === null) throw new Error("vault missing");
    expect(await vault.get(key)).toBe("stored");
    expect(command).toHaveBeenCalledWith(["/usr/bin/security", "find-generic-password", "-s", key.service, "-a", key.name, "-w"]);
  } finally {
    command.mockRestore();
  }
});

test("only macOS uses a vault and the runtime vault retains its access controls", () => {
  const vault = { get: () => Promise.resolve("value"), set: () => Promise.resolve() };
  expect(secretVault("darwin", vault)).toBe(vault);
  expect(secretVault("linux", vault)).toBeNull();
  expect(secretVault("win32", undefined)).toBeNull();
});

test("the command reader keeps secrets out of arguments and cannot migrate", async () => {
  const calls: unknown[] = [];
  const vault = secretVault("darwin", undefined, (program, args) => {
    calls.push([program, args]);
    return Promise.resolve({ stdout: "stored\n" });
  });
  if (vault === null) throw new Error("vault missing");
  expect(await vault.get(key)).toBe("stored");
  expect(calls).toEqual([["/usr/bin/security", ["find-generic-password", "-s", key.service, "-a", key.name, "-w"]]]);
  await expect(vault.set({ ...key, value: "never-pass-this-to-a-command" })).rejects.toThrow("migrate");
  expect(calls).toHaveLength(1);
});

test("only a missing Keychain item permits migration; denied access never becomes missing", async () => {
  for (const code of [44, 36, 1]) {
    const vault = secretVault("darwin", undefined, () => Promise.reject(Object.assign(new Error("sensitive stderr"), { exitCode: code })));
    if (vault === null) throw new Error("vault missing");
    if (code === 44) expect(await vault.get(key)).toBeNull();
    else await expect(vault.get(key)).rejects.toThrow("denied or unavailable");
  }
  const vault = secretVault("darwin", undefined, () => Promise.reject("unknown failure"));
  if (vault === null) throw new Error("vault missing");
  await expect(vault.get(key)).rejects.toThrow("denied or unavailable");
});
