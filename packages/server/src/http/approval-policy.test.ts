import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "../app/test-support.js";

test("approval policy requires authentication and reads uncached user grants including revocation", async () => {
  const { app, rawApp, home, engine } = setup();
  try {
    expect((await rawApp.request("/api/config/approval-policy")).status).toBe(401);
    const initial = await app.request("/api/config/approval-policy");
    expect(initial.headers.get("cache-control")).toBe("no-store");
    expect(await initial.json()).toEqual({ allow: [] });
    writeFileSync(join(home, "config.yaml"), "approval:\n  allow: [request_submit]\n");
    expect(await (await app.request("/api/config/approval-policy")).json()).toEqual({ allow: ["request_submit"] });
    writeFileSync(join(home, "config.yaml"), "approval:\n  allow: []\n");
    expect(await (await app.request("/api/config/approval-policy")).json()).toEqual({ allow: [] });
    writeFileSync(join(home, "config.yaml"), "approval:\n  allow: ['*']\n");
    expect((await app.request("/api/config/approval-policy")).status).toBeGreaterThanOrEqual(400);
  } finally {
    engine.close();
  }
});

test("project config replacement cannot install an approval policy", async () => {
  const { app, rt, engine } = setup();
  try {
    for (const content of [{ value: { approval: { allow: [] } } }, { raw: "approval:\n  allow: [request_submit]\n" }]) {
      const response = await app.request(`/api/config?scope=project&repo=${rt.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(content),
      });
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
  } finally {
    engine.close();
  }
});
