import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readManifest, parseManifest, resolveConfig } from "./manifest.js";
import { manifestText, tempDir, writeTree } from "./test-support.js";

describe("manifest", () => {
  test("accepts the documented example", () => {
    const text = `${manifestText({
      requires: { packs: { "acme/zendesk-kit": "^2.1" }, env: ["ZENDESK_TOKEN"], bins: ["python3"] },
      permissions: { network: ["api.zendesk.com"], workspace: "none", repo: false, secrets: ["ZENDESK_TOKEN"] },
      config: { type: "object", properties: { queue: { type: "string", default: "support" } } },
      exports: { pipelines: ["ticket-triage"], actions: ["zendesk.fetch"] },
    })}`;
    const read = parseManifest(text);
    expect(read.problems).toEqual([]);
    expect(read.manifest?.requires.packs).toEqual({ "acme/zendesk-kit": "^2.1" });
    expect(read.manifest?.permissions.workspace).toBe("none");
  });

  test.each([
    ["a bad id", { id: "NoSlash" }],
    ["a non-exact version", { version: "^1.0.0" }],
    ["a bad arise range", { arise: "not a range" }],
    ["an integration id with a slash", { requires: { integrations: ["arise/github"] } }],
    ["an uppercase integration id", { requires: { integrations: ["GitHub"] } }],
    ["a lowercase env name", { requires: { env: ["token"] } }],
    ["an unknown key", { surprise: true }],
    ["a config that is not an object schema", { config: { type: "string" } }],
    ["an invalid config schema", { config: { type: "object", properties: { a: { type: "nope" } } } }],
  ])("rejects %s", (_label, over) => {
    expect(parseManifest(manifestText(over)).problems.length).toBeGreaterThan(0);
  });

  test("requires.integrations lists integration ids and defaults to empty", () => {
    expect(parseManifest(manifestText({ requires: { integrations: ["github", "code"] } })).manifest?.requires.integrations).toEqual([
      "github",
      "code",
    ]);
    const bare = parseManifest(manifestText());
    expect(bare.problems).toEqual([]);
    expect(bare.manifest?.requires.integrations).toEqual([]);
  });

  test("reports yaml errors and missing files", () => {
    expect(parseManifest("a: [").problems[0]).toContain("arise-pack.yaml");
    const dir = tempDir();
    expect(readManifest(dir).problems[0]).toContain("is missing");
    writeTree(dir, { "arise-pack.yaml": manifestText() });
    expect(readManifest(dir).manifest?.id).toBe("acme/hello");
    expect(readManifest(join(dir, "nope")).manifest).toBeUndefined();
  });

  test("validates and defaults pack config with its json schema", () => {
    const manifest = parseManifest(
      manifestText({
        config: {
          type: "object",
          additionalProperties: false,
          properties: { queue: { type: "string", default: "support" }, n: { type: "integer" } },
        },
      }),
    ).manifest;
    if (manifest === undefined) throw new Error("manifest");
    expect(resolveConfig(manifest, {})).toEqual({ value: { queue: "support" }, problems: [] });
    expect(resolveConfig(manifest, { n: "x" }).problems[0]).toContain("config /n");
    expect(resolveConfig(manifest, { extra: 1 }).problems.length).toBe(1);
    const bare = parseManifest(manifestText()).manifest;
    if (bare === undefined) throw new Error("manifest");
    expect(resolveConfig(bare, { a: 1 }).problems[0]).toContain("declares no config schema");
    expect(resolveConfig(bare, {})).toEqual({ value: {}, problems: [] });
  });
});
