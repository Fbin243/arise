import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { RegistryError, loadRegistriesUnchecked, parseFrontmatter, standardLayers } from "./load.js";
import { ActionRegistry as KindRegistry } from "../actions/registry.js";
import { tree } from "../test-support.js";
import { loadRegistries, validateRegistries, warnRegistries } from "./validate.js";
import { resolveAgentId as resolveBotId } from "./agents.js";

function problemsOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (e) {
    if (e instanceof RegistryError) return e.problems;
    throw e;
  }
  return [];
}

const BOTS = {
  "bots/planner.yaml": "model: test/a\naliases: [bellion]\n",
  "bots/reviewer.yaml": "model: test/a\naliases: [tusk]\n",
  "bots/implementer.yaml": "model: test/b\naccess: worktree-write\naliases: [igris]\n",
};

describe("step rules", () => {
  const stepOf = (on: string) => {
    const home = tree({ "pipelines/p.yaml": `steps:\n  - { id: a, kind: notify, on: ${on} }\n  - { id: b, kind: notify, needs: [a] }\n` });
    return loadRegistries(standardLayers(home, null)).pipelines.get("p")?.value.steps[0];
  };

  it("reads revise and keeps the v1 changes key as an alias", () => {
    expect(stepOf("{ revise: { goto: a } }")?.on).toEqual({ revise: expect.objectContaining({ goto: "a" }) });
    expect(stepOf("{ changes: { goto: a } }")?.on).toEqual({ revise: expect.objectContaining({ goto: "a" }) });
    expect(stepOf("{ changes: { goto: b }, revise: { goto: a } }")?.on.revise?.goto).toBe("a");
    expect(stepOf("{ fail: { goto: a }, timeout: { goto: b } }")?.on).toEqual({
      fail: expect.objectContaining({ goto: "a" }),
      timeout: expect.objectContaining({ goto: "b" }),
    });
  });

  it("validates a revise goto like any other", () => {
    const home = tree({ "pipelines/p.yaml": "steps:\n  - { id: a, kind: notify, on: { changes: { goto: nowhere } } }\n" });
    expect(problemsOf(() => loadRegistries(standardLayers(home, null))).join("\n")).toContain('goto unknown step "nowhere"');
  });
});

