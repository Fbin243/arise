import { expect, test } from "bun:test";
import { daemonRestartArgv, runtimeKind } from "./assets.js";

test("detects a compiled binary by its virtual main path", () => {
  expect(runtimeKind("/$bunfs/root/arise")).toBe("compiled");
  expect(runtimeKind("/home/u/arise/packages/server/src/boot/main.ts")).toBe("source");
});

test("the current test process runs from source", () => {
  expect(runtimeKind()).toBe("source");
});

test("compiled restart spawns the daemon subcommand", () => {
  expect(daemonRestartArgv("compiled", "/usr/local/bin/arise", ["/usr/local/bin/arise", "/$bunfs/root/arise", "daemon"])).toEqual([
    "/usr/local/bin/arise",
    "daemon",
  ]);
});

test("source restart keeps the original script arguments", () => {
  expect(daemonRestartArgv("source", "/usr/bin/bun", ["/usr/bin/bun", "/repo/main.ts", "--flag"])).toEqual([
    "/usr/bin/bun",
    "/repo/main.ts",
    "--flag",
  ]);
});
