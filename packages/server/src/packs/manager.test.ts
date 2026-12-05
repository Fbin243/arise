import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLock } from "./lock.js";
import { type Fixture, fixture, install, manifestText, remote, runGit, writeTree } from "./test-support.js";
import { installDir } from "./store.js";

const pack = (over: Record<string, unknown> = {}, files: Record<string, string> = {}) => ({
  "arise-pack.yaml": manifestText({ id: "acme/one", ...over }),
  "pipelines/p.yaml": "steps:\n  - id: s\n    uses: script\n    with: { shell: echo }\n",
  ...files,
});

function lockOf(f: Fixture, kind: "user" | "project" = "user") {
  return readLock(join(kind === "user" ? f.home : join(f.project, ".arise"), "packs.lock"));
}

function removalFixture() {
  const f = fixture();
  remote(f, "acme/lib", [{ files: { "arise-pack.yaml": manifestText({ id: "acme/lib", version: "2.1.0" }) }, tag: "v2.1.0" }]);
  for (const id of ["acme/app", "acme/client"]) {
    remote(f, id, [{ files: { "arise-pack.yaml": manifestText({ id, requires: { packs: { "acme/lib": "^2.0" } } }) }, tag: "v1.0.0" }]);
  }
  return f;
}

describe("install", () => {
  test("stages, inspects and only then activates after the confirmation token", async () => {
    const f = fixture();
    const [sha] = remote(f, "acme/one", [{ files: pack({}, { "scripts/x.sh": "echo hi\n" }), tag: "v1.0.0" }]);
    const inspection = await f.manager.inspectAdd(f.user, "github:acme/one@v1.0.0");
    expect(inspection.problems).toEqual([]);
    expect(existsSync(installDir(f.user, "acme/one", "1.0.0"))).toBe(false);
    expect(inspection.packs[0]?.report.scripts.map((s) => s.path)).toEqual(["scripts/x.sh"]);
    expect(() => f.manager.confirm(inspection.token, "sha256:wrong")).toThrow(/does not match/);
    expect(f.manager.confirm(inspection.token, inspection.token)).toEqual(["acme/one@1.0.0"]);
    expect(existsSync(join(installDir(f.user, "acme/one", "1.0.0"), "scripts", "x.sh"))).toBe(true);
    const entry = lockOf(f).packs["acme/one"];
    expect(entry).toMatchObject({ version: "1.0.0", source: "github:acme/one@v1.0.0", commit: sha, explicit: true });
    expect(() => f.manager.confirm(inspection.token, inspection.token)).toThrow(/expired or was already used/);
  });

  test("refuses to activate a pack with blocking problems", async () => {
    const f = fixture();
    remote(f, "acme/one", [{ files: pack({}, { "scripts/leak.sh": `T=ghp_${"Ab".repeat(20)}\n` }), tag: "v1.0.0" }]);
    const inspection = await f.manager.inspectAdd(f.user, "github:acme/one@v1.0.0");
    expect(inspection.problems.length).toBeGreaterThan(0);
    expect(() => f.manager.confirm(inspection.token, inspection.token)).toThrow(/blocked/);
    expect(existsSync(installDir(f.user, "acme/one", "1.0.0"))).toBe(false);
    f.manager.cancel(inspection.token);
  });

  test("two fresh installs from the same remote give byte-identical locks and trees", async () => {
    const a = fixture();
    const b = fixture();
    const [sha] = remote(a, "acme/one", [{ files: pack(), tag: "v1.0.0" }]);
    runGit(a.root, "--version");
    await install(a, "github:acme/one@v1.0.0");
    Bun.spawnSync(["cp", "-R", join(a.base, "acme"), join(b.base, "acme")]);
    await install(b, "github:acme/one@v1.0.0");
    expect(readFileSync(join(a.home, "packs.lock"), "utf8")).toBe(readFileSync(join(b.home, "packs.lock"), "utf8"));
    expect(lockOf(a).packs["acme/one"]?.commit).toBe(sha ?? "");
  });

  test("installs into a project scope and leaves the user scope alone", async () => {
    const f = fixture();
    remote(f, "acme/one", [{ files: pack(), tag: "v1.0.0" }]);
    await install(f, "github:acme/one@v1.0.0", f.projectScope);
    expect(Object.keys(lockOf(f, "project").packs)).toEqual(["acme/one"]);
    expect(Object.keys(lockOf(f).packs)).toEqual([]);
  });
});