describe("registries", () => {
  it("ships no domain content in the builtin defaults", () => {
    const r = loadRegistries(standardLayers(null, null));
    expect([...r.agents.keys()]).toEqual([]);
    expect([...r.pipelines.keys()]).toEqual([]);
    expect([...r.cron.keys()]).toEqual([]);
    expect([...r.webhooks.keys()]).toEqual([]);
  });

  it("layers integration, user and project files in order", () => {
    const ext = tree({ ...BOTS });
    const home = tree({
      "bots/reviewer.yaml": "model: openai/gpt-x\n",
      "bots/reviewer.md": "Be strict.",
      "skills/style/SKILL.md": "---\ndescription: house style\n---\nUse tabs.",
    });
    const project = tree({ ".arise/bots/reviewer.yaml": "description: project reviewer\n" });
    const r = loadRegistries(standardLayers(home, project, undefined, [{ dir: ext, source: "builtin", version: 1 }]));
    const reviewer = r.agents.get("reviewer");
    expect(reviewer?.source).toBe("project");
    expect(reviewer?.value).toMatchObject({
      model: "openai/gpt-x",
      description: "project reviewer",
      system: "Be strict.",
      permissions: { workspace: "read" },
    });
    expect(r.agents.get("planner")?.source).toBe("builtin");
    expect(r.skills.get("style")?.value).toMatchObject({ description: "house style", body: "Use tabs." });
    expect(resolveBotId(r.agents, "igris")).toBe("implementer");
  });

  it("applies config agent overrides through aliases", () => {
    const ext = tree({ ...BOTS });
    const r = loadRegistries(standardLayers(null, null, undefined, [{ dir: ext, source: "builtin", version: 1 }]), {
      igris: { model: "openai/fast" },
    });
    expect(r.agents.get("implementer")?.value.model).toBe("openai/fast");
    expect(r.agents.get("implementer")?.value.permissions.workspace).toBe("write");
  });

  it("reports schema problems with the file path", () => {
    const home = tree({ "bots/broken.yaml": "access: everything\n" });
    const { problems } = loadRegistriesUnchecked(standardLayers(home, null));
    expect(problems.some((p) => p.includes("broken.yaml") && p.includes("access"))).toBe(true);
  });

  it("rejects pipelines with dangling references and cycles", () => {
    const home = tree({
      ...BOTS,
      "pipelines/bad.yaml": [
        "steps:",
        "  - { id: a, kind: agent, bot: ghost, needs: [b] }",
        "  - { id: b, kind: shell, needs: [a], on: { fail: { goto: nowhere } } }",
        "  - { id: c, kind: agent, bot: reviewer, skills: [missing] }",
      ].join("\n"),
    });
    const problems = problemsOf(() => loadRegistries(standardLayers(home, null)));
    expect(problems).toContain('pipeline bad step a: unknown agent "ghost"');
    expect(problems).toContain('pipeline bad step b: goto unknown step "nowhere"');
    expect(problems).toContain('pipeline bad step c: unknown skill "missing"');
    expect(problems).toContain("pipeline bad: needs form a cycle");
  });

  it("flags disabled bots used by enabled pipelines", () => {
    const home = tree({
      ...BOTS,
      "bots/reviewer.yaml": "model: test/a\nenabled: false\n",
      "pipelines/p.yaml": "steps:\n  - { id: review, kind: agent, bot: reviewer }\n",
    });
    const problems = problemsOf(() => loadRegistries(standardLayers(home, null)));
    expect(problems).toContain('pipeline p step review: agent "reviewer" is disabled');
  });

  it("warns, without a problem, about deliver targets that name a disabled notifier", () => {
    const home = tree({
      "notifiers/off.yaml": "run: a.sh\nenabled: false\n",
      "cron/j.yaml": "action: { kind: script, run: a.sh }\ndeliver: [off, local]\n",
      "webhooks/h.yaml": "signature: none\nactions: [{ emit: custom.x }]\ndeliver: [off]\n",
    });
    const r = loadRegistries(standardLayers(home, null));
    expect(validateRegistries(r)).toEqual([]);
    expect(warnRegistries(r)).toEqual([
      'cron j: notifier "off" is disabled, deliveries to it are skipped',
      'webhook h: notifier "off" is disabled, deliveries to it are skipped',
    ]);
  });

  it("still rejects deliver targets that name no notifier", () => {
    const home = tree({ "cron/j.yaml": "action: { kind: script, run: a.sh }\ndeliver: [ghost]\n" });
    expect(problemsOf(() => loadRegistries(standardLayers(home, null)))).toEqual([
      'cron j: unknown deliver target "ghost" (use local, telegram or a channel id)',
    ]);
  });

  it("reports an old-format pipeline file as a problem and keeps loading the rest", () => {
    const home = tree({
      ...BOTS,
      "pipelines/stale.yaml": "steps: not-a-list\n",
      "pipelines/good.yaml": "steps:\n  - { id: a, kind: agent, bot: planner }\n",
    });
    const { registries, problems } = loadRegistriesUnchecked(standardLayers(home, null));
    expect(problems.join("\n")).toContain("stale.yaml");
    expect([...registries.pipelines.keys()]).toEqual(["good"]);
    expect([...registries.agents.keys()].sort()).toEqual(["implementer", "planner", "reviewer"]);
  });

  it("parses frontmatter", () => {
    expect(parseFrontmatter("---\na: 1\n---\nbody\n")).toEqual({ meta: { a: 1 }, body: "body" });
    expect(parseFrontmatter("plain")).toEqual({ meta: {}, body: "plain" });
  });
});

