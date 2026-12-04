import { describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EVIDENCE_DIR } from "../packages/builtins/src/evidence.js";
import { evidenceUrl } from "../packages/builtins/src/github/client.js";
import { EVIDENCE_BRANCH, pushEvidence, readEvidence } from "../packages/builtins/src/github/evidence.js";
import { PR_BODY_LIMIT, prBody } from "../packages/builtins/src/github/pr-body.js";

describe("pull request body", () => {
  const none = { results: [], notes: "checked by hand", images: [] };
  it("keeps a short plan whole, adds the evidence and appends the quest id", () => {
    expect(prBody({ title: "Add x", plan: "1. do a\n2. do b", questId: "q-1", evidence: none })).toBe(
      [
        "Add x",
        "## Summary",
        "1. do a\n2. do b",
        "## Test evidence",
        "### Verification\n\nNo verification commands were recorded.",
        "### Notes",
        "checked by hand",
        "Quest q-1",
      ].join("\n\n"),
    );
  });
  it("caps long plans on a paragraph boundary", () => {
    const plan = Array.from({ length: 200 }, (_, i) => `step ${i} ${"x".repeat(40)}`).join("\n\n");
    const body = prBody({ title: "T", plan, questId: "q-2", evidence: none });
    const summary = body.slice(0, body.indexOf("## Test evidence"));
    expect(summary.length).toBeLessThan(PR_BODY_LIMIT + 100);
    expect(summary.endsWith("\n\n...\n\n")).toBe(true);
    expect(body).toContain("step 0 ");
    expect(body).not.toContain("step 150 ");
  });
  it("renders the verification table and collapsible output tails", () => {
    const results = [
      { name: "lint | fmt", ok: true, output: "clean", durationMs: 420 },
      { name: "<test>", ok: false, output: "has ``` fence", durationMs: 2500 },
      { name: "build", ok: true },
    ];
    const body = prBody({ title: "T", plan: "p", questId: "q", evidence: { ...none, results } });
    expect(body).toContain("| Check | Result | Duration |");
    expect(body).toContain("| lint \\| fmt | pass | 420 ms |");
    expect(body).toContain("| <test> | fail | 2.5 s |");
    expect(body).toContain("| build | pass | - |");
    expect(body).toContain("<details><summary>&lt;test&gt; output (last lines)</summary>");
    expect(body).toContain("````text\nhas ``` fence\n````");
    expect(body).not.toContain("<summary>build");
  });
  it("embeds screenshots", () => {
    const images = [{ name: "home.png", url: "https://example.test/home.png" }];
    const body = prBody({ title: "T", plan: "p", questId: "q", evidence: { ...none, images } });
    expect(body).toContain("### Screenshots\n\n![home.png](https://example.test/home.png)\n\nQuest q");
  });
});

describe("evidence storage", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "arise-evidence-"));
    const remote = join(root, "remote.git");
    const repo = join(root, "repo");
    git(root, "init", "--bare", "-q", remote);
    git(root, "clone", "-q", remote, repo);
    git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
    git(repo, "push", "-q", "origin", "HEAD");
    return { root, remote, repo };
  };
  it("reads the notes and images of a worktree", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-evidence-"));
    expect(await readEvidence(dir)).toEqual({ notes: "", images: [] });
    mkdirSync(join(dir, EVIDENCE_DIR));
    writeFileSync(join(dir, EVIDENCE_DIR, "evidence.md"), "  ran tests \n");
    writeFileSync(join(dir, EVIDENCE_DIR, "b.png"), "b");
    writeFileSync(join(dir, EVIDENCE_DIR, "a.jpg"), "a");
    writeFileSync(join(dir, EVIDENCE_DIR, "log.txt"), "x");
    const found = await readEvidence(dir);
    expect(found.notes).toBe("ran tests");
    expect(found.images.map((i) => i.name)).toEqual(["a.jpg", "b.png"]);
  });
  it("pushes images to the evidence branch without touching the working branch", async () => {
    const { root, remote, repo } = setup();
    const head = git(repo, "rev-parse", "HEAD");
    const image = join(root, "shot.png");
    writeFileSync(image, "png-bytes");
    expect(await pushEvidence(repo, "q-1", [])).toEqual([]);
    expect(await pushEvidence(repo, "q-1", [{ name: "shot.png", path: image }])).toEqual(["q-1/shot.png"]);
    expect(await pushEvidence(repo, "q-2", [{ name: "shot.png", path: image }])).toEqual(["q-2/shot.png"]);
    expect(git(remote, "show", `${EVIDENCE_BRANCH}:q-1/shot.png`)).toBe("png-bytes");
    expect(git(remote, "ls-tree", "-r", "--name-only", EVIDENCE_BRANCH).split("\n")).toEqual(["q-1/shot.png", "q-2/shot.png"]);
    expect(git(repo, "rev-parse", "HEAD")).toBe(head);
    expect(git(repo, "status", "--porcelain")).toBe("");
  });
  it("links an evidence path on the evidence branch", () => {
    expect(evidenceUrl({ owner: "o", repo: "p" }, "q 1/a.png")).toBe("https://github.com/o/p/blob/arise-evidence/q%201/a.png?raw=true");
  });
});