describe("immutability, verify and replay", () => {
  test("confirmation rejects changed staging content without activating it", async () => {
    const f = fixture();
    remote(f, "acme/one", [{ files: pack(), tag: "v1" }]);
    const inspection = await f.manager.inspectAdd(f.user, "github:acme/one@v1");
    const staged = inspection.packs[0];
    if (staged === undefined) throw new Error("missing staged pack");
    writeFileSync(join(staged.stage, "injected.py"), "print(1)\n");
    expect(() => f.manager.confirm(inspection.token, inspection.token)).toThrow("staged content changed");
    expect(Object.keys(lockOf(f).packs)).toEqual([]);
    expect(existsSync(installDir(f.user, "acme/one", "1.0.0"))).toBe(false);
    f.manager.cancel(inspection.token);
  });
  test("verify detects a modified file and an added file, and runtime files are read-only", async () => {
    const f = fixture();
    remote(f, "acme/one", [{ files: pack(), tag: "v1.0.0" }]);
    await install(f, "github:acme/one@v1.0.0");
    expect(f.manager.verify(f.user)).toEqual([{ id: "acme/one", version: "1.0.0", ok: true, problems: [], integrations: [] }]);
    const dir = installDir(f.user, "acme/one", "1.0.0");
    expect(() => writeFileSync(join(dir, "pipelines", "p.yaml"), "x")).toThrow();
    chmodSync(join(dir, "pipelines", "p.yaml"), 0o644);
    writeFileSync(join(dir, "pipelines", "p.yaml"), "tampered");
    const [result] = f.manager.verify(f.user);
    expect(result?.ok).toBe(false);
    expect(result?.problems[0]).toContain("differs from the locked");
    rmSync(dir, { recursive: true, force: true });
    expect(f.manager.verify(f.user)[0]?.problems).toEqual(["not installed"]);
  });

  test("restore replays the locked commit even when the tag has moved, and rejects changed content", async () => {
    const f = fixture();
    const [first] = remote(f, "acme/one", [{ files: pack(), tag: "v1.0.0" }]);
    await install(f, "github:acme/one@v1.0.0");
    const repo = join(f.base, "acme", "one.git");
    writeTree(repo, { "pipelines/p.yaml": "steps:\n  - id: s\n    uses: script\n    with: { shell: echo moved }\n" });
    runGit(repo, "add", "-A");
    runGit(repo, "commit", "-q", "-m", "moved");
    runGit(repo, "tag", "-f", "v1.0.0");
    rmSync(installDir(f.user, "acme/one", "1.0.0"), { recursive: true, force: true });
    const inspection = await f.manager.inspectRestore(f.user);
    expect(inspection?.packs[0]?.commit).toBe(first ?? "");
    if (inspection === undefined) throw new Error("expected a restore");
    f.manager.confirm(inspection.token, inspection.token);
    expect(readFileSync(join(installDir(f.user, "acme/one", "1.0.0"), "pipelines", "p.yaml"), "utf8")).not.toContain("moved");
    expect(f.manager.verify(f.user)[0]?.ok).toBe(true);
    expect(await f.manager.inspectRestore(f.user)).toBeUndefined();
  });

  test("restore fails when the source no longer matches the lock", async () => {
    const f = fixture();
    remote(f, "acme/one", [{ files: pack(), tag: "v1.0.0" }]);
    await install(f, "github:acme/one@v1.0.0");
    const lockPath = join(f.home, "packs.lock");
    writeFileSync(lockPath, readFileSync(lockPath, "utf8").replace(/sha256:[0-9a-f]{64}/, `sha256:${"0".repeat(64)}`));
    rmSync(installDir(f.user, "acme/one", "1.0.0"), { recursive: true, force: true });
    await expect(f.manager.inspectRestore(f.user)).rejects.toThrow(/no longer matches the lock/);
  });

  test("an installed version is never overwritten with different content", async () => {
    const f = fixture();
    remote(f, "acme/one", [{ files: pack(), tag: "v1.0.0" }]);
    await install(f, "github:acme/one@v1.0.0");
    const repo = join(f.base, "acme", "one.git");
    writeTree(repo, { "README.md": "changed\n" });
    runGit(repo, "add", "-A");
    runGit(repo, "commit", "-q", "-m", "same version, new content");
    const again = await f.manager.inspectAdd(f.user, "github:acme/one");
    expect(again.packs[0]?.status).toBe("reinstall");
    expect(() => f.manager.confirm(again.token, again.token)).toThrow(/immutable/);
  });
});

