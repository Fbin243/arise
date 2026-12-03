import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RuntimeConfig, render } from "./config.js";
import { profile } from "./test-profile.js";
import { permissions, serverName, skillName } from "./policy.js";

const mcp = { id: "docs", description: "", url: "https://example.test", args: [], env: {}, headers: {} };
const skill = { id: "style", description: "Style", body: "Use tabs", path: "/unused" };

test("renders locked defaults and starts an agent's rules with deny even without tool options", () => {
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
    { action: "plugin.use", resource: "*", effect: "deny" },
    { action: "plugin.use", resource: "@tarquinen/opencode-dcp", effect: "allow" },
  ]);
  expect(config["skills"]).toEqual(["/skills"]);
  expect(config["agents"]).toMatchObject({
    "arise-locked": { permissions: [{ action: "*", resource: "*", effect: "deny" }] },
    "arise-complete": { permissions: [{ action: "*", resource: "*", effect: "deny" }] },
    "arise-reader": { model: "test/model", mode: "primary" },
  });
  expect(config["agents"]).toHaveProperty("arise-reader.permissions.0", { action: "*", resource: "*", effect: "deny" });
  expect(config["permissions"]).toBeUndefined();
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
    expect(permissions(profile)).toContainEqual({ action: "compress", resource: "*", effect: "allow" });
    expect(render({ profiles: [profile], skills: [], mcps: [] }, "/skills", () => undefined).config["agents"]).toMatchObject({
      "arise-reader": { permissions: permissions(profile) },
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

const customLimits = {
  default: { min: 35000, max: 60000 },
  byModel: { "test/a": { min: "10%", max: "80%" }, "test/b": { min: 20000, max: 20000 } },
};

test("migrates the entire legacy payload regardless of key order or format, then updates and resets it", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-dcp-migrate-"));
  const directory = join(root, "config");
  const path = join(directory, "dcp.json");
  const fingerprint = join(directory, ".arise-dcp.sha256");
  const legacy = {
    minContextLimit: 100000,
    maxContextLimit: 100000,
    nudgeForce: "strong",
    nudgeFrequency: 1,
    summaryBuffer: false,
    permission: "allow",
  };
  try {
    mkdirSync(directory);
    const editedLegacy = JSON.stringify({ compress: { ...legacy, protectedTools: ["read"] }, autoUpdate: false, enabled: true });
    writeFileSync(path, editedLegacy);
    new RuntimeConfig(root, () => undefined, undefined, customLimits);
    expect(readFileSync(path, "utf8")).toBe(editedLegacy);
    writeFileSync(path, JSON.stringify({ compress: legacy, autoUpdate: false, enabled: true }, null, 2), { mode: 0o644 });
    const legacyInode = statSync(path).ino;
    new RuntimeConfig(root, () => undefined);
    expect(statSync(path).ino).toBe(legacyInode);
    new RuntimeConfig(root, () => undefined, undefined, customLimits);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      enabled: true,
      autoUpdate: false,
      compress: {
        ...legacy,
        minContextLimit: 35000,
        maxContextLimit: 60000,
        modelMinLimits: { "test/a": "10%", "test/b": 20000 },
        modelMaxLimits: { "test/a": "80%", "test/b": 20000 },
      },
    });
    const inode = statSync(path).ino;
    const fingerprintInode = statSync(fingerprint).ino;
    expect(inode).not.toBe(legacyInode);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(fingerprint).mode & 0o777).toBe(0o600);
    const a = customLimits.byModel["test/a"];
    const b = customLimits.byModel["test/b"];
    new RuntimeConfig(root, () => undefined, undefined, { ...customLimits, byModel: { "test/b": b, "test/a": a } });
    expect(statSync(path).ino).toBe(inode);
    expect(statSync(fingerprint).ino).toBe(fingerprintInode);
    new RuntimeConfig(root, () => undefined, undefined, { default: { min: "1%", max: "100%" }, byModel: {} });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      enabled: true,
      autoUpdate: false,
      compress: { ...legacy, minContextLimit: "1%", maxContextLimit: "100%" },
    });
    new RuntimeConfig(root, () => undefined);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ enabled: true, autoUpdate: false, compress: legacy });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("keeps a linked DCP file and leaves the linked configuration untouched", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-dcp-link-"));
  try {
    const config = new RuntimeConfig(root, () => undefined);
    const path = join(config.directory, "dcp.json");
    const original = join(root, "personal-dcp.json");
    const legacy = readFileSync(path, "utf8");
    writeFileSync(original, legacy);
    rmSync(path);
    symlinkSync(original, path);
    new RuntimeConfig(root, () => undefined, undefined, customLimits);
    expect(readFileSync(path, "utf8")).toBe(legacy);
    expect(readFileSync(original, "utf8")).toBe(legacy);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function tokenLimit(value: number) {
  return { default: { min: value, max: value }, byModel: {} };
}

function interruptDcpUpdate(root: string, stage: "prepare" | "payload" | "finalize"): void {
  const rename = fs.renameSync;
  let payloadPublished = false;
  const path = join(root, "config", "dcp.json");
  const fingerprint = join(root, "config", ".arise-dcp.sha256");
  const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (to === fingerprint && ((!payloadPublished && stage === "prepare") || (payloadPublished && stage === "finalize"))) {
      throw new Error(`interrupted ${stage}`);
    }
    if (to === path && stage === "payload") throw new Error(`interrupted ${stage}`);
    rename(from, to);
    if (to === path) payloadPublished = true;
  });
  try {
    expect(() => new RuntimeConfig(root, () => undefined, undefined, tokenLimit(70000))).toThrow(`interrupted ${stage}`);
  } finally {
    spy.mockRestore();
  }
}

