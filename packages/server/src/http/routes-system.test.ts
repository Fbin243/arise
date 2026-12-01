import { describe, expect, it } from "bun:test";
import { setup } from "../app/test-support.js";
import { buildIdentity } from "../upgrade/identity.js";

describe("GET /api/version", () => {
  it("needs authentication while health stays minimal", async () => {
    const { rawApp } = setup();
    expect((await rawApp.request("/api/version")).status).toBe(401);
    expect((await rawApp.request("/api/version", { headers: { authorization: "Bearer test-api-token" } })).status).toBe(200);
    expect(await (await rawApp.request("/api/health")).json()).toEqual({ ok: true });
  });

  it("reports the running build without any release catalog or network", async () => {
    const { app } = setup();
    const res = await app.request("/api/version");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as {
      productVersion: string;
      apiVersion: number;
      configVersion: number;
      schemaIndex: number;
      bootId: string;
    };
    const expected = buildIdentity(undefined);
    expect(body).toMatchObject({
      productVersion: expected.productVersion,
      apiVersion: expected.apiVersion,
      configVersion: expected.configVersion,
      schemaIndex: expected.schemaIndex,
      installation: { kind: "source", canApply: false, reason: "source-checkout" },
    });
    expect(body.bootId.length).toBeGreaterThan(8);
  });
});
