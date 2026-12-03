import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { symlinkSync } from "node:fs";
import type { ScriptRunArgs } from "@arise/sdk/ports";
import { manifestText, tempDir, writeTree } from "./test-support.js";
import type { LoadedPack } from "./discover.js";
import { packEnv, packScriptPort, scriptQuestId, withPackEnv } from "./script-env.js";
import { parseManifest } from "./manifest.js";

function loaded(dir: string): LoadedPack {
  const manifest = parseManifest(manifestText()).manifest;
  if (manifest === undefined) throw new Error("manifest");
  return {
    id: "acme/hello",
    version: "1.0.0",
    tier: "user",
    dir,
    origin: "pack:acme/hello@1.0.0",
    manifest,
    enabled: true,
    warnings: [],
    config: { queue: "vip" },
    problems: [],
    loadProblems: [],
  };
}

const args = (path: string): ScriptRunArgs => ({ path, args: [], cwd: "/", env: { KEEP: "1" }, input: "", timeoutSec: 1 });

describe("pack script environment", () => {
  test("protocol correlation selects the quest scope without guessing from script ownership", () => {
    expect(scriptQuestId('{"quest":{"id":"a"}}')).toBe("a");
    expect(scriptQuestId('{"event":{"questId":"b"}}')).toBe("b");
    expect(scriptQuestId('{"instance":{"questId":"c"}}')).toBe("c");
    expect(scriptQuestId('{"questId":"d"}')).toBe("d");
    expect(scriptQuestId("not json")).toBeUndefined();
    expect(scriptQuestId("[]")).toBeUndefined();
    expect(scriptQuestId("{}")).toBeUndefined();
  });
  test("scripts that live in a pack get its id, version, directory and config", () => {
    const dir = tempDir();
    writeTree(dir, { "scripts/a.sh": "x" });
    const pack = loaded(dir);
    expect(withPackEnv(args(join(dir, "scripts", "a.sh")), [pack]).env).toEqual({ KEEP: "1", ...packEnv(pack) });
    expect(packEnv(pack)).toMatchObject({
      ARISE_PACK_ID: "acme/hello",
      ARISE_PACK_VERSION: "1.0.0",
      ARISE_PACK_DIR: dir,
      ARISE_PACK_CONFIG: '{"queue":"vip"}',
    });
  });

  test("other scripts, including ones that only look like they are inside, are untouched", () => {
    const dir = tempDir();
    const other = tempDir();
    writeTree(other, { "a.sh": "x" });
    symlinkSync(join(other, "a.sh"), join(dir, "link.sh"));
    const pack = loaded(dir);
    expect(withPackEnv(args(join(other, "a.sh")), [pack]).env).toEqual({ KEEP: "1" });
    expect(withPackEnv(args(`${dir}-sibling/a.sh`), [pack]).env).toEqual({ KEEP: "1" });
    expect(withPackEnv(args(join(dir, "link.sh")), [pack]).env).toEqual({ KEEP: "1" });
  });

  test("the port wrapper adds the environment on every run", async () => {
    const dir = tempDir();
    writeTree(dir, { "s.sh": "x" });
    const seen: ScriptRunArgs[] = [];
    const port = packScriptPort(
      {
        run: async (a) => {
          seen.push(a);
          return { exitCode: 0, stdout: "", stderr: "", timedOut: false, truncated: false };
        },
      },
      () => [loaded(dir)],
    );
    await port.run(args(join(dir, "s.sh")));
    expect(seen[0]?.env["ARISE_PACK_ID"]).toBe("acme/hello");
  });
});
