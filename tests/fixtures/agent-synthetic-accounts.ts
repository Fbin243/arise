import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { OpenCode } from "@opencode/client";
import { Hono } from "hono";
import type { Host } from "../../packages/adapters/src/opencode-client.js";
import { fileProfileSettings } from "../../packages/adapters/src/profile-settings.js";
import { workflowObject } from "./agent-workflow.js";

type Credential = Awaited<ReturnType<Host["credential"]["list"]>>[number];

export function syntheticAccounts(root: string) {
  const credentials: Credential[] = [];
  const file = join(root, "synthetic-credentials.json");
  const calls: string[] = [];
  let refuseLabel = false;
  const persist = () => writeFile(file, JSON.stringify(credentials), { mode: 0o600 });
  const app = new Hono()
    .use("*", async (c, next) => {
      calls.push(`${c.req.method} ${c.req.path}`);
      if (c.req.header("authorization") !== "Bearer synthetic-runtime") return c.json({ error: "unauthorized" }, 401);
      return next();
    })
    .get("/api/credential", (c) => c.json({ data: credentials }))
    .get("/api/integration", (c) => c.json({ data: [{ id: "fixture", name: "Fixture", methods: [{ type: "key" }], connections: [] }] }))
    .post("/api/integration/:provider/connect/key", async (c) => {
      const body = workflowObject(await c.req.json());
      if (typeof body["key"] !== "string" || typeof body["label"] !== "string") return c.json({ error: "invalid fixture key" }, 400);
      for (const entry of credentials) entry.active = false;
      credentials.push({
        id: crypto.randomUUID(),
        integrationID: c.req.param("provider"),
        label: body["label"],
        active: true,
        value: { type: "key", key: body["key"] },
      });
      await persist();
      return c.body(null, 204);
    })
    .patch("/api/credential/:id", async (c) => {
      const entry = credentials.find((item) => item.id === c.req.param("id"));
      if (entry === undefined) return c.json({ error: "not found" }, 404);
      if (refuseLabel) return c.json({ error: "fixture persistence refusal" }, 500);
      const body = workflowObject(await c.req.json());
      if (typeof body["label"] !== "string") return c.json({ error: "invalid label" }, 400);
      entry.label = body["label"];
      await persist();
      return c.body(null, 204);
    })
    .post("/api/credential/:id/activate", async (c) => {
      for (const entry of credentials) entry.active = entry.id === c.req.param("id");
      await persist();
      return c.body(null, 204);
    })
    .delete("/api/credential/:id", async (c) => {
      const index = credentials.findIndex((item) => item.id === c.req.param("id"));
      if (index >= 0) credentials.splice(index, 1);
      await persist();
      return c.body(null, 204);
    });
  const request: typeof fetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      Promise.resolve(app.request(input instanceof Request ? new Request(input, init) : new Request(String(input), init))),
    { preconnect: fetch.preconnect },
  );
  const client = OpenCode.make({
    baseUrl: "http://127.0.0.1:7779",
    fetch: request,
    headers: { authorization: "Bearer synthetic-runtime" },
  });
  const host: Host = {
    ...client,
    sessions: client.session,
    close: async () => undefined,
    profileSettings: fileProfileSettings(join(root, "profile-settings.json")),
  };
  return {
    host,
    credentials,
    file,
    calls,
    refuseLabel: (value: boolean) => {
      refuseLabel = value;
    },
  };
}
