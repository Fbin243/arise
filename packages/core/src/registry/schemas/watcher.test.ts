import { expect, test } from "bun:test";
import { WatcherFileSchema, lowerWatcher } from "./watcher.js";

test("watchers take a script path and JSON Schema params", () => {
  const doc = WatcherFileSchema.parse({
    run: "scripts/http-status.py",
    params: { type: "object", required: ["url"], properties: { url: { type: "string" } } },
    every: "1m",
    emits: ["acme.http.status-changed"],
  });
  expect(lowerWatcher(doc, "w").params[0]?.name).toBe("url");
});
