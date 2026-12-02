import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { JanitorReport, ProcessJanitor } from "../infra/process-janitor.js";

export function janitorEventRoutes(janitor: ProcessJanitor | undefined) {
  return new Hono().get("/janitor/events", (c) => {
    c.header("cache-control", "no-store");
    if (janitor === undefined) return c.json({ error: "ownership reconciliation unavailable" }, 503);
    const response = streamSSE(c, async (stream) => {
      let latest: JanitorReport | undefined;
      let wake = (): void => undefined;
      let cancel = (): void => undefined;
      const off = janitor.subscribe((report) => {
        latest = report;
        wake();
      });
      stream.onAbort(() => {
        off();
        cancel();
        wake();
      });
      try {
        await stream.writeSSE({ event: "ready", data: "{}" });
        while (!stream.aborted) {
          await new Promise<void>((resolve) => {
            wake = resolve;
            const timer = setTimeout(resolve, 15_000);
            timer.unref();
            cancel = () => clearTimeout(timer);
            if (latest !== undefined || stream.aborted) resolve();
          });
          cancel();
          if (stream.aborted) break;
          const report = latest;
          latest = undefined;
          if (report === undefined) await stream.writeSSE({ event: "ping", data: "{}" });
          else await stream.writeSSE({ event: "janitor", data: JSON.stringify(report) });
        }
      } finally {
        off();
        cancel();
      }
    });
    response.headers.set("cache-control", "no-store");
    return response;
  });
}
