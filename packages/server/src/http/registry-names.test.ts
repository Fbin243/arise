import { expect, test } from "bun:test";
import { Hono } from "hono";
import { setup } from "../app/test-support.js";
import { registryRoutes } from "./routes-registry.js";
import { scriptRoutes } from "./routes-scripts.js";
import { addWatch } from "../app/watch-ops.js";

test("registry routes expose only agents and channels", async () => {
  const { engine } = setup();
  const app = new Hono().route("/api", registryRoutes({ engine }));
  for (const kind of ["bots", "notifiers"]) {
    for (const [method, suffix] of [
      ["GET", ""],
      ["GET", "/x"],
      ["PUT", "/x"],
      ["PATCH", "/x"],
      ["DELETE", "/x"],
      ["POST", "/x/test"],
    ] as const) {
      const response = await app.request(`/api/${kind}${suffix}`, { method });
      expect(response.status).toBe(404);
    }
  }
  expect((await app.request("/api/agents")).status).toBe(200);
  expect((await app.request("/api/channels")).status).toBe(200);
  const preview = await app.request("/api/agents/worker/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt: "hello" }),
  });
  expect(await preview.json()).toMatchObject({ ok: true, agent: "worker" });
});

test("channels support registry editing, validation and result lookup", async () => {
  const { engine } = setup();
  const app = new Hono().route("/api", registryRoutes({ engine })).route("/api", scriptRoutes(engine));
  const saved = await app.request("/api/channels/alerts?scope=user", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ raw: "send: missing-send.sh\n" }),
  });
  expect(saved.status).toBe(200);
  const read = await app.request("/api/channels/alerts");
  expect(await read.json()).toMatchObject({ id: "alerts", value: { run: "missing-send.sh" }, doc: { send: "missing-send.sh" } });
  const checked = await app.request("/api/channels/alerts/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  expect(await checked.json()).toMatchObject({ ok: false, problems: [expect.stringContaining("missing-send.sh")] });
  expect((await app.request("/api/channel-results")).status).toBe(200);
  expect((await app.request("/api/notifier-results")).status).toBe(404);
});

test("watch delivery accepts channel registry ids", () => {
  const { engine } = setup({}, undefined, {
    "channels/alerts.yaml": "send: scripts/send.sh\n",
    "watchers/poll.yaml": "run: scripts/poll.sh\nevery: 1m\nexpires: 1h\n",
  });
  const request = { watcher: "poll", params: {}, origin: "user" as const, deliver: ["alerts"] };
  expect(addWatch(engine, request).created).toBe(true);
  expect(() => addWatch(engine, { ...request, deliver: ["unknown"] })).toThrow("unknown deliver target unknown");
});
