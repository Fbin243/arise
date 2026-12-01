import { expect, test } from "bun:test";
import { hash, zipProof } from "./ci-proof-fixture.js";
import { bounded, Github } from "./ci-proof-github.js";

test("artifact redirects are HTTPS storage-only and never receive the GitHub token", async () => {
  const bytes = zipProof({ version: 1 });
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const github = new Github("owner/repo", "private-token", async (url, init) => {
    calls.push({ url, init });
    if (calls.length === 1)
      return new Response(null, { status: 302, headers: { location: "https://fixture.blob.core.windows.net/artifact?signature=opaque" } });
    return new Response(new Uint8Array(bytes));
  });
  expect(
    await github.artifact({
      id: 1,
      expired: false,
      expires_at: "2099-01-01T00:00:00Z",
      size_in_bytes: bytes.length,
      digest: `sha256:${hash(bytes)}`,
    }),
  ).toEqual({
    version: 1,
  });
  expect(calls[0]?.init.headers).toMatchObject({ Authorization: "Bearer private-token" });
  expect(calls[1]?.init.headers).toBeUndefined();
  expect(calls[1]?.init.redirect).toBe("error");
});

test("untrusted redirects, API failures, missing digests and oversized bodies fail closed", async () => {
  for (const location of [
    "https://evil.example/artifact",
    "http://fixture.blob.core.windows.net/artifact",
    "https://user@fixture.blob.core.windows.net/artifact",
  ]) {
    const github = new Github("owner/repo", "token", async () => new Response(null, { status: 302, headers: { location } }));
    await expect(
      github.artifact({ id: 1, expired: false, expires_at: "2099-01-01T00:00:00Z", size_in_bytes: 1, digest: "wrong" }),
    ).rejects.toThrow("untrusted");
  }
  const failed = new Github("owner/repo", "token", async () => new Response(null, { status: 403 }));
  await expect(failed.get("/actions/runs")).rejects.toThrow("403");
  await expect(failed.artifact({ id: 1, expired: true, size_in_bytes: 1 })).rejects.toThrow("expired");
  await expect(failed.artifact({ id: 1, expired: false, size_in_bytes: 1, expires_at: "2000-01-01T00:00:00Z" })).rejects.toThrow("expired");
  await expect(failed.get("/../other")).rejects.toThrow();
  await expect(bounded(new Response("too large"), 2)).rejects.toThrow("exceeds");
  await expect(bounded(new Response(null), 2)).rejects.toThrow("empty");
  expect(() => new Github("../repo", "token")).toThrow();
});

test("all result pages are read and nonterminating pagination is rejected", async () => {
  let pages = 0;
  const github = new Github("owner/repo", "token", async () => {
    pages += 1;
    return Response.json({ jobs: pages === 1 ? Array.from({ length: 100 }, (_, id) => ({ id })) : [{ id: 100 }] });
  });
  expect(await github.list("/actions/jobs", "jobs")).toHaveLength(101);
  expect(pages).toBe(2);
  const forever = new Github("owner/repo", "token", async () => Response.json(Array.from({ length: 100 }, () => 1)));
  await expect(forever.list("/pulls")).rejects.toThrow("pagination");
});