test.each(["prepare", "payload", "finalize"] as const)("recovers DCP ownership after interruption at %s", (stage) => {
  const root = mkdtempSync(join(tmpdir(), "arise-dcp-interrupted-"));
  try {
    const config = new RuntimeConfig(root, () => undefined, undefined, tokenLimit(60000));
    const path = join(config.directory, "dcp.json");
    interruptDcpUpdate(root, stage);
    expect(readFileSync(path, "utf8")).toContain(`"maxContextLimit":${stage === "finalize" ? 70000 : 60000}`);
    new RuntimeConfig(root, () => undefined, undefined, tokenLimit(80000));
    expect(readFileSync(path, "utf8")).toContain('"maxContextLimit":80000');
    expect(readFileSync(join(config.directory, ".arise-dcp.sha256"), "utf8")).toMatch(/^[a-f0-9]{64}$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test.each(["payload", "finalize"] as const)("preserves user edits after interruption at %s", (stage) => {
  const root = mkdtempSync(join(tmpdir(), "arise-dcp-interrupted-edit-"));
  try {
    const config = new RuntimeConfig(root, () => undefined, undefined, tokenLimit(60000));
    const path = join(config.directory, "dcp.json");
    interruptDcpUpdate(root, stage);
    const installed = readFileSync(path, "utf8");
    const edit = installed.replaceAll(String(stage === "payload" ? 60000 : 70000), String(stage === "payload" ? 70000 : 60000));
    expect(edit).not.toBe(installed);
    writeFileSync(path, edit);
    new RuntimeConfig(root, () => undefined, undefined, tokenLimit(80000));
    expect(readFileSync(path, "utf8")).toBe(edit);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("finalizes ownership without replacing an already installed DCP payload", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-dcp-interrupted-noop-"));
  try {
    const config = new RuntimeConfig(root, () => undefined, undefined, tokenLimit(60000));
    const path = join(config.directory, "dcp.json");
    interruptDcpUpdate(root, "finalize");
    const inode = statSync(path).ino;
    new RuntimeConfig(root, () => undefined, undefined, tokenLimit(70000));
    expect(statSync(path).ino).toBe(inode);
    expect(readFileSync(join(config.directory, ".arise-dcp.sha256"), "utf8")).toMatch(/^[a-f0-9]{64}$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("does not claim user DCP settings, including generated-looking settings without a matching fingerprint", () => {
  const root = mkdtempSync(join(tmpdir(), "arise-dcp-edited-"));
  try {
    const config = new RuntimeConfig(root, () => undefined, undefined, customLimits);
    const path = join(config.directory, "dcp.json");
    const fingerprint = join(config.directory, ".arise-dcp.sha256");
    const generated = readFileSync(path, "utf8");
    const recorded = readFileSync(fingerprint, "utf8");
    for (const edit of [`${generated}\n`, generated.replace('"enabled":true', '"enabled":false'), '{"compress":', "null"]) {
      writeFileSync(path, edit);
      new RuntimeConfig(root, () => undefined, undefined, customLimits);
      new RuntimeConfig(root, () => undefined);
      expect(readFileSync(path, "utf8")).toBe(edit);
      expect(readFileSync(fingerprint, "utf8")).toBe(recorded);
    }
    writeFileSync(path, generated);
    rmSync(fingerprint);
    new RuntimeConfig(root, () => undefined, undefined, customLimits);
    expect(existsSync(fingerprint)).toBe(false);
    new RuntimeConfig(root, () => undefined);
    expect(readFileSync(path, "utf8")).toBe(generated);
    rmSync(path);
    new RuntimeConfig(root, () => undefined, undefined, customLimits);
    expect(readFileSync(fingerprint, "utf8")).toBe(recorded);
    const jsonc = join(config.directory, "dcp.jsonc");
    writeFileSync(jsonc, '{ "enabled": false, }');
    new RuntimeConfig(root, () => undefined);
    expect(readFileSync(path, "utf8")).toBe(generated);
    expect(readFileSync(jsonc, "utf8")).toBe('{ "enabled": false, }');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
