import { describe, expect, it, spyOn } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import { createOctokitClient, parseRemote } from "./client.js";

describe("github client", () => {
  it("parses github remotes", () => {
    expect(parseRemote("git@github.com:Fbin243/arise.git")).toEqual({ owner: "Fbin243", repo: "arise" });
    expect(parseRemote("https://github.com/Fbin243/arise")).toEqual({ owner: "Fbin243", repo: "arise" });
    expect(() => parseRemote("https://gitlab.com/a/b")).toThrow();
  });

  it("maps check-run completion metadata from the existing Octokit requests", async () => {
    const repo = await mkdtemp(join(tmpdir(), "arise-github-client-"));
    const completedAt = "2026-12-03T10:00:00Z";
    const responses = new Map([
      ["/pulls/1", { head: { sha: "sha1" }, html_url: "https://example.test/pr/1", merged: false }],
      [
        "/commits/sha1/check-runs?per_page=100",
        {
          check_runs: [
            { id: 41, name: "test", status: "completed", conclusion: "failure", completed_at: completedAt, output: { title: "failed" } },
            { id: 42, name: "lint", status: "in_progress", conclusion: null, completed_at: null },
          ],
        },
      ],
      ["/commits/sha1/check-suites?per_page=100", { check_suites: [] }],
      ["/commits/sha1/status", { statuses: [] }],
      ["/pulls/1/reviews?per_page=100", []],
      ["/pulls/1/files?per_page=100", []],
    ] satisfies [string, unknown][]);
    const root = "https://api.github.com/repos/o/p";
    const respond = async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      const data = url.startsWith(root) ? responses.get(url.slice(root.length)) : undefined;
      if (data === undefined) throw new Error(`unexpected GitHub request: ${url}`);
      return Response.json(data);
    };
    const mockFetch = Object.assign(respond, { preconnect: fetch.preconnect });
    const fetchMock = spyOn(globalThis, "fetch").mockImplementation(mockFetch);
    try {
      await execa("git", ["init"], { cwd: repo });
      await execa("git", ["remote", "add", "origin", "https://github.com/o/p.git"], { cwd: repo });
      const snap = await createOctokitClient("test").getPr(repo, 1);
      expect(snap.ciState).toBe("failure");
      expect(snap.checks).toEqual([
        { id: 41, name: "test", state: "failure", completedAt, detail: "failure: failed" },
        { id: 42, name: "lint", state: "pending", completedAt: null },
      ]);
      expect(fetchMock.mock.calls.map(([input]) => String(input)).sort()).toEqual(
        [...responses.keys()].map((path) => `${root}${path}`).sort(),
      );
    } finally {
      fetchMock.mockRestore();
      await rm(repo, { recursive: true, force: true });
    }
  });
});
