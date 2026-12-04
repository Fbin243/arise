import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MaintenanceGate } from "../app/maintenance.js";
import { createIdentity } from "../upgrade/identity.js";
import { desktopHandoff } from "../upgrade/desktop-handoff.js";
import { writeAtomic } from "../upgrade/fsio.js";
import { ApiAuth } from "./auth.js";
import { desktopUpgradeRoutes } from "./routes-desktop-upgrade.js";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "arise-desktop-route-"));
  homes.push(home);
  const nonce = "n".repeat(64);
  writeAtomic(
    join(home, "state", "desktop-upgrade.json"),
    JSON.stringify({
      operation: "desktop-test",
      nonce,
      phase: "prepared",
      current: { version: "1.0.0", buildId: "old" },
      target: { version: "2.0.0", buildId: "new" },
    }),
  );
  const gate = new MaintenanceGate({
    pause: () => undefined,
    resume: () => undefined,
    activity: () => ({ running: 0, queued: 0, jobs: 0 }),
    quiet: () => Promise.resolve(true),
  });
  const identity = createIdentity(undefined, {
    kind: "desktop-sidecar",
    applyMechanism: "desktop",
    canApply: true,
    reason: "desktop-shell",
    destination: "/isolated/Arise.app/Contents/MacOS/arise",
    manual: null,
  });
  identity.productVersion = "1.0.0";
  identity.buildId = "old";
  const auth = new ApiAuth("native-token");
  const app = desktopUpgradeRoutes({ home, gate, identity: () => identity, auth });
  const request = (action: string, body: object, authorization = "Bearer native-token") =>
    app.request(`/upgrade/desktop/${action}`, {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { app, home, gate, identity, nonce, auth, request };
}

test("only bearer-authenticated, nonce-bound native preparation can pause and cancel maintenance", async () => {
  const f = fixture();
  expect((await f.request("prepare", { nonce: f.nonce }, "")).status).toBe(401);
  expect((await f.request("prepare", { nonce: f.nonce }, "Bearer wrong")).status).toBe(401);
  const cookie = f.auth.login(f.auth.loginCode());
  expect(cookie).toBeDefined();
  expect(
    (
      await f.app.request("/upgrade/desktop/prepare", {
        method: "POST",
        headers: { cookie: cookie ?? "", "content-type": "application/json" },
        body: JSON.stringify({ nonce: f.nonce }),
      })
    ).status,
  ).toBe(401);
  expect((await f.request("prepare", { nonce: "wrong".repeat(8) })).status).toBe(409);
  expect(f.gate.phase).toBe("running");
  expect((await f.request("prepare", { nonce: f.nonce })).status).toBe(200);
  expect(f.gate.phase).toBe("maintenance");
  expect((await f.request("prepare", { nonce: f.nonce })).status).toBe(409);
  expect((await f.request("cancel", { nonce: f.nonce })).status).toBe(200);
  expect(f.gate.phase).toBe("running");
  expect(desktopHandoff(f.home)?.phase).toBe("cancelled");
});

test("strict input validation and unavailable shell capability leave maintenance untouched", async () => {
  const f = fixture();
  for (const body of [{}, { nonce: "short" }, { nonce: "x".repeat(129) }, { nonce: f.nonce, destination: "/other" }])
    expect((await f.request("prepare", body)).status).toBe(400);
  f.identity.installation.canApply = false;
  expect((await f.request("prepare", { nonce: f.nonce })).status).toBe(409);
  expect((await f.request("cancel", { nonce: "wrong".repeat(8) })).status).toBe(409);
  expect(f.gate.phase).toBe("running");
});

test("native sealing excludes late cancellation and authenticated abort reopens an unchanged installation", async () => {
  const f = fixture();
  for (const action of ["seal", "abort"]) {
    expect((await f.request(action, { nonce: f.nonce }, "")).status).toBe(401);
    expect((await f.request(action, { nonce: f.nonce }, "Bearer wrong")).status).toBe(401);
    expect((await f.request(action, { nonce: "short" })).status).toBe(400);
  }
  expect((await f.request("seal", { nonce: f.nonce })).status).toBe(409);
  expect((await f.request("prepare", { nonce: f.nonce })).status).toBe(200);
  expect((await f.request("seal", { nonce: "wrong".repeat(8) })).status).toBe(409);
  expect((await f.request("seal", { nonce: f.nonce })).status).toBe(200);
  expect(desktopHandoff(f.home)?.phase).toBe("stopping");
  expect((await f.request("cancel", { nonce: f.nonce })).status).toBe(409);
  expect(f.gate.phase).toBe("maintenance");
  expect((await f.request("abort", { nonce: f.nonce })).status).toBe(200);
  expect(f.gate.phase).toBe("running");
  expect(desktopHandoff(f.home)?.phase).toBe("cancelled");
});
