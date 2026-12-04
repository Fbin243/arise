import { expect, test } from "bun:test";
import { createApiClient } from "./api.js";
import { requireUpgradeCapability, upgradeCapability } from "./upgrade.js";
import { observeUpgradeEvents, type ObservationFrame } from "./observation.js";

const identity = {
  productVersion: "1.0.0",
  buildId: "build",
  bootId: "boot",
  upgradeProtocolVersion: 1,
  apiVersion: 1,
  configVersion: 1,
  schemaIndex: 1,
  assetsHash: "assets",
  installation: {
    kind: "source" as const,
    applyMechanism: "manual" as const,
    canApply: false,
    reason: "source-checkout",
    destination: null,
    manual: null,
  },
};

test("capability detection distinguishes mounted protocol from readiness, legacy fallback and unsupported versions", async () => {
  for (const response of [
    new Response("not found", { status: 404 }),
    new Response("arise daemon"),
    Response.json(null),
    Response.json({}),
    Response.json({ ...identity, upgradeProtocolVersion: 2 }),
  ]) {
    const api = createApiClient("http://localhost:1", async () => response);
    expect((await upgradeCapability(api)).available).toBe(false);
    await expect(requireUpgradeCapability(api)).rejects.toMatchObject({ code: "upgrade-api-unavailable", status: 501 });
  }
  const api = createApiClient("http://localhost:1", async () => Response.json(identity));
  expect(await upgradeCapability(api)).toEqual({ available: true, identity, applyReadiness: "requires-inspection" });
  await expect(requireUpgradeCapability(api)).resolves.toBeUndefined();
});

test("authentication, authorization and network failures are not reported as absent routes", async () => {
  for (const status of [401, 403, 503]) {
    const api = createApiClient("http://localhost:1", async () => Response.json({ error: "refused", code: "native-error" }, { status }));
    await expect(upgradeCapability(api)).rejects.toMatchObject({ status, code: "native-error" });
  }
  const api = createApiClient("http://localhost:1", async () => {
    throw new Error("offline fixture");
  });
  await expect(upgradeCapability(api)).rejects.toThrow("offline fixture");
});

test("upgrade observation uses the exact operation replay query and preserves native snapshot semantics", async () => {
  const urls: URL[] = [];
  const api = createApiClient("http://localhost:1", async (url, init) => {
    urls.push(new URL(String(url)));
    if (String(url).endsWith("/version")) return Response.json(identity);
    expect(new Headers(init?.headers).get("accept")).toBe("text/event-stream");
    return new Response('event: snapshot\nid: 9\ndata: {"id":"op1","seq":9,"outcome":"aborted"}\n\n', {
      headers: { "content-type": "text/event-stream" },
    });
  });
  const frames: ObservationFrame[] = [];
  const summary = await observeUpgradeEvents(api, { id: "op1", after: 99 }, {}, (frame) => frames.push(frame));
  expect(urls[1]?.pathname).toBe("/api/upgrade/operations/op1/events");
  expect(urls[1]?.searchParams.get("after")).toBe("99");
  expect(frames[0]).toEqual({ type: "event", event: "snapshot", data: { id: "op1", seq: 9, outcome: "aborted" } });
  expect(summary).toEqual({ type: "summary", count: 1, timedOut: false, truncated: false });
});

test("upgrade cursors and IDs fail before HTTP; absent servers receive no upgrade operation", async () => {
  let calls = 0;
  const api = createApiClient("http://localhost:1", async () => {
    calls++;
    return new Response("legacy fallback");
  });
  for (const operation of [{ id: "../escape" }, { id: "op1", after: -1 }, { id: "op1", after: Number.MAX_SAFE_INTEGER + 1 }]) {
    await expect(observeUpgradeEvents(api, operation, {}, () => undefined)).rejects.toMatchObject({ status: 422 });
  }
  expect(calls).toBe(0);
  await expect(observeUpgradeEvents(api, { id: "op1" }, {}, () => undefined)).rejects.toMatchObject({ code: "upgrade-api-unavailable" });
  expect(calls).toBe(1);
});

test("upgrade observation retains native structured operation errors", async () => {
  const api = createApiClient("http://localhost:1", async (url) =>
    String(url).endsWith("/version")
      ? Response.json(identity)
      : Response.json({ error: "unknown operation", code: "not-found" }, { status: 404 }),
  );
  await expect(observeUpgradeEvents(api, { id: "op1" }, {}, () => undefined)).rejects.toMatchObject({
    code: "not-found",
    status: 404,
    message: "unknown operation",
  });
});
