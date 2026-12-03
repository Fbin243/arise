import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "../app/test-support.js";
import { configurationFingerprint } from "./fingerprint.js";
import { parseManifest } from "../packs/manifest.js";
import { manifestText } from "../packs/test-support.js";

test("all registered scope config and lock drift invalidates the fingerprint", () => {
  const ctx = setup();
  try {
    const first = configurationFingerprint(ctx.engine, ctx.home);
    expect(configurationFingerprint(ctx.engine, ctx.home)).toBe(first);
    writeFileSync(join(ctx.home, "packs.lock"), "lock changed");
    const locked = configurationFingerprint(ctx.engine, ctx.home);
    expect(locked).not.toBe(first);
    mkdirSync(join(ctx.repo, ".arise"), { recursive: true });
    writeFileSync(join(ctx.repo, ".arise", "config.yaml"), "configVersion: 1\n");
    expect(configurationFingerprint(ctx.engine, ctx.home)).not.toBe(locked);
  } finally {
    ctx.engine.close();
    rmSync(ctx.dir, { recursive: true, force: true });
  }
});

test("loaded pack content drift is detected without changing its version or lock", () => {
  const ctx = setup();
  try {
    const dir = join(ctx.home, "fixture-pack");
    mkdirSync(dir);
    writeFileSync(join(dir, "script.sh"), "old");
    const manifest = parseManifest(manifestText()).manifest;
    if (manifest === undefined) throw new Error("fixture manifest is invalid");
    ctx.engine.config.basePacks.push({
      id: manifest.id,
      version: manifest.version,
      manifest,
      dir,
      tier: "user",
      origin: "fixture",
      enabled: true,
      config: {},
      problems: [],
      loadProblems: [],
      warnings: [],
    });
    const first = configurationFingerprint(ctx.engine, ctx.home);
    writeFileSync(join(dir, "script.sh"), "new");
    expect(configurationFingerprint(ctx.engine, ctx.home)).not.toBe(first);
    const loaded = ctx.engine.config.basePacks[0];
    if (loaded === undefined) throw new Error("fixture pack is missing");
    loaded.dir = join(dir, "missing");
    expect(configurationFingerprint(ctx.engine, ctx.home)).not.toBe(first);
  } finally {
    ctx.engine.close();
    rmSync(ctx.dir, { recursive: true, force: true });
  }
});
