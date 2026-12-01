import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { loadRegistriesUnchecked, parseFrontmatter } from "../packages/core/src/registry/load.js";
import { inspectMain } from "../scripts/agent-parity.js";

const root = resolve(import.meta.dir, "..");
const bundle = join(root, "defaults/agent-skills");
const names = [
  "arise-setup",
  "arise-concepts",
  "arise-pipelines",
  "arise-agent-bindings",
  "arise-scripts-actions",
  "arise-automation",
  "arise-extensions",
  "arise-quests",
  "arise-troubleshoot",
  "arise-upgrade",
];
const sections = ["Prerequisites", "Procedure", "Exact mappings", "Safety", "Verification", "Recovery"];
const concepts: Record<string, string[]> = {
  "arise-setup": ["ARISE_HOME", "ARISE_WEBHOOK_PORT", "ARISE_TUNNEL=none", "summarizer.model", "private", "unavailable"],
  "arise-concepts": ["request → route → pipeline → quest → step", "facts", "outputs", "source → event → trigger → action", "guardrails"],
  "arise-pipelines": ["needs", "input", "with", "outputs", "approval", "retry", "budget", "child", "wait", "unavailable"],
  "arise-agent-bindings": ["permissions.shell", "workspace", "SKILL.md", "mcps", "model", "not a sandbox", "unavailable"],
  "arise-scripts-actions": ["protocol 2", "shell", "capabilities", "events/<id>.yaml", "interpreter", "state", "unavailable"],
  "arise-automation": ["compiled triggers", "IANA", "verification", "TTL", "channel", "unavailable"],
  "arise-extensions": ["Extensions", "bundled", "installed", "lock", "dependencies", "publish", "unavailable"],
  "arise-quests": ["full quest ID", "key", "form", "pause", "facts", "retry", "spend", "unavailable"],
  "arise-troubleshoot": ["doctor", "metrics", "analytics", "sessions", "transcript", "redacted", "unavailable"],
};

function markdownFiles(name: string): string[] {
  const dir = join(bundle, name);
  return [join(dir, "SKILL.md"), ...readdirSync(join(dir, "references")).map((file) => join(dir, "references", file))];
}

function sourceText(dir: string): string {
  return readdirSync(join(root, dir))
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => readFileSync(join(root, dir, name), "utf8"))
    .join("\n");
}

function checkLocalLinks(path: string, name: string, text: string): void {
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1] ?? "";
    expect(target).not.toMatch(/^(?:https?:|\/|#)/);
    const linked = resolve(dirname(path), target);
    expect(linked.startsWith(`${join(bundle, name)}/`)).toBe(true);
    expect(existsSync(linked)).toBe(true);
  }
}

