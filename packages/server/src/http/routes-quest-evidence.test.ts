import { afterEach, expect, test } from "bun:test";
import { blob, evidenceFixture, evidencePath, rejected, revision, sentinel } from "./quest-evidence-fixture.js";

const fixtures: ReturnType<typeof evidenceFixture>[] = [];
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.close();
});

function setup() {
  const fixture = evidenceFixture();
  fixtures.push(fixture);
  return fixture;
}

test("only an authenticated session or API bearer can retrieve referenced images", async () => {
  const { app, rawApp, auth, calls } = setup();
  const pinned = evidencePath(blob("390x844-header-no-health"));
  expect((await rawApp.request(pinned)).status).toBe(401);
  expect(calls).toEqual([]);
  const login = await rawApp.request(`/auth?token=${auth.loginCode()}`);
  expect(login.status).toBe(302);
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const image = await rawApp.request(pinned, { headers: { cookie } });
  expect(image.status).toBe(200);
  expect(image.headers.get("content-type")).toBe("image/png");
  expect(image.headers.get("x-content-type-options")).toBe("nosniff");
  expect(image.headers.get("cache-control")).toBe("private, no-store");
  expect(image.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  expect(new Uint8Array(await image.arrayBuffer()).slice(0, 8)).toEqual(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
  expect((await app.request(evidencePath(blob("with%20spaces", "arise-evidence")))).status).toBe(200);
  expect(calls).toEqual([
    {
      url: `https://api.github.com/repos/demo/evidence/contents/screenshots/390x844-header-no-health.png?ref=${revision}`,
      authorized: true,
      redirect: "error",
      leaked: false,
    },
    {
      url: "https://api.github.com/repos/demo/evidence/contents/screenshots/with%20spaces.png?ref=arise-evidence",
      authorized: true,
      redirect: "error",
      leaked: false,
    },
  ]);
});

test("repository ownership, image-only Markdown references and trusted URL boundaries are checked before fetch", async () => {
  const { app, calls } = setup();
  for (const url of rejected) {
    expect((await app.request(evidencePath(url).replace("/evidence/", "/untrusted/"))).status).toBe(404);
  }
  for (const name of ["not-referenced", "link-only", "code-only", "html"]) {
    expect((await app.request(evidencePath(blob(name)))).status).toBe(404);
  }
  expect((await app.request(evidencePath(blob("390x844-header-no-health")).replace("/evidence/", "/missing/"))).status).toBe(404);
  expect(calls).toEqual([]);
});

test("upstream errors, redirects, non-raster payloads, body stalls and byte limits fail closed", async () => {
  const { app, calls, log } = setup();
  const cases = ["missing", "denied", "invalid", "redirect", "oversized", "declared-large", "timeout"];
  const responses = await Promise.all(cases.map((name) => app.request(evidencePath(blob(name)))));
  for (const response of responses) {
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ error: "image unavailable" });
  }
  expect(calls).toHaveLength(cases.length);
  expect(calls.every(({ authorized, redirect, leaked }) => authorized && redirect === "error" && !leaked)).toBe(true);
  expect(JSON.stringify(log.tail(100, "trace"))).not.toContain(sentinel);
}, 10_000);
