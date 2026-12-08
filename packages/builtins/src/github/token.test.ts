import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveGithubToken } from "./token.js";

test("a missing gh executable yields no token instead of failing", async () => {
  const saved = process.env["PATH"];
  process.env["PATH"] = "/nonexistent";
  try {
    expect(await resolveGithubToken()).toBe("");
  } finally {
    if (saved === undefined) delete process.env["PATH"];
    else process.env["PATH"] = saved;
  }
});

test("managed credential lookup preserves tokens and rejects failed authentication", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-token-"));
  const savedPath = process.env["PATH"];
  const savedHome = process.env["ARISE_HOME"];
  process.env["PATH"] = root;
  process.env["ARISE_HOME"] = root;
  try {
    const binary = join(root, "gh");
    writeFileSync(binary, "#!/bin/sh\nprintf 'secret-token\\n'\n", { mode: 0o700 });
    expect(await resolveGithubToken()).toBe("secret-token");
    writeFileSync(binary, "#!/bin/sh\nprintf 'not-a-token'; exit 1\n", { mode: 0o700 });
    expect(await resolveGithubToken()).toBe("");
  } finally {
    if (savedPath === undefined) delete process.env["PATH"];
    else process.env["PATH"] = savedPath;
    if (savedHome === undefined) delete process.env["ARISE_HOME"];
    else process.env["ARISE_HOME"] = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});
