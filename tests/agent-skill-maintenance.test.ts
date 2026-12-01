import { expect, test } from "bun:test";
import { Glob } from "bun";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { checkAgentDocuments } from "../scripts/agent-docs.js";
import { collectAssets } from "../scripts/embed-assets.js";
import { setup } from "../packages/mcp/src/test-fixture.js";
import { previewOpenCodeConfig, openCodeConfigEvidence } from "../packages/cli/src/agent-opencode.js";

const root = resolve(import.meta.dir, "..");
const bundle = join(root, "defaults/agent-skills");
const developmentAuthority =
  /plan[\s/-]*0[0-9]|Foundation F|implementation handoff|pending integration|parent-owned|d138532|Current implemented additions/i;

async function documents(): Promise<{ path: string; text: string }[]> {
  const result: { path: string; text: string }[] = [];
  for await (const path of new Glob("**/*.md").scan({ cwd: bundle })) {
    result.push({ path, text: await readFile(join(bundle, path), "utf8") });
  }
  return result;
}

function namedTools(text: string): Set<string> {
  const names = new Set<string>();
  for (const match of text.matchAll(/\barise_[a-z0-9_]+(?:\/[a-z0-9_]+)*/g)) {
    const [first = "", ...suffixes] = match[0].split("/");
    names.add(first);
    const prefix = first.slice(0, first.lastIndexOf("_") + 1);
    for (const suffix of suffixes) names.add(`${prefix}${suffix}`);
  }
  return names;
}

test("shipped skills use product contracts instead of development milestones or editorial version pins", async () => {
  const files = await documents();
  expect(files).toHaveLength(20);
  for (const { path, text } of files) {
    expect(text, path).not.toMatch(developmentAuthority);
    expect(path).not.toMatch(/-v\d+\.md$/);
    expect(text, path).not.toMatch(/(?:OpenCode|Bun|runtime|client)\s+\d+\.\d+\.\d+/i);
    expect(text, path).not.toMatch(/references\/[^)\s]+-v\d+\.md/);
  }
  expect("plan06 Foundation F snapshot").toMatch(developmentAuthority);
  expect("Shared provisioning is parent-owned and pending integration").toMatch(developmentAuthority);
  const protocol = files.find((file) => file.path.endsWith("/protocol.md"))?.text ?? "";
  expect(protocol).toContain("protocol: 2");
  expect(protocol).toContain("ARISE_PROTOCOL=2");
});

test("the existing extended checker validates current skill links, command trees, flags and MCP names", async () => {
  expect(await checkAgentDocuments(root)).toEqual([]);
});

test("every documented MCP name including shorthand suffixes is discoverable over the real MCP transport", async () => {
  const { client, calls } = await setup();
  try {
    const available = new Set((await client.listTools()).tools.map((tool) => tool.name));
    for (const { path, text } of await documents()) {
      for (const name of namedTools(text)) expect(available.has(name), `${path}: ${name}`).toBe(true);
    }
    expect(calls).toEqual([]);
  } finally {
    await client.close();
  }
});

test("documented registry test input reaches HTTP unchanged while writes fail closed without trusted approval", async () => {
  const denied = await setup();
  try {
    const result = await denied.client.callTool({
      name: "arise_registry_save",
      arguments: { kind: "triggers", id: "example", raw: "enabled: false", scope: "user" },
    });
    expect(result.isError).toBe(true);
    expect(denied.calls).toEqual([]);
  } finally {
    await denied.client.close();
  }
  const approved = await setup({ options: { approve: async () => true } });
  try {
    const input = { payload: { action: "fixture" }, headers: { "x-fixture": "nonsecret" } };
    const result = await approved.client.callTool({
      name: "arise_registry_test",
      arguments: { kind: "webhooks", id: "example", input },
    });
    expect(result.isError).not.toBe(true);
    expect(approved.calls).toHaveLength(1);
    expect(approved.calls[0]?.body).toEqual(input);
    expect(approved.calls[0]?.url.pathname).toBe("/api/webhooks/example/test");
  } finally {
    await approved.client.close();
  }
});

test("client guidance uses adapter evidence and preserves the unsupported-version boundary", () => {
  const options = { executable: "/fixture/arise", ariseHome: "/fixture/home", apiUrl: "http://127.0.0.1:7777" };
  expect(() => previewOpenCodeConfig("{}", options, "unsupported-fixture")).toThrow("Unverified OpenCode version");
  const preview = previewOpenCodeConfig("{}", options, openCodeConfigEvidence.version);
  expect(preview.changed).toBe(true);
  expect(JSON.parse(preview.content)).toHaveProperty("mcp.servers.arise.command", ["/fixture/arise", "mcp", "serve"]);
});

test("binary asset collection includes renamed references and no stale editorial copies", async () => {
  const assets = collectAssets([{ prefix: "defaults/agent-skills", dir: bundle }]);
  const files = await documents();
  for (const { path, text } of files) {
    const source = assets[`defaults/agent-skills/${path}`];
    expect(source, path).toBeDefined();
    expect(await readFile(source ?? "", "utf8")).toBe(text);
  }
  expect(Object.keys(assets)).toHaveLength(files.length);
  expect(Object.keys(assets).some((name) => /-v\d+\.md$/.test(name))).toBe(false);
});
