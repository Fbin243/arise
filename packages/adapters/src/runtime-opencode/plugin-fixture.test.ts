import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedDcp } from "./plugin-fixture.js";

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
