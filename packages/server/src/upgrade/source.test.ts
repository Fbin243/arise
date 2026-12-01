import { describe, expect, test } from "bun:test";
import { type Fetch, SourceError, type SourceErrorCode, hostAllowed, readCapped, request, responseError } from "./source.js";

interface Seen {
  url: string;
  authorization: string | null;
}

function fake(handler: (url: string, n: number) => Response | Promise<Response>): { fetch: Fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetch: Fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    seen.push({ url: input, authorization: headers.get("authorization") });
    return await handler(input, seen.length);
  };
  return { fetch, seen };
}

const options = (fetch: Fetch, token: string | null = "secret") => ({ fetch, token: () => token ?? undefined, timeoutMs: 1000 });

async function code(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "none";
  } catch (error) {
    return error instanceof SourceError ? error.code : "other";
  }
}

describe("request", () => {
  test("sends the token to GitHub only and never to the asset CDN", async () => {
    const { fetch, seen } = fake((_url, n) =>
      n === 1 ? new Response(null, { status: 302, headers: { location: "https://objects.githubusercontent.com/x" } }) : new Response("ok"),
    );
    const response = await request(options(fetch), "https://api.github.com/repos/o/r/releases/assets/1", {});
    expect(await response.text()).toBe("ok");
    expect(seen[0]?.authorization).toBe("Bearer secret");
    expect(seen[1]?.url).toBe("https://objects.githubusercontent.com/x");
    expect(seen[1]?.authorization).toBeNull();
  });

  test("omits authorization when no token is configured", async () => {
    const { fetch, seen } = fake(() => new Response("ok"));
    await request(options(fetch, null), "https://api.github.com/x", {});
    await request(options(fetch, ""), "https://api.github.com/x", {});
    expect(seen.map((entry) => entry.authorization)).toEqual([null, null]);
  });

  test("refuses redirects to foreign hosts, plain http and missing locations", async () => {
    const hop = (location: string | null) =>
      fake(() => new Response(null, { status: 302, headers: location === null ? {} : { location } }));
    for (const location of ["https://evil.example/x", "http://objects.githubusercontent.com/x", null]) {
      expect(await code(request(options(hop(location).fetch), "https://api.github.com/x", {}))).toBe("bad-redirect");
    }
  });

  test("refuses a non-GitHub or non-https start URL and redirect loops", async () => {
    const { fetch } = fake(() => new Response("ok"));
    expect(await code(request(options(fetch), "https://evil.example/x", {}))).toBe("bad-redirect");
    expect(await code(request(options(fetch), "http://api.github.com/x", {}))).toBe("bad-redirect");
    const loop = fake(() => new Response(null, { status: 302, headers: { location: "https://api.github.com/again" } }));
    expect(await code(request(options(loop.fetch), "https://api.github.com/x", {}))).toBe("bad-redirect");
  });

  test("maps network failures", async () => {
    const down: Fetch = () => Promise.reject(new Error("ECONNREFUSED"));
    expect(await code(request(options(down), "https://api.github.com/x", {}))).toBe("offline");
    const slow: Fetch = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
    expect(await code(request(options(slow), "https://api.github.com/x", {}))).toBe("timeout");
  });
});

describe("responseError", () => {
  test("classifies status codes", async () => {
    const cases: [Response, SourceErrorCode][] = [
      [new Response(null, { status: 401 }), "unauthorized"],
      [new Response(null, { status: 403 }), "forbidden"],
      [new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } }), "rate-limited"],
      [new Response(null, { status: 403, headers: { "retry-after": "30" } }), "rate-limited"],
      [new Response(null, { status: 429 }), "rate-limited"],
      [new Response(null, { status: 404 }), "not-found"],
      [new Response(null, { status: 502 }), "bad-response"],
    ];
    for (const [response, expected] of cases) expect((await responseError(response)).code).toBe(expected);
  });
});

describe("readCapped", () => {
  test("reads a body within the cap", async () => {
    expect(new TextDecoder().decode(await readCapped(new Response("hello"), 10))).toBe("hello");
    expect((await readCapped(new Response(null), 10)).byteLength).toBe(0);
  });

  test("rejects oversize bodies by header and by stream", async () => {
    expect(await code(readCapped(new Response("x", { headers: { "content-length": "999" } }), 10))).toBe("too-large");
    expect(await code(readCapped(new Response("x".repeat(50)), 10))).toBe("too-large");
  });
});

test("only GitHub hosts are allowed", () => {
  expect(hostAllowed("api.github.com")).toBe(true);
  expect(hostAllowed("release-assets.githubusercontent.com")).toBe(true);
  expect(hostAllowed("pkg.githubusercontent.com")).toBe(true);
  expect(hostAllowed("githubusercontent.com.evil.test")).toBe(false);
  expect(hostAllowed("example.com")).toBe(false);
});
