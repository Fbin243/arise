import { existsSync, rmSync, writeFileSync } from "node:fs";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ActivityHub } from "../infra/activity.js";
import type { ChangeBroadcaster } from "../infra/cdc.js";
import type { Identity } from "../upgrade/identity.js";
import type { ProcessJanitor } from "../infra/process-janitor.js";

export interface SystemRouteDeps {
  stopFile: string;
  cdc: ChangeBroadcaster;
  activity: ActivityHub;
  restart: () => void;
  identity: () => Identity;
  janitor?: ProcessJanitor | undefined;
}

export function systemRoutes(d: SystemRouteDeps) {
  return new Hono()
    .get("/health", (c) => c.json({ ok: true }))
    .get("/version", (c) => {
      c.header("cache-control", "no-store");
      return c.json(d.identity());
    })
    .get("/status", (c) => {
      c.header("cache-control", "no-store");
      return c.json({ ok: true, stop: existsSync(d.stopFile), janitor: d.janitor?.status() ?? null });
    })
    .post("/stop", (c) => {
      writeFileSync(d.stopFile, String(Date.now()));
      return c.json({ ok: true });
    })
    .post("/restart", (c) => {
      d.restart();
      return c.json({ ok: true });
    })
    .post("/resume", (c) => {
      rmSync(d.stopFile, { force: true });
      return c.json({ ok: true });
    })
    .get("/events", (c) =>
      streamSSE(c, async (stream) => {
        const off = d.cdc.subscribe((changes) => {
          void stream.writeSSE({ event: "change", data: JSON.stringify(changes) });
        });
        const offActivity = d.activity.subscribe((line) => {
          void stream.writeSSE({ event: "activity", data: JSON.stringify(line) });
        });
        stream.onAbort(() => {
          off();
          offActivity();
        });
        await stream.writeSSE({ event: "ready", data: "{}" });
        while (!stream.aborted) {
          await stream.sleep(15000);
          await stream.writeSSE({ event: "ping", data: "{}" });
        }
      }),
    );
}
