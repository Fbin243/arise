import { expect, test } from "bun:test";
import { OpenCode } from "@opencode/client";
import { prepareClaude } from "./claude-preparation.js";
import { waitForClaude } from "./claude-readiness.js";
import type { Host } from "./opencode-client.js";

const PATH = "/api/integration/claude-agent";
const ready = () => Response.json({ data: { id: "claude-agent", methods: [{ id: "claude-login", type: "external" }] } });
const missing = () => Response.json({ _tag: "IntegrationNotFoundError", integrationID: "claude-agent" }, { status: 404 });

function fixture(lookup: (attempt: number, signal?: AbortSignal | null) => Response | Promise<Response>, postStatus = 204) {
  const calls: string[] = [];
  let attempts = 0;
  const request: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      calls.push(path);
      if (path === "/api/credential") return Response.json({ data: [] });
      if (path === PATH) return lookup(++attempts, init?.signal);
      return new Response(null, { status: postStatus });
    },
    { preconnect: fetch.preconnect },
  );
  const client = OpenCode.make({ baseUrl: "http://runtime.test", fetch: request });
  const host: Host = {
    ...client,
    sessions: client.session,
    endpoint: { url: "http://runtime.test", headers: {}, request },
    close: async () => {
      calls.push("close");
    },
  };
  return { host, calls };
}

test("cold integration registration is awaited before the single external mutation", async () => {
  const { host, calls } = fixture((attempt) => (attempt < 3 ? missing() : ready()));
  expect(await prepareClaude(host, () => undefined, { intervalMs: 1 })).toBe(host);
  expect(calls).toEqual(["/api/credential", PATH, PATH, PATH, `${PATH}/connect/external`]);
});

test("SDK-only hosts also await registration without retrying other declared errors", async () => {
  const { host, calls } = fixture((attempt) => (attempt < 2 ? missing() : ready()));
  delete host.endpoint;
  await waitForClaude(host, { intervalMs: 1 });
  expect(calls).toEqual([PATH, PATH]);
  const failed = fixture(() => Response.json({ _tag: "LocationNotFoundError" }, { status: 404 }));
  delete failed.host.endpoint;
  await expect(waitForClaude(failed.host)).rejects.toBeDefined();
  expect(failed.calls).toEqual([PATH]);
});

test("readiness requires the external Claude login method, not just a healthy integration endpoint", async () => {
  const { host, calls } = fixture((attempt) =>
    attempt < 2 ? Response.json({ data: { id: "claude-agent", methods: [{ id: "claude-login", type: "command" }] } }) : ready(),
  );
  await waitForClaude(host, { intervalMs: 1 });
  expect(calls).toEqual([PATH, PATH]);
});

for (const status of [401, 403, 500]) {
  test(`lookup HTTP ${status} is not retried and failed preparation closes its worker`, async () => {
    const { host, calls } = fixture(() => new Response("private authentication output", { status }));
    await expect(prepareClaude(host, () => undefined)).rejects.toThrow(`HTTP ${status}`);
    expect(calls).toEqual(["/api/credential", PATH, "close"]);
  });
}

test("unrelated 404s and malformed responses are not treated as transient integration absence", async () => {
  for (const response of [
    () => Response.json({ _tag: "LocationNotFoundError" }, { status: 404 }),
    () => Response.json({ _tag: "IntegrationNotFoundError", integrationID: "other" }, { status: 404 }),
    () => new Response("private malformed output", { status: 404 }),
  ]) {
    const { host, calls } = fixture(response);
    await expect(prepareClaude(host, () => undefined)).rejects.toThrow();
    expect(calls).toEqual(["/api/credential", PATH, "close"]);
  }
});

test("missing integration and stalled lookup both have a deadline and clean up without registering", async () => {
  const stalled = (_attempt: number, signal?: AbortSignal | null) =>
    new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  for (const lookup of [missing, stalled]) {
    const { host, calls } = fixture(lookup);
    await expect(prepareClaude(host, () => undefined, { timeoutMs: 20, intervalMs: 1 })).rejects.toThrow();
    expect(calls.at(-1)).toBe("close");
    expect(calls).not.toContain(`${PATH}/connect/external`);
  }
});

test("cancellation interrupts readiness and preserves cleanup without an external mutation", async () => {
  const controller = new AbortController();
  const { host, calls } = fixture(() => {
    controller.abort();
    return missing();
  });
  await expect(prepareClaude(host, () => undefined, { signal: controller.signal })).rejects.toThrow();
  expect(calls).toEqual(["/api/credential", PATH, "close"]);
});

test("a failing external mutation is attempted once even when its status is 404", async () => {
  const { host, calls } = fixture(ready, 404);
  await expect(prepareClaude(host, () => undefined)).rejects.toThrow("HTTP 404");
  expect(calls).toEqual(["/api/credential", PATH, `${PATH}/connect/external`, "close"]);
});
