import { API_VERSION } from "@arise/sdk/plugin";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { ModuleSet } from "@arise/core";
import { helloFiles } from "./hello-pack.js";
import { publishPack } from "./publish.js";
import { runGit, tempDir, writeTree, makeRepo } from "./test-support.js";

const options = { set: new ModuleSet([]), inspect: { apiVersion: API_VERSION, which: (bin: string) => Bun.which(bin) } };

describe("pack publish", () => {
  test("validates, tags v<version> at HEAD and tells the next steps without pushing", async () => {
    const dir = join(tempDir(), "mono");
    makeRepo(dir, [{ files: Object.fromEntries(Object.entries(helloFiles()).map(([k, v]) => [`hello/${k}`, v])) }]);
    const result = await publishPack(join(dir, "hello"), options);
    expect(result).toMatchObject({ ok: true, id: "acme/hello", version: "1.0.0", tag: "v1.0.0", created: true });
    expect(runGit(dir, "tag")).toBe("v1.0.0");
    expect(result.next).toEqual(["git push origin v1.0.0", "arise pack add github:<owner>/<repo>/hello@v1.0.0"]);
    expect(await publishPack(join(dir, "hello"), options)).toMatchObject({ ok: true, created: false });
    expect(await publishPack(join(dir, "hello"), { ...options, tag: "other", dryRun: true })).toMatchObject({
      ok: true,
      created: false,
      tag: "other",
    });
    expect(runGit(dir, "tag")).toBe("v1.0.0");
  });

  test("prints the install hint without a subdirectory when the pack is the repository root and with the full path when nested", async () => {
    const root = join(tempDir(), "single");
    makeRepo(root, [{ files: helloFiles() }]);
    expect((await publishPack(root, { ...options, dryRun: true })).next[1]).toBe("arise pack add github:<owner>/<repo>@v1.0.0");
    const nested = join(tempDir(), "deep");
    makeRepo(nested, [{ files: Object.fromEntries(Object.entries(helloFiles()).map(([k, v]) => [`packs/team/hello/${k}`, v])) }]);
    expect((await publishPack(join(nested, "packs", "team", "hello"), { ...options, dryRun: true })).next[1]).toBe(
      "arise pack add github:<owner>/<repo>/packs/team/hello@v1.0.0",
    );
  });

  test("refuses invalid packs, dirty trees, a tag elsewhere, a bad tag and non-repositories", async () => {
    const dir = join(tempDir(), "repo");
    makeRepo(dir, [{ files: helloFiles() }]);
    writeTree(dir, { "README.md": "dirty\n" });
    expect((await publishPack(dir, options)).problems[0]).toContain("uncommitted changes");
    runGit(dir, "add", "-A");
    runGit(dir, "commit", "-q", "-m", "clean");
    runGit(dir, "tag", "v1.0.0");
    writeTree(dir, { "README.md": "later\n" });
    runGit(dir, "add", "-A");
    runGit(dir, "commit", "-q", "-m", "later");
    expect((await publishPack(dir, options)).problems[0]).toContain("already exists at");
    await expect(publishPack(dir, { ...options, tag: "a..b" })).rejects.toThrow(/invalid tag/);
    const loose = tempDir();
    writeTree(loose, helloFiles());
    expect((await publishPack(loose, options)).problems).toEqual(["the pack is not inside a git repository"]);
    const broken = tempDir();
    writeTree(broken, { "arise-pack.yaml": "id: nope\n" });
    expect((await publishPack(broken, options)).ok).toBe(false);
  });
});
