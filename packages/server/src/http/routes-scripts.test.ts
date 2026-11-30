import { expect, test } from "bun:test";
import { Hono } from "hono";
import type { QuestService } from "../app/quest-service.js";
import { scriptRoutes } from "./routes-scripts.js";

function appOf(seen: Array<{ protocol: number; env: string | undefined }>) {
  const engine = {
    home: "/tmp",
    env: () => undefined,
    config: { repoByRef: () => undefined },
    automation: { notifierResults: new Map() },
    ports: {
      script: {
        run: async (call: { input: string; env: Record<string, string> }) => {
          seen.push({ protocol: (JSON.parse(call.input) as { protocol: number }).protocol, env: call.env["ARISE_PROTOCOL"] });
          return { exitCode: 0, stdout: '{"outcome":"success"}', stderr: "", timedOut: false, truncated: false };
        },
      },
    },
  } as unknown as QuestService;
  return new Hono().route("/api", scriptRoutes(engine));
}

function post(app: Hono, body: Record<string, unknown>) {
  return app.request("/api/scripts/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ run: "x.py", kind: "step", ...body }),
  });
}

test("script test defaults to protocol 1 and honours protocol 2", async () => {
  const seen: Array<{ protocol: number; env: string | undefined }> = [];
  const app = appOf(seen);
  expect(await (await post(app, {})).json()).toMatchObject({ ok: true, result: { kind: "json" } });
  expect((await post(app, { protocol: 2 })).status).toBe(200);
  expect(seen).toEqual([
    { protocol: 1, env: "1" },
    { protocol: 2, env: "2" },
  ]);
});

test("script test rejects an unknown protocol", async () => {
  const app = appOf([]);
  expect((await post(app, { protocol: 3 })).status).toBe(400);
});
