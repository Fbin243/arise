import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { OpenCodeRuntime } from "@arise/adapters";
import { loadRegistriesUnchecked, standardLayers } from "@arise/core";
import { configureOpenCode } from "./opencode-config.js";

function publish(root: string) {
  const received: Parameters<OpenCodeRuntime["configure"]>[0][] = [];
  const warnings: string[] = [];
  configureOpenCode(
    { configure: (profiles) => void received.push(profiles) },
    [loadRegistriesUnchecked(standardLayers(root, null)).registries],
    (message) => warnings.push(message),
  );
  return { profiles: received[0] ?? [], warnings };
}

function home(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "arise-opencode-config-"));
  for (const [rel, text] of Object.entries({ "config.yaml": "configVersion: 1\n", ...files })) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}

test("publishes only enabled OpenCode agents with their resolved bindings and declared web tools", () => {
  const root = home({
    "skills/style/SKILL.md": "---\ndescription: house style\n---\nUse tabs.",
    "tools/lint.yaml": "command: eslint\nargs: [file.ts]\ndescription: lint a file\n",
    "mcps/docs.yaml": "url: https://docs.example.test/mcp\n",
    "agents/writer.yaml":
      "model: test/work\nskills: [style]\nmcps: [docs]\nruntimeOptions:\n  opencode:\n    tools:\n      lint: true\n      webfetch: true\npermissions:\n  workspace: write\n",
    "agents/reader.yaml": "model: test/read\n",
    "agents/other.yaml": "model: test/read\nruntime: unavailable\n",
    "agents/off.yaml": "model: test/read\nenabled: false\n",
  });
  const { profiles, warnings } = publish(root);
  expect(warnings).toEqual([]);
  expect(profiles.map((profile) => profile.id).sort()).toEqual(["reader", "writer"]);
  const writer = profiles.find((profile) => profile.id === "writer");
  expect(writer?.model).toBe("test/work");
  expect(writer?.binding.permissions.workspace).toBe("write");
  expect(writer?.binding.skills.map((skill) => skill.id)).toEqual(["style"]);
  expect(writer?.binding.tools.map((tool) => tool.id)).toEqual(["lint"]);
  expect(writer?.binding.mcps.map((mcp) => mcp.id)).toEqual(["docs"]);
  expect(writer?.tools).toEqual({ lint: true, webfetch: true });
});

test("leaves out agents whose bindings cannot be resolved and keeps agents without a model", () => {
  const root = home({
    "skills/off/SKILL.md": "---\nenabled: false\n---\nOff.",
    "agents/broken.yaml": "model: test/work\nskills: [off]\n",
    "agents/default.yaml": "{}\n",
  });
  const { profiles, warnings } = publish(root);
  expect(profiles.map((profile) => profile.id)).toEqual(["default"]);
  expect(profiles[0]?.model).toBeUndefined();
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("agent broken is left out");
});
