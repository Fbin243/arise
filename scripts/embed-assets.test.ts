import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { assetSources, assetsHash, collectAssets, renderEntry } from "./embed-assets.ts";

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "arise-embed-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

const LAYOUT = {
  "defaults/config.yaml": "a",
  "packages/builtins/assets/code/arise-pack.yaml": "b",
  "packages/dashboard/dist/index.html": "c",
  "packages/dashboard/dist/assets/app.js": "d",
};

describe("embed assets", () => {
  it("lists every shipped file under a stable prefix", () => {
    const root = tree(LAYOUT);
    const files = collectAssets(assetSources(root));
    expect(Object.keys(files)).toEqual([
      "builtins/code/arise-pack.yaml",
      "dashboard/assets/app.js",
      "dashboard/index.html",
      "defaults/config.yaml",
    ]);
    expect(files["defaults/config.yaml"]).toBe(join(root, "defaults/config.yaml"));
  });

  it("matches the real source tree", () => {
    const files = collectAssets(assetSources(join(import.meta.dir, "..")).filter((source) => source.prefix !== "dashboard"));
    expect(Object.keys(files)).toContain("defaults/config.yaml");
    expect(Object.keys(files)).toContain("builtins/code/pipelines/code-quest.yaml");
    expect(Object.keys(files)).toContain("builtins/router/agents/router.yaml");
  });

  it("hashes names and contents", () => {
    const root = tree(LAYOUT);
    const files = collectAssets(assetSources(root));
    const before = assetsHash(files);
    expect(before).toMatch(/^[0-9a-f]{16}$/);
    expect(assetsHash(files)).toBe(before);
    writeFileSync(join(root, "defaults/config.yaml"), "changed");
    expect(assetsHash(files)).not.toBe(before);
  });

  it("renders an entry that embeds each file and registers the manifest", () => {
    const text = renderEntry({
      files: { "defaults/config.yaml": "/r/defaults/config.yaml", "dashboard/index.html": "/r/dist/index.html" },
      hash: "abc",
      assetsModule: "/r/assets.ts",
      mainModule: "/r/main.ts",
      runnerModule: "/r/citty.mjs",
    });
    expect(text).toContain('import { registerEmbeddedAssets } from "/r/assets.ts";');
    expect(text).toContain('import file0 from "/r/defaults/config.yaml" with { type: "file" };');
    expect(text).toContain('import file1 from "/r/dist/index.html" with { type: "file" };');
    expect(text).toContain('"defaults/config.yaml": file0,');
    expect(text).toContain('hash: "abc",');
    expect(text).toContain('import { runMain } from "/r/citty.mjs";');
    expect(text).toContain('const { main } = await import("/r/main.ts");');
    expect(text).toContain("await runMain(main);");
  });

  it("embeds external skills and registers binary MCP without a CLI package dependency cycle", () => {
    const text = renderEntry({
      files: { "defaults/agent-skills/arise-setup/SKILL.md": "/r/SKILL.md" },
      hash: "agent-assets",
      assetsModule: "/r/assets.ts",
      mainModule: "/r/main.ts",
      runnerModule: "/r/citty.mjs",
      agentAssetsModule: "/r/bundle-assets.ts",
      mcpModule: "/r/mcp/index.ts",
      mcpCommandModule: "/r/mcp-command.ts",
      useCliRunner: true,
    });
    expect(text).toContain('import { registerAgentSkillFiles } from "/r/bundle-assets.ts";');
    expect(text).toContain('"defaults/agent-skills/arise-setup/SKILL.md": file0,');
    expect(text).toContain("registerAgentSkillFiles({");
    expect(text).toContain('import { serveMcp } from "/r/mcp/index.ts";');
    expect(text).toContain("registerMcpRuntime(serveMcp);");
    expect(text.indexOf("registerMcpRuntime(serveMcp);")).toBeLessThan(text.indexOf("const { runCli }"));
    expect(text).toContain("await runCli();");
    expect(text).not.toContain("runMain");
  });

  it.each(["worker", "recover"] as const)("dispatches internal upgrade %s before the public CLI loads", (kind) => {
    const root = tree({
      "assets.ts": "export function registerEmbeddedAssets() {}",
      "main.ts": 'throw new Error("Public CLI must not load");',
      "internal.ts": `export async function ${kind === "worker" ? "workerMain" : "recoveryMain"}(args: string[]) { process.stdout.write(JSON.stringify(args)); return 0; }`,
    });
    writeFileSync(
      join(root, "entry.ts"),
      renderEntry({
        files: {},
        hash: "fixture",
        assetsModule: join(root, "assets.ts"),
        mainModule: join(root, "main.ts"),
        runnerModule: "/must-not-load.ts",
        useCliRunner: true,
        workerModule: kind === "worker" ? join(root, "internal.ts") : undefined,
        recoveryModule: kind === "recover" ? join(root, "internal.ts") : undefined,
      }),
    );
    const result = Bun.spawnSync([process.execPath, join(root, "entry.ts"), `__arise-upgrade-${kind}`, "fixed-operation"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe('["fixed-operation"]');
    expect(result.stderr.toString()).toBe("");
  });

  it("dispatches process supervision before the public CLI loads", () => {
    const root = tree({
      "assets.ts": "export function registerEmbeddedAssets() {}",
      "main.ts": 'throw new Error("Public CLI must not load");',
      "supervisor.ts": 'export async function processSupervisorMain() { process.stdout.write("supervised"); return 0; }',
    });
    writeFileSync(
      join(root, "entry.ts"),
      renderEntry({
        files: {},
        hash: "supervisor",
        assetsModule: join(root, "assets.ts"),
        mainModule: join(root, "main.ts"),
        runnerModule: "/must-not-load.ts",
        useCliRunner: true,
        supervisorModule: join(root, "supervisor.ts"),
      }),
    );
    const result = Bun.spawnSync([process.execPath, join(root, "entry.ts"), "__arise-process-supervisor"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe("supervised");
    expect(result.stderr.toString()).toBe("");
  });
});
