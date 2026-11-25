import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import {
  analyzeHistory,
  bigBlobBytes,
  chunkBlobs,
  formatReport,
  hasInformational,
  historyExitCode,
  parseBatch,
  parseBlobCheck,
  parseCommits,
  parseRaw,
  readHistory,
} from "./denylist-history.ts";

const roots: string[] = [];
const usersDir = ["", "Users"].join("/");
const homeDir = ["", "home"].join("/");

function git(root: string, args: string[], env: Record<string, string> = {}): string {
  const res = Bun.spawnSync(["git", ...args], { cwd: root, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
  if (res.exitCode !== 0) throw new Error(res.stderr.toString());
  return res.stdout.toString();
}

function commit(root: string, message: string, who: { name: string; email: string }, files: Record<string, string | null>): void {
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    if (content === null) {
      rmSync(full);
      continue;
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", message], {
    GIT_AUTHOR_NAME: who.name,
    GIT_AUTHOR_EMAIL: who.email,
    GIT_COMMITTER_NAME: who.name,
    GIT_COMMITTER_EMAIL: who.email,
  });
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "denylist-history-"));
  roots.push(root);
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  const jane = { name: "Jane Roe", email: "jane@corp.example" };
  const bot = { name: "bot", email: "bot@localhost" };
  commit(root, "initial", jane, {
    "README.md": "hello\n",
    "docs/refactor/plan.md": `see ${usersDir}/jdoe/code/app and zebrafish\n`,
    "big.bin": "x".repeat(bigBlobBytes + 10),
  });
  commit(root, "add widget\n\nCo-authored-by: Zed <zed@corp.example>", bot, {
    "src/widget.ts": "export const a = 1;\n",
    "shadows/me.md": "x\n",
  });
  git(root, ["checkout", "-q", "-b", "side"]);
  commit(root, "side work", bot, { "side.txt": "side zebrafish\n", "bin.dat": "zebrafish\0binary" });
  git(root, ["checkout", "-q", "main"]);
  commit(root, "cleanup", bot, { "docs/refactor/plan.md": null, "big.bin": null, "shadows/me.md": null });
  return root;
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("denylist history scan", () => {
  const root = fixture();

  it("finds content, path, identity and message hits in deleted history without printing patterns", () => {
    const report = analyzeHistory(readHistory(root), ["zebrafish", "corp.example", "widget"]);
    const output = [...formatReport(report), ...report.findings.map((f) => `${f.location} ${f.reason}`)].join("\n");
    const reasons = report.findings.map((f) => f.reason);
    expect(reasons).toContain("denylist pattern #1");
    expect(reasons).toContain("denylist pattern #2");
    expect(reasons).toContain("path matches denylist pattern #3");
    expect(report.findings.some((f) => f.location.endsWith("docs/refactor/plan.md:1"))).toBe(true);
    expect(report.findings.some((f) => f.location.includes("author email"))).toBe(true);
    expect(report.findings.some((f) => f.location.includes("message:3"))).toBe(true);
    expect(report.findings.some((f) => f.location.endsWith("side.txt:1"))).toBe(true);
    expect(report.findings.some((f) => f.location.endsWith("bin.dat:1"))).toBe(false);
    expect(output).not.toContain("zebrafish");
    expect(historyExitCode(report, false)).toBe(1);
  });

  it("flags forbidden paths that existed in history even without patterns", () => {
    const report = analyzeHistory(readHistory(root), []);
    expect(report.findings.map((f) => f.reason)).toEqual(["shadows/ must never be tracked"]);
    expect(historyExitCode(report, false)).toBe(1);
  });

  it("reports identities, big blobs, absolute paths and internal paths", () => {
    const report = analyzeHistory(readHistory(root), []);
    expect(report.commits).toBe(4);
    expect(report.identities.map((i) => i.identity).sort()).toEqual(["Jane Roe <jane@corp.example>", "bot <bot@localhost>"]);
    expect(report.identities.find((i) => i.identity.startsWith("bot"))).toMatchObject({ authored: 3, committed: 3 });
    expect(report.bigBlobs).toHaveLength(1);
    expect(report.bigBlobs[0]?.path).toBe("big.bin");
    expect(report.absolutePaths.map((g) => g.key)).toEqual(["jdoe"]);
    expect(report.absolutePaths[0]?.examples[0]).toContain("docs/refactor/plan.md");
    expect(report.internalPaths.map((g) => g.key)).toEqual(["docs/refactor/**"]);
    expect(hasInformational(report)).toBe(true);
    const text = formatReport(report).join("\n");
    expect(text).toContain("jdoe: 1");
    expect(text).toContain("1.0 MB");
  });

  it("flags refs that match patterns", () => {
    const report = analyzeHistory(readHistory(root), ["side"]);
    expect(report.findings.some((f) => f.location === "ref refs/heads/side")).toBe(true);
  });

  it("fails on informational sections only in strict mode", () => {
    const clean = analyzeHistory({ commits: [], paths: new Map(), refs: [], blobs: [], texts: () => [] }, ["x"]);
    expect(historyExitCode(clean, true)).toBe(0);
    const noisy = { ...clean, bigBlobs: [{ sha: "a", size: bigBlobBytes + 1, path: "p", commit: "c" }] };
    expect(historyExitCode(noisy, false)).toBe(0);
    expect(historyExitCode(noisy, true)).toBe(1);
  });

  it("ignores generic placeholder users", () => {
    const history = {
      commits: [],
      paths: new Map<string, string>(),
      refs: [],
      blobs: [],
      texts: () => [
        {
          blob: { sha: "abc1234", size: 10, path: "ci.yml", commit: "def5678" },
          text: `${homeDir}/runner/work and ${usersDir}/real.name/x`,
        },
      ],
    };
    expect(analyzeHistory(history, []).absolutePaths.map((g) => g.key)).toEqual(["real.name"]);
  });
});

