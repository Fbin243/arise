import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "bun:test";
import { RegistryError, loadRegistriesUnchecked, parseFrontmatter, standardLayers } from "./load.js";
import { loadRegistries, resolveBotId } from "./validate.js";

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "arise-reg-"));
  for (const [rel, text] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

function problemsOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (e) {
    if (e instanceof RegistryError) return e.problems;
    throw e;
  }
  return [];
}

describe("registries", () => {
  it("loads the shipped defaults without problems", () => {
    const r = loadRegistries(standardLayers(null, null));
    expect([...r.bots.keys()].sort()).toEqual(["ci-fixer", "implementer", "planner", "researcher", "reviewer"]);
    expect(r.pipelines.get("code-quest")?.value.steps.map((s) => s.id)).toEqual([
      "plan",
      "implement",
      "verify",
      "review",
      "pr",
      "ci",
      "merge",
    ]);
    expect(resolveBotId(r.bots, "igris")).toBe("implementer");
    expect(resolveBotId(r.bots, "tusk")).toBe("reviewer");
  });

  it("layers user and project files over builtin ones", () => {
    const home = tree({
      "bots/reviewer.yaml": "model: openai/gpt-x\n",
      "bots/reviewer.md": "Be strict.",
      "skills/style/SKILL.md": "---\ndescription: house style\n---\nUse tabs.",
    });
    const project = tree({ ".arise/bots/reviewer.yaml": "description: project reviewer\n" });
    const r = loadRegistries(standardLayers(home, project));
    const reviewer = r.bots.get("reviewer");
    expect(reviewer?.source).toBe("project");
    expect(reviewer?.value).toMatchObject({
      model: "openai/gpt-x",
      description: "project reviewer",
      system: "Be strict.",
      access: "read-only",
    });
    expect(r.skills.get("style")?.value).toMatchObject({ description: "house style", body: "Use tabs." });
  });

  it("applies config agent overrides through aliases", () => {
    const r = loadRegistries(standardLayers(null, null), { igris: { model: "openai/fast" } });
    expect(r.bots.get("implementer")?.value.model).toBe("openai/fast");
    expect(r.bots.get("implementer")?.value.access).toBe("worktree-write");
  });

  it("reports schema problems with the file path", () => {
    const home = tree({ "bots/broken.yaml": "access: everything\n" });
    const { problems } = loadRegistriesUnchecked(standardLayers(home, null));
    expect(problems.some((p) => p.includes("broken.yaml") && p.includes("access"))).toBe(true);
  });

  it("rejects pipelines with dangling references and cycles", () => {
    const home = tree({
      "pipelines/bad.yaml": [
        "steps:",
        "  - { id: a, kind: agent, bot: ghost, needs: [b] }",
        "  - { id: b, kind: verify, needs: [a], on: { fail: { goto: nowhere } } }",
        "  - { id: c, kind: agent, bot: reviewer, skills: [missing] }",
      ].join("\n"),
    });
    const problems = problemsOf(() => loadRegistries(standardLayers(home, null)));
    expect(problems).toContain('pipeline bad step a: unknown bot "ghost"');
    expect(problems).toContain('pipeline bad step b: goto unknown step "nowhere"');
    expect(problems).toContain('pipeline bad step c: unknown skill "missing"');
    expect(problems).toContain("pipeline bad: needs form a cycle");
  });

  it("flags disabled bots used by enabled pipelines", () => {
    const home = tree({ "bots/reviewer.yaml": "enabled: false\n" });
    const problems = problemsOf(() => loadRegistries(standardLayers(home, null)));
    expect(problems).toContain('pipeline code-quest step review: bot "reviewer" is disabled');
  });

  it("parses frontmatter", () => {
    expect(parseFrontmatter("---\na: 1\n---\nbody\n")).toEqual({ meta: { a: 1 }, body: "body" });
    expect(parseFrontmatter("plain")).toEqual({ meta: {}, body: "plain" });
  });
});

describe("examples", () => {
  it("validates every shipped example pipeline and trigger", () => {
    const dir = join(import.meta.dir, "..", "..", "..", "..", "examples");
    const r = loadRegistries(standardLayers(dir, null));
    expect([...r.pipelines.keys()].sort()).toEqual(["code-quest", "docs-review", "nightly-triage", "release-gate"]);
    expect(r.triggers.get("nightly-triage")?.value.kind).toBe("schedule");
  });

  it("rejects sub-pipelines with a clear message", () => {
    const root = tree({ "pipelines/nest.yaml": "id: nest\nsteps:\n  - { id: a, kind: pipeline }\n" });
    const problems = problemsOf(() => loadRegistries(standardLayers(root, null)));
    expect(problems.join("\n")).toContain("sub-pipelines");
  });
});
