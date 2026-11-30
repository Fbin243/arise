import { describe, expect, test } from "bun:test";
import { discoverPacks } from "./discover.js";
import { statesOf } from "./integration-check.js";
import { fixture, install, manifestText, remote } from "./test-support.js";

async function discovered(states: Parameters<typeof statesOf>[0] | undefined) {
  const f = fixture();
  remote(f, "acme/needs", [
    { files: { "arise-pack.yaml": manifestText({ id: "acme/needs", requires: { integrations: ["github"] } }) }, tag: "v1.0.0" },
  ]);
  await install(f, "github:acme/needs@v1.0.0");
  const packs = discoverPacks({
    home: f.home,
    projectDir: null,
    moduleLayers: [],
    settings: {},
    apiVersion: 1,
    ...(states === undefined ? {} : { integrations: statesOf(states) }),
  });
  return packs.find((pack) => pack.id === "acme/needs");
}

describe("discoverPacks integration requirements", () => {
  test("a missing integration invalidates the pack", async () => {
    const pack = await discovered([{ id: "code", status: "active" }]);
    expect(pack?.enabled).toBe(false);
    expect(pack?.problems.join("\n")).toContain("requires integration github, which does not exist");
  });

  test("an inactive integration only warns", async () => {
    const pack = await discovered([{ id: "github", status: "disabled" }]);
    expect(pack).toMatchObject({ enabled: true, problems: [] });
    expect(pack?.warnings).toEqual(["pack acme/needs requires integration github, which is not active"]);
  });

  test("an active integration or no integration data raises nothing", async () => {
    expect(await discovered([{ id: "github", status: "active" }])).toMatchObject({ enabled: true, warnings: [] });
    expect(await discovered(undefined)).toMatchObject({ enabled: true, warnings: [] });
  });
});
