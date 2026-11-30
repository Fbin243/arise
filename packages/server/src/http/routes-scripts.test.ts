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

test("script test sends the single protocol version", async () => {
  const seen: Array<{ protocol: number; env: string | undefined }> = [];
  const app = appOf(seen);
  expect(await (await post(app, {})).json()).toMatchObject({ ok: true, result: { kind: "json" } });
  expect(seen).toEqual([{ protocol: 2, env: "2" }]);
});
