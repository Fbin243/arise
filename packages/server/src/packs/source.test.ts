import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { type SourceOptions, discard, fetchPack, remoteHead, remoteRef, remoteTags, remoteUrl } from "./source.js";
import { parseSpec } from "./spec.js";
import { type Fixture, fixture, remote, tarOf } from "./test-support.js";
import { hashTree } from "./tree.js";

function options(f: Fixture, over: Partial<SourceOptions> = {}): SourceOptions {
  return {
    githubBase: `file://${f.base}`,
    git: "git",
    fetch: (url) => fetch(url),
    staging: join(f.root, "staging"),
    home: f.home,
    ...over,
  };
}

const files = { "arise-pack.yaml": "id: a/b\n", "sub/arise-pack.yaml": "id: a/sub\n", "sub/run.sh": "#!/bin/sh\n" };

describe("fetching from git", () => {
  test("exports a subdirectory at a tag and records the commit", async () => {
    const f = fixture();
    const [first] = remote(f, "o/r", [{ files, executable: ["sub/run.sh"], tag: "v1.0.0" }, { files: { "sub/new.txt": "n" } }]);
    const got = await fetchPack(parseSpec("github:o/r/sub@v1.0.0", f.root), options(f));
    expect(got.commit).toBe(first ?? "");
    expect(readFileSync(join(got.dir, "arise-pack.yaml"), "utf8")).toBe("id: a/sub\n");
    expect(existsSync(join(got.dir, "new.txt"))).toBe(false);
    expect((statSync(join(got.dir, "run.sh")).mode & 0o111) !== 0).toBe(true);
    expect(hashTree(got.dir)).toMatch(/^sha256:/);
    discard(got);
    expect(existsSync(got.root)).toBe(false);
  });

  test("follows the default branch, a branch name and an exact commit", async () => {
    const f = fixture();
    const [first, second] = remote(f, "o/r", [{ files: { "a.txt": "1" }, tag: "v1" }, { files: { "a.txt": "2" } }]);
    const head = await fetchPack(parseSpec("github:o/r", f.root), options(f));
    expect([head.commit, readFileSync(join(head.dir, "a.txt"), "utf8")]).toEqual([second ?? "", "2"]);
    const byBranch = await fetchPack(parseSpec("github:o/r@main", f.root), options(f));
    expect(byBranch.commit).toBe(second ?? "");
    const bySha = await fetchPack(parseSpec(`github:o/r@${first ?? ""}`, f.root), options(f));
    expect(readFileSync(join(bySha.dir, "a.txt"), "utf8")).toBe("1");
    const pinned = await fetchPack(parseSpec("github:o/r@main", f.root), options(f), first ?? "");
    expect(readFileSync(join(pinned.dir, "a.txt"), "utf8")).toBe("1");
    for (const got of [head, byBranch, bySha, pinned]) discard(got);
  });

  test("fails clearly for a missing ref, a missing subdirectory and a missing repository", async () => {
    const f = fixture();
    remote(f, "o/r", [{ files: { "a.txt": "1" } }]);
    await expect(fetchPack(parseSpec("github:o/r@nope", f.root), options(f))).rejects.toThrow(/cannot fetch nope/);
    await expect(fetchPack(parseSpec("github:o/r/missing", f.root), options(f))).rejects.toThrow(/cannot export missing/);
    await expect(fetchPack(parseSpec("github:o/none", f.root), options(f))).rejects.toThrow();
    expect(readdirSync(join(f.root, "staging"))).toEqual([]);
  });

  test("lists tags, resolves refs and reads the default head", async () => {
    const f = fixture();
    const [first, second] = remote(f, "o/r", [
      { files: { "a.txt": "1" }, tag: "v1.0.0" },
      { files: { "a.txt": "2" }, tag: "v1.1.0" },
    ]);
    const spec = parseSpec("github:o/r", f.root);
    const tags = await remoteTags(spec, options(f));
    expect(tags).toEqual(
      expect.arrayContaining([
        { tag: "v1.0.0", commit: first ?? "" },
        { tag: "v1.1.0", commit: second ?? "" },
      ]),
    );
    expect(await remoteRef(spec, "v1.0.0", options(f))).toEqual({ kind: "tag", commit: first ?? "" });
    expect(await remoteRef(spec, "main", options(f))).toEqual({ kind: "branch", commit: second ?? "" });
    expect(await remoteRef(spec, "ghost", options(f))).toEqual({ kind: "missing", commit: null });
    expect(await remoteHead(spec, options(f))).toBe(second ?? "");
    expect(() => remoteUrl(parseSpec("/tmp", "/"), options(f))).toThrow(/no git remote/);
  });

  test("works through a plain git+file url", async () => {
    const f = fixture();
    remote(f, "x/y", [{ files: { "a.txt": "z" }, tag: "v9" }]);
    const got = await fetchPack(parseSpec(`git+file://${join(f.base, "x", "y.git")}@v9`, f.root), options(f));
    expect(readFileSync(join(got.dir, "a.txt"), "utf8")).toBe("z");
    discard(got);
  });
});

describe("fetching tarballs and local directories", () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/p.tgz") {
        return new Response(
          gzipSync(
            tarOf([
              { path: "g", type: "g", pax: { comment: "b".repeat(40) } },
              { path: "r-1/arise-pack.yaml", data: "id: a/b\n" },
              { path: "r-1/sub/x.txt", data: "x" },
            ]),
          ),
        );
      }
      if (path === "/evil.tgz") return new Response(tarOf([{ path: "../evil", data: "x" }]));
      return new Response("nope", { status: 404 });
    },
  });
  afterAll(() => void server.stop(true));
  const base = `http://127.0.0.1:${String(server.port)}`;

  test("extracts a tarball, strips the root and takes the commit from the pax header", async () => {
    const f = fixture();
    const got = await fetchPack(parseSpec(`${base}/p.tgz`, f.root), options(f));
    expect(got.commit).toBe("b".repeat(40));
    expect(readFileSync(join(got.dir, "arise-pack.yaml"), "utf8")).toBe("id: a/b\n");
    const sub = await fetchPack(parseSpec(`${base}/p.tgz#sub`, f.root), options(f));
    expect(readFileSync(join(sub.dir, "x.txt"), "utf8")).toBe("x");
    discard(got);
    discard(sub);
  });

  test("rejects traversal, a missing archive and an empty subdirectory", async () => {
    const f = fixture();
    await expect(fetchPack(parseSpec(`${base}/evil.tgz`, f.root), options(f))).rejects.toThrow(/escapes/);
    await expect(fetchPack(parseSpec(`${base}/gone.tgz`, f.root), options(f))).rejects.toThrow(/HTTP 404/);
    await expect(fetchPack(parseSpec(`${base}/p.tgz#nothing`, f.root), options(f))).rejects.toThrow(/no files/);
  });

  test("copies a local directory without its .git and refuses symlinks", async () => {
    const f = fixture();
    const [sha] = remote(f, "l/m", [{ files: { "a.txt": "1" } }]);
    expect(sha).toBeDefined();
    const dir = join(f.base, "l", "m.git");
    const got = await fetchPack(parseSpec(dir, f.root), options(f));
    expect(existsSync(join(got.dir, ".git"))).toBe(false);
    expect(got.commit).toBeNull();
    discard(got);
    await expect(fetchPack(parseSpec(join(f.root, "nothing"), f.root), options(f))).rejects.toThrow(/not a directory/);
    Bun.spawnSync(["ln", "-s", "/etc/hosts", join(dir, "link")]);
    await expect(fetchPack(parseSpec(dir, f.root), options(f))).rejects.toThrow(/symbolic links/);
  });
});
