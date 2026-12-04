import { expect, test } from "bun:test";
import { UpgradeBootControl } from "../upgrade/boot-control.js";
import { upgradeControlRoutes } from "./routes-upgrade-control.js";

test("desktop commit accepts its full nonce-bound identity without allowing unbounded operation names", async () => {
  const nonce = "a".repeat(64);
  const operation = `desktop-${nonce}`;
  const control = new UpgradeBootControl({
    boot: { operation, nonce },
    readiness: () => {
      throw new Error("not requested");
    },
    canCommit: () => true,
    activate: () => Promise.resolve(),
    hold: () => Promise.resolve(),
  });
  const app = upgradeControlRoutes(control);
  const send = (id: string) =>
    app.request("/upgrade/commit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ operation: id, nonce }),
    });
  expect((await send(operation)).status).toBe(200);
  expect((await send(`desktop-${nonce}a`)).status).toBe(400);
  expect((await send("a".repeat(65))).status).toBe(400);
});