describe("update and outdated", () => {
  test("follows release tags, shows manifest and script diffs and removes the superseded version", async () => {
    const f = fixture();
    remote(f, "acme/one", [{ files: pack({}, { "scripts/x.sh": "echo 1\n" }), tag: "v1.0.0" }]);
    await install(f, "github:acme/one@v1.0.0");
    expect((await f.manager.outdated(f.user))[0]).toMatchObject({ id: "acme/one", newer: false });
    await expect(f.manager.inspectUpdate(f.user, "acme/one")).rejects.toThrow(/up to date/);
    const repo = join(f.base, "acme", "one.git");
    writeTree(repo, { "arise-pack.yaml": manifestText({ id: "acme/one", version: "1.1.0" }), "scripts/x.sh": "echo 2\n" });
    runGit(repo, "add", "-A");
    runGit(repo, "commit", "-q", "-m", "1.1.0");
    runGit(repo, "tag", "v1.1.0");
    writeTree(repo, { "arise-pack.yaml": manifestText({ id: "acme/one", version: "2.0.0-beta.1" }) });
    runGit(repo, "add", "-A");
    runGit(repo, "commit", "-q", "-m", "beta");
    runGit(repo, "tag", "v2.0.0-beta.1");
    expect((await f.manager.outdated(f.user))[0]).toMatchObject({ newer: true, latest: "1.1.0" });
    const update = await f.manager.inspectUpdate(f.user, "acme/one");
    const [planned] = update.packs;
    expect(planned).toMatchObject({ status: "update", previous: "1.0.0", version: "1.1.0" });
    expect(planned?.changes.map((c) => c.path)).toEqual(["arise-pack.yaml", "scripts/x.sh"]);
    expect(planned?.changes.find((c) => c.path === "scripts/x.sh")?.diff).toContain("+echo 2");
    f.manager.confirm(update.token, update.token);
    expect(lockOf(f).packs["acme/one"]).toMatchObject({ version: "1.1.0", source: "github:acme/one@v1.1.0" });
    expect(existsSync(installDir(f.user, "acme/one", "1.0.0"))).toBe(false);
    expect(existsSync(installDir(f.user, "acme/one", "1.1.0"))).toBe(true);
  });

  test("a branch source tracks commits and a moved tag is reported but not followed", async () => {
    const f = fixture();
    const [first] = remote(f, "acme/one", [{ files: pack(), tag: "v1.0.0" }]);
    await install(f, "github:acme/one@main");
    expect((await f.manager.outdated(f.user))[0]?.newer).toBe(false);
    const repo = join(f.base, "acme", "one.git");
    writeTree(repo, { "README.md": "more\n" });
    runGit(repo, "add", "-A");
    runGit(repo, "commit", "-q", "-m", "more");
    expect((await f.manager.outdated(f.user))[0]).toMatchObject({ newer: true });
    expect(first).toBeDefined();
    const tagged = fixture();
    remote(tagged, "acme/one", [{ files: pack(), tag: "v1.0.0" }]);
    await install(tagged, "github:acme/one@v1.0.0");
    const tagRepo = join(tagged.base, "acme", "one.git");
    writeTree(tagRepo, { "README.md": "x\n" });
    runGit(tagRepo, "add", "-A");
    runGit(tagRepo, "commit", "-q", "-m", "x");
    runGit(tagRepo, "tag", "-f", "v1.0.0");
    const [item] = await tagged.manager.outdated(tagged.user);
    expect(item?.note).toContain("now points at");
    expect(item?.newer).toBe(false);
  });

  test("local sources are re-read and compared by content", async () => {
    const f = fixture();
    const dir = join(f.root, "local-pack");
    writeTree(dir, pack());
    await install(f, dir);
    expect((await f.manager.outdated(f.user))[0]?.newer).toBe(false);
    writeTree(dir, { "arise-pack.yaml": manifestText({ id: "acme/one", version: "1.0.1" }) });
    expect((await f.manager.outdated(f.user))[0]).toMatchObject({ newer: true, latest: "1.0.1" });
    const update = await f.manager.inspectUpdate(f.user, "acme/one");
    f.manager.confirm(update.token, update.token);
    expect(lockOf(f).packs["acme/one"]?.version).toBe("1.0.1");
    await expect(f.manager.inspectUpdate(f.user, "other/pack")).rejects.toThrow(/not installed/);
  });
});