describe("denylist history parsers", () => {
  it("parses commit records", () => {
    const raw = "aaa\0An\0a@x\0Cn\0c@x\0subject\n\nbody\n\x02\nbbb\0An\0a@x\0Cn\0c@x\0second\n\x02";
    const commits = parseCommits(raw);
    expect(commits).toHaveLength(2);
    expect(commits[0]).toMatchObject({ sha: "aaa", authorEmail: "a@x", committerName: "Cn", message: "subject\n\nbody\n" });
    expect(commits[1]?.sha).toBe("bbb");
  });

  it("parses raw log paths and blob origins, skipping deletions", () => {
    const zero = "0".repeat(40);
    const raw = `\x01c1\n\n:000000 100644 ${zero} s1 A\ta.txt\n:100644 000000 s1 ${zero} D\tb.txt\n\x01c0\n\n:000000 100644 ${zero} s0 A\ta.txt\n`;
    const parsed = parseRaw(raw);
    expect([...parsed.paths.entries()]).toEqual([
      ["a.txt", "c0"],
      ["b.txt", "c1"],
    ]);
    expect(parsed.blobs.get("s0")).toEqual({ path: "a.txt", commit: "c0" });
    expect(parsed.blobs.has(zero)).toBe(false);
  });

  it("keeps blobs only and falls back to the rev-list path", () => {
    const origins = new Map([["s1", { path: "a.txt", commit: "c1" }]]);
    const raw = "commit c1 200 \ntree t1 30 \nblob s1 12 \nblob s2 5 dir/file name.txt\n";
    expect(parseBlobCheck(raw, origins)).toEqual([
      { sha: "s1", size: 12, path: "a.txt", commit: "c1" },
      { sha: "s2", size: 5, path: "dir/file name.txt", commit: "" },
    ]);
  });

  it("parses cat-file batch output", () => {
    const buffer = Buffer.from("s1 blob 5\nhello\ns2 missing\ns3 blob 3\na\nb\n");
    expect(parseBatch(buffer).map((e) => [e.sha, e.content.toString()])).toEqual([
      ["s1", "hello"],
      ["s3", "a\nb"],
    ]);
  });

  it("chunks blobs by cumulative size", () => {
    const blob = (sha: string, size: number) => ({ sha, size, path: sha, commit: "" });
    const chunks = chunkBlobs([blob("a", 6), blob("b", 6), blob("c", 3), blob("d", 20)], 10);
    expect(chunks.map((c) => c.map((b) => b.sha))).toEqual([["a"], ["b", "c"], ["d"]]);
    expect(chunkBlobs([], 10)).toEqual([]);
  });
});
