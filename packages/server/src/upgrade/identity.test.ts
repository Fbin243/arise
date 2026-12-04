import { expect, test } from "bun:test";
import { CONFIG_VERSION, SCHEMA_INDEX } from "@arise/core";
import { API_VERSION } from "@arise/sdk/plugin";
import pkg from "../../package.json" with { type: "json" };
import { computeBuildId } from "./build-id.js";
import { buildIdentity, createIdentity } from "./identity.js";
import type { Installation } from "./installation.js";

const installation: Installation = {
  kind: "source",
  applyMechanism: "manual",
  canApply: false,
  reason: "source-checkout",
  destination: null,
  manual: null,
};

test("product, API, config and schema versions stay separate concepts", () => {
  const identity = buildIdentity(undefined);
  expect(identity.productVersion).toBe(pkg.version);
  expect(identity.apiVersion).toBe(API_VERSION);
  expect(identity.configVersion).toBe(CONFIG_VERSION);
  expect(identity.schemaIndex).toBe(SCHEMA_INDEX);
  expect(identity.buildId).toBe("source");
  expect(identity.upgradeProtocolVersion).toBe(1);
});

test("compiled builds derive the build id from version and embedded assets", () => {
  const identity = buildIdentity("abc123", "2.0.0");
  expect(identity.buildId).toBe(computeBuildId("2.0.0", "abc123"));
  expect(identity.assetsHash).toBe("abc123");
});

test("each boot gets its own id", () => {
  const a = createIdentity(undefined, installation);
  const b = createIdentity(undefined, installation);
  expect(a.bootId).not.toBe(b.bootId);
  expect(createIdentity(undefined, installation, "fixed").bootId).toBe("fixed");
});

test("the product version matches every package manifest", async () => {
  const root: { version: string } = await Bun.file(new URL("../../../../package.json", import.meta.url)).json();
  expect(buildIdentity(undefined).productVersion).toBe(root.version);
});