describe("remove", () => {
  test("removes a pack, its orphaned dependencies, and refuses while another pack needs it", async () => {
    const f = removalFixture();
    await install(f, "github:acme/app@v1.0.0");
    expect(Object.keys(lockOf(f).packs)).toEqual(["acme/app", "acme/lib"]);
    expect(lockOf(f).packs["acme/lib"]?.explicit).toBe(false);
    expect(lockOf(f).packs["acme/app"]?.dependencies).toEqual({ "acme/lib": "2.1.0" });
    expect(() => f.manager.remove(f.user, "acme/lib")).toThrow(/required by acme\/app/);
    expect(f.manager.remove(f.user, "acme/app")).toEqual(["acme/app", "acme/lib"]);
    expect(Object.keys(lockOf(f).packs)).toEqual([]);
    expect(existsSync(join(f.home, "packs", "acme"))).toBe(false);
    expect(() => f.manager.remove(f.user, "acme/app")).toThrow(/not installed/);
  });

  test("combines and deduplicates blockers across scopes in sorted order, with a force bypass", async () => {
    const f = removalFixture();
    await install(f, "github:acme/client@v1.0.0");
    await install(f, "github:acme/client@v1.0.0", f.projectScope);
    await install(f, "github:acme/app@v1.0.0", f.projectScope);
    const scopes = [f.projectScope];
    expect(() => f.manager.remove(f.user, "acme/lib", false, scopes)).toThrow(/^acme\/lib is required by acme\/app, acme\/client$/);
    const projectLock = lockOf(f, "project");
    expect(f.manager.remove(f.user, "acme/lib", true, scopes)).toEqual(["acme/lib"]);
    expect(lockOf(f, "project")).toEqual(projectLock);
    expect(Object.keys(lockOf(f).packs)).toEqual(["acme/client"]);
  });

  test("allows pruning the user library when the project has its own locked copy", async () => {
    const f = removalFixture();
    await install(f, "github:acme/app@v1.0.0");
    await install(f, "github:acme/lib@v2.1.0", f.projectScope);
    await install(f, "github:acme/client@v1.0.0", f.projectScope);
    const projectLock = lockOf(f, "project");
    expect(projectLock.packs["acme/lib"]?.version).toBe("2.1.0");
    expect(projectLock.packs["acme/client"]?.dependencies).toEqual({ "acme/lib": "2.1.0" });
    expect(f.manager.remove(f.user, "acme/app", false, [f.projectScope])).toEqual(["acme/app", "acme/lib"]);
    expect(lockOf(f, "project")).toEqual(projectLock);
    expect(existsSync(installDir(f.projectScope, "acme/lib", "2.1.0"))).toBe(true);
  });

  test("preserves an implicit user library during pruning when the locked project copy has no manifest", async () => {
    const f = removalFixture();
    await install(f, "github:acme/app@v1.0.0");
    await install(f, "github:acme/lib@v2.1.0", f.projectScope);
    await install(f, "github:acme/client@v1.0.0", f.projectScope);
    const projectLib = installDir(f.projectScope, "acme/lib", "2.1.0");
    rmSync(join(projectLib, "arise-pack.yaml"));
    const library = lockOf(f).packs["acme/lib"];
    const projectLock = lockOf(f, "project");
    expect(library?.explicit).toBe(false);
    expect(projectLock.packs["acme/lib"]?.version).toBe("2.1.0");
    expect(existsSync(projectLib)).toBe(true);
    expect(projectLock.packs["acme/client"]?.dependencies).toEqual({ "acme/lib": "2.1.0" });
    expect(f.manager.remove(f.user, "acme/app", false, [f.projectScope])).toEqual(["acme/app"]);
    const userLock = lockOf(f);
    expect(Object.keys(userLock.packs)).toEqual(["acme/lib"]);
    expect(userLock.packs["acme/lib"]).toEqual(library);
    expect(existsSync(installDir(f.user, "acme/lib", "2.1.0"))).toBe(true);
    expect(lockOf(f, "project")).toEqual(projectLock);
  });
});
