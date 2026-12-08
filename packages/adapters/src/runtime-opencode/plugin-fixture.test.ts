import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { seedDcp } from "./plugin-fixture.js";

test("the OpenCode plugin resolves patched transitive schemas and TOML without changing configuration parsing", () => {
  const plugin = Bun.resolveSync("@opencode-ai/plugin/tool", import.meta.resolve("@tarquinen/opencode-dcp"));
  const effect = Bun.resolveSync("effect", plugin);
  const schema: unknown = JSON.parse(readFileSync(Bun.resolveSync("zod/package.json", plugin), "utf8"));
  const manifest: unknown = JSON.parse(readFileSync(Bun.resolveSync("toml/package.json", effect), "utf8"));
  expect(schema).toMatchObject({ name: "zod", version: "4.6.7" });
  expect(manifest).toMatchObject({ name: "toml", version: "5.0.1" });
  const parser: unknown = createRequire(import.meta.url)(Bun.resolveSync("toml", effect));
  if (typeof parser !== "object" || parser === null || !("parse" in parser) || typeof parser.parse !== "function")
    throw new Error("TOML parser API is unavailable");
  const parse = parser.parse;
  expect(parse('[server]\nhost = "127.0.0.1"\nport = 7777\n')).toEqual({ server: { host: "127.0.0.1", port: 7777 } });
  expect(() => parse("port = 7777\nport = 8888\n")).toThrow();
});

test("provides the real pinned DCP package in the isolated server cache without a runtime download", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-plugin-fixture-"));
  try {
    seedDcp(root);
    const directory = join(
      root,
      "cache",
      "opencode",
      "npm",
      "@tarquinen",
      "opencode-dcp@3.2.1",
      "0",
      "node_modules",
      "@tarquinen",
      "opencode-dcp",
    );
    const manifest: unknown = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
    expect(manifest).toMatchObject({ name: "@tarquinen/opencode-dcp", version: "3.2.1" });
    expect(realpathSync(directory)).not.toStartWith(root);
    expect(() => seedDcp(root)).not.toThrow();
    rmSync(directory);
    const other = join(root, "other");
    mkdirSync(other);
    symlinkSync(other, directory, "dir");
    expect(() => seedDcp(root)).toThrow("unexpected package");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