describe("external administrative skill bundle", () => {
  test("ships the maintained administrative bundle including capability-gated upgrades", () => {
    expect(readdirSync(bundle).sort()).toEqual([...names].sort());
  });

  for (const name of names) {
    test(`${name} has valid frontmatter and complete task workflow`, () => {
      const text = readFileSync(join(bundle, name, "SKILL.md"), "utf8");
      const { meta, body } = parseFrontmatter(text);
      expect(meta["name"]).toBe(name);
      expect(typeof meta["description"]).toBe("string");
      expect(String(meta["description"]).length).toBeGreaterThan(60);
      expect(String(meta["compatibility"])).toContain("Arise API 1");
      for (const section of sections) expect(body).toContain(`## ${section}`);
      expect(text.split("\n").length).toBeLessThan(500);
      expect(body).toMatch(/MCP/);
      expect(body).toMatch(/CLI/);
      expect(body).toMatch(/help/);
      expect(body).toMatch(/consent|approval|authority/);
      for (const concept of concepts[name] ?? []) expect(body.toLowerCase()).toContain(concept.toLowerCase());
    });

    test(`${name} bundles maintained offline references and resolves every local link`, () => {
      const files = markdownFiles(name);
      expect(files.length).toBeGreaterThan(1);
      const skill = readFileSync(files[0] ?? "", "utf8");
      expect(skill).toMatch(/\]\(references\/[a-z-]+\.md\)/);
      for (const path of files) {
        const text = readFileSync(path, "utf8");
        checkLocalLinks(path, name, text);
        if (path.endsWith("SKILL.md")) continue;
        expect(path).not.toMatch(/-v\d+\.md$/);
        expect(text).toContain("Compatibility: API 1");
        expect(text).toContain("protocol 2");
        expect(text).not.toMatch(/Foundation F|plan0?6|d138532/);
        expect(text).toContain("Sources:");
        for (const match of text.matchAll(/`((?:docs|packages)\/[^`]+)`/g)) {
          expect(existsSync(join(root, match[1] ?? ""))).toBe(true);
        }
      }
    });

    test(`${name} maps actual registered frontend names without deprecated or proxy guidance`, async () => {
      const text = markdownFiles(name)
        .map((path) => readFileSync(path, "utf8"))
        .join("\n");
      const mcp = sourceText("packages/mcp/src");
      const cli = await inspectMain();
      for (const match of text.matchAll(/\barise_[a-z_]+/g)) expect(mcp).toContain(`"${match[0]}"`);
      for (const match of text.matchAll(/`arise ([a-z][a-z-]*)/g)) {
        const command = match[1] ?? "";
        expect(Object.hasOwn(cli.children, command)).toBe(true);
      }
      expect(text).not.toMatch(/```[^\n]*\n[^\n]*(?:curl|wget)/);
      expect(text).not.toMatch(/ARISE_PROTOCOL\s*=\s*1|protocol:\s*1|protocolVersion|--protocol/);
      expect(text).not.toMatch(/permissions\.shell:\s*\[\s*["']\*/);
      if (/arise agent (?:connect|skills install)\b/.test(text)) {
        expect(readFileSync(join(root, "packages/cli/src/main.ts"), "utf8")).toContain("agent: agentCommand(");
        expect(readFileSync(join(root, "packages/cli/src/agent-command.ts"), "utf8")).toContain("supported");
      }
      expect(text).not.toMatch(/arise_http|arise_proxy/);
      expect(text).not.toMatch(/--key\s+(?!option)/);
      expect(text).not.toMatch(/```yaml[\s\S]*?\ntools:\s*\[/);
    });
  }

  test("the real registry loader ignores the administrative folder and never auto-binds its skills", () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-agent-skills-"));
    try {
      cpSync(bundle, join(dir, "agent-skills"), { recursive: true });
      mkdirSync(join(dir, "skills/runtime-note"), { recursive: true });
      writeFileSync(join(dir, "skills/runtime-note/SKILL.md"), "---\nname: runtime-note\ndescription: Runtime note\n---\nRead evidence.\n");
      mkdirSync(join(dir, "agents"));
      writeFileSync(join(dir, "agents/reader.yaml"), "model: fixture/model\npermissions:\n  workspace: read\n  shell: []\n");
      const loaded = loadRegistriesUnchecked([{ dir, source: "builtin" }]);
      expect(loaded.problems).toEqual([]);
      expect([...loaded.registries.skills.keys()]).toEqual(["runtime-note"]);
      expect(loaded.registries.agents.get("reader")?.value.skills).toEqual([]);
      for (const name of names) expect(loaded.registries.skills.has(name)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the documented deterministic pipeline passes actual registry schema validation", () => {
    const reference = readFileSync(join(bundle, "arise-pipelines/references/pipelines.md"), "utf8");
    const yaml = /```yaml\n([\s\S]*?)```/.exec(reference)?.[1];
    expect(yaml).toBeDefined();
    const dir = mkdtempSync(join(tmpdir(), "arise-agent-skills-pipeline-"));
    try {
      mkdirSync(join(dir, "pipelines"));
      writeFileSync(join(dir, "pipelines/first-run.yaml"), yaml ?? "");
      const loaded = loadRegistriesUnchecked([{ dir, source: "user" }]);
      expect(loaded.problems).toEqual([]);
      expect(loaded.registries.pipelines.get("first-run")?.value.steps[0]?.uses).toBe("facts.set");
      expect(yaml).not.toMatch(/model|agent|shell|run:/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the documented safe agent fragment validates without shell or skill grants", () => {
    const reference = readFileSync(join(bundle, "arise-agent-bindings/references/bindings.md"), "utf8");
    const yaml = /```yaml\n([\s\S]*?)```/.exec(reference)?.[1];
    expect(yaml).toBeDefined();
    const dir = mkdtempSync(join(tmpdir(), "arise-agent-skills-agent-"));
    try {
      mkdirSync(join(dir, "agents"));
      writeFileSync(join(dir, "agents/reader.yaml"), `model: fixture/model\n${yaml ?? ""}`);
      const loaded = loadRegistriesUnchecked([{ dir, source: "user" }]);
      expect(loaded.problems).toEqual([]);
      expect(loaded.registries.agents.get("reader")?.value.permissions).toEqual({ workspace: "read", shell: [] });
      expect(loaded.registries.agents.get("reader")?.value.skills).toEqual([]);
      expect(loaded.registries.agents.get("reader")?.value.mcps).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
