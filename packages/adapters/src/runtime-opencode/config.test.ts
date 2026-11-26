import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RuntimeConfig, render } from "./config.js";
import { profile } from "./test-profile.js";
import { serverName, skillName } from "./policy.js";

const mcp = { id: "docs", description: "", url: "https://example.test", args: [], env: {}, headers: {} };
const skill = { id: "style", description: "Style", body: "Use tabs", path: "/unused" };

test("renders locked defaults, disabled built-ins and explicit profiles", () => {
  const rendered = render(
    { profiles: [{ ...profile, binding: { ...profile.binding, mcps: [mcp] } }], skills: [], mcps: [] },
    "/skills",
    () => undefined,
  );
  const config = rendered.config;
  expect(config["default_agent"]).toBe("arise-locked");
  expect(config["plugins"]).toEqual(["@tarquinen/opencode-dcp@3.2.1"]);
  expect(config["instructions"]).toBeUndefined();
  expect(config["policies"]).toEqual([
    { action: "tool.use", resource: "external_directory:*", effect: "deny" },
    { action: "plugin.use", resource: "*", effect: "deny" },
    { action: "plugin.use", resource: "@tarquinen/opencode-dcp", effect: "allow" },
  ]);
  expect(config["skills"]).toEqual(["/skills"]);
  expect(config["agents"]).toMatchObject({
    build: { disabled: true },
    compaction: { disabled: true },
    "arise-locked": { permissions: [{ action: "*", resource: "*", effect: "deny" }] },
    "arise-reader": { model: "test/model", mode: "primary" },
  });
  expect(config["mcp"]).toEqual({ servers: { [serverName(mcp)]: { type: "remote", url: mcp.url, headers: {} } } });
});

test("reports servers whose environment cannot be resolved without rendering them", () => {
  const broken = { id: "docs", description: "", command: "server", args: [], env: { TOKEN: "$MISSING" }, headers: {} };
  const rendered = render({ profiles: [], skills: [], mcps: [broken] }, "/skills", () => undefined);
  expect(rendered.config["mcp"]).toEqual({ servers: {} });
  expect(rendered.failed.get(serverName(broken))).toContain("MISSING");
});

test("writes private config and skills, and only asks for a reload when the config changes", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-config-"));
  const warnings: string[] = [];
  try {
    const config = new RuntimeConfig(
      dir,
      () => undefined,
      (message) => warnings.push(message),
    );
    const withSkill = { ...profile, binding: { ...profile.binding, skills: [skill], mcps: [mcp] } };
    expect(config.replace([profile])).toBe(true);
    expect(config.needs(withSkill)).toBe(true);
    expect(config.commit(withSkill)).toEqual([skillName(skill)]);
    expect(readFileSync(join(dir, "config", "bound-skills", skillName(skill), "SKILL.md"), "utf8")).toContain("Use tabs");
    expect(readFileSync(config.path, "utf8")).toContain(serverName(mcp));
    expect(config.needs(withSkill)).toBe(false);
    expect(config.needs({ ...withSkill, binding: { ...withSkill.binding, permissions: { workspace: "write" } } })).toBe(false);
    expect(config.servers()).toEqual([serverName(mcp)]);
    expect(config.agents()).toEqual(["arise-reader"]);
    expect(config.replace([profile])).toBe(true);
    config.commit();
    expect(readFileSync(config.path, "utf8")).not.toContain(serverName(mcp));
    expect(readdirSync(join(dir, "config", "bound-skills"))).toEqual([skillName(skill)]);
    expect(config.needs({ ...profile, id: "other" })).toBe(true);
    expect(warnings).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fails a run that needs an unavailable MCP server and warns on registry reload", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-config-"));
  const warnings: string[] = [];
  try {
    const broken = { id: "broken", description: "", command: "server", args: [], env: { TOKEN: "$MISSING" }, headers: {} };
    const config = new RuntimeConfig(
      dir,
      () => undefined,
      (message) => warnings.push(message),
    );
    config.replace([{ ...profile, binding: { ...profile.binding, mcps: [broken] } }]);
    expect(warnings[0]).toContain("unavailable");
    expect(() => config.needs({ ...profile, binding: { ...profile.binding, mcps: [broken] } })).toThrow("mcp broken is unavailable");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("defaults DCP to a private 100K context threshold and grants compression to agents", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-dcp-"));
  try {
    const config = new RuntimeConfig(dir, () => undefined);
    const path = join(config.directory, "dcp.json");
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      enabled: true,
      autoUpdate: false,
      compress: {
        permission: "allow",
        maxContextLimit: 100000,
        minContextLimit: 100000,
        summaryBuffer: false,
        nudgeFrequency: 1,
        nudgeForce: "strong",
      },
    });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(render({ profiles: [profile], skills: [], mcps: [] }, "/skills", () => undefined).config["agents"]).toMatchObject({
      "arise-reader": { permissions: expect.arrayContaining([{ action: "compress", resource: "*", effect: "allow" }]) },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("preserves existing DCP JSON and JSONC settings", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-dcp-preserve-"));
  try {
    for (const extension of ["json", "jsonc"]) {
      const root = join(dir, extension);
      mkdirSync(join(root, "config"), { recursive: true });
      const path = join(root, "config", `dcp.${extension}`);
      writeFileSync(path, '{"enabled":false}');
      new RuntimeConfig(root, () => undefined);
      expect(readFileSync(path, "utf8")).toBe('{"enabled":false}');
      if (extension === "jsonc") expect(existsSync(join(root, "config", "dcp.json"))).toBe(false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
