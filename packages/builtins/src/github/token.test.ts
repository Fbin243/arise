import { expect, test } from "bun:test";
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