describe("wait, cron and webhook validation", () => {
  const kinds = new KindRegistry().sets();
  const check = (files: Record<string, string>) =>
    problemsOf(() => loadRegistries(standardLayers(tree({ ...BOTS, ...files }), null), {}, kinds));

  it("rejects the watchers step key and points at quest-bound watches", () => {
    const p = check({ "pipelines/w.yaml": "steps:\n  - { id: a, kind: wait, watchers: [ci-status] }\n" });
    expect(p.join("\n")).toContain("watchers: on steps is no longer supported; start a watch bound to the quest");
  });

  it("requires triggers on wait steps and rejects wait fields elsewhere", () => {
    expect(check({ "pipelines/w.yaml": "steps:\n  - { id: a, kind: wait }\n" }).join()).toContain("with triggers:");
    const p = check({ "pipelines/n.yaml": "steps:\n  - { id: a, kind: notify, until: { event: custom.x } }\n" });
    expect(p.join("\n")).toContain("Unrecognized key(s) in object: 'until'");
  });

  it("accepts custom and quest events and validates watch durations", () => {
    expect(
      check({
        "pipelines/ok.yaml": "steps:\n  - { id: a, kind: wait, until: { event: custom.go }, failOn: { event: quest.steer } }\n",
      }),
    ).toEqual([]);
    const p = check({
      "pipelines/bad.yaml": "steps:\n  - { id: a, kind: wait, until: { event: nope.go }, poll: { every: soon, probe: nope.probe } }\n",
    });
    expect(p.join("\n")).toContain('unknown event "nope.go"');
    expect(p.join("\n")).toContain('every "soon" is not a duration');
  });

  it("validates cron schedules and actions", () => {
    expect(check({ "cron/a.yaml": "schedule: every 2h\naction: { kind: agent, bot: planner, prompt: hi }\n" })).toEqual([]);
    expect(check({ "cron/b.yaml": "schedule: 'not a cron'\naction: { kind: agent, bot: planner, prompt: hi }\n" }).join("\n")).toContain(
      "bad cron expression",
    );
    expect(check({ "cron/c.yaml": "action: { kind: pipeline, pipeline: ghost }\n" })).toEqual(['cron c: unknown pipeline "ghost"']);
    expect(check({ "cron/d.yaml": "action: { kind: agent, bot: ghost, prompt: x }\n" })).toEqual(['cron d: unknown agent "ghost"']);
  });

  it("validates webhook actions", () => {
    const p = check({
      "webhooks/h.yaml":
        "secret: S\nverify: { kind: hmac-sha256, header: x-sig }\nactions:\n  - { emit: nope.thing }\n  - { cron: ghost }\n  - { pipeline: ghost }\n",
    });
    expect(p.join("\n")).toContain('unknown event "nope.thing"');
    expect(p).toContain('webhook h: unknown cron job "ghost"');
    expect(p).toContain('webhook h: unknown pipeline "ghost"');
    const bare = check({ "webhooks/v.yaml": "verify: { kind: hmac-sha256, header: x-sig }\n" }).join("\n");
    expect(bare).toContain("webhooks/v.yaml:1:9: verify.hmac-sha256.secret");
    expect(bare).toContain("expected string");
  });

  it("points a nested pipeline step at pipeline.call and pipeline.start", () => {
    const root = tree({ "pipelines/nest.yaml": "id: nest\nsteps:\n  - { id: a, kind: pipeline }\n" });
    const problems = problemsOf(() => loadRegistries(standardLayers(root, null)));
    expect(problems.join("\n")).toContain("uses: pipeline.call");
  });
});

describe("examples", () => {
  it("validates every shipped example together with the builtin data", () => {
    const root = join(import.meta.dir, "..", "..", "..", "..");
    const layers = [
      { dir: join(root, "packages", "builtins", "assets", "code"), source: "builtin" as const },
      { dir: join(root, "packages", "builtins", "assets", "github"), source: "builtin" as const },
    ];
    const r = loadRegistries(standardLayers(join(root, "examples", "arise"), null, undefined, layers));
    expect([...r.pipelines.keys()].sort()).toEqual([
      "call-review",
      "code-quest",
      "deploy-and-wait",
      "docs-review",
      "release-gate",
      "research",
      "research-topic",
      "shell-checks",
      "wait-event",
    ]);
    const research = r.pipelines.get("research")?.value;
    expect(research?.steps.find((step) => step.id === "research")).toMatchObject({
      uses: "pipeline.call",
      map: { over: "steps.topics.outputs.items", maxParallel: 3, as: "item" },
    });
    expect(research?.onCancel.map((step) => step.id)).toEqual(["tell-cancelled"]);
    expect(r.pipelines.get("call-review")?.value.steps.find((step) => step.id === "review")?.uses).toBe("pipeline.call");
    expect([...r.cron.keys()].sort()).toEqual(["daily-digest", "k8s-crashloop", "nightly-checks"]);
    expect(r.cron.get("nightly-checks")?.value.schedule).toBe("0 3 * * *");
    expect([...r.webhooks.keys()].sort()).toEqual(["alert", "github", "gitlab-mr", "stripe"]);
    expect(r.webhooks.get("github")?.value.then).toHaveLength(1);
    expect(r.webhooks.get("gitlab-mr")?.value).toMatchObject({
      parser: "scripts/gitlab-mr-transform.sh",
      signature: "gitlab",
      rateLimitPerMin: 60,
      coalesce: { windowSec: 20, maxWaitSec: 120 },
    });
    expect(r.webhooks.get("stripe")?.value.then[0]?.when).toBe("stripe.payment.failed");
    expect([...r.channels.keys()].sort()).toEqual(["log", "teams"]);
    expect([...r.watchers.keys()].sort()).toEqual(["acme.http-status", "k8s-pods"]);
    expect([...r.triggers.keys()]).toEqual(["vip-ticket"]);
    expect([...r.runtimes.keys()]).toEqual(["echo"]);
    expect([...r.agents.keys()].sort()).toEqual(["ci-fixer", "implementer", "planner", "researcher", "reviewer", "scribe"]);
    expect(r.agents.get("scribe")?.value.system).toContain("short, factual summaries");
    expect([...r.skills.keys()]).toEqual(["house-style"]);
    expect([...r.mcps.keys()]).toEqual(["github"]);
    expect([...r.tools.keys()]).toEqual(["lint"]);
  });
});
