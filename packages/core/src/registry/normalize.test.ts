import { expect, test } from "bun:test";
import { normalizeConfig, normalizeEntry } from "./normalize.js";
import { normalizeStep } from "./normalize-pipeline.js";
import { Unsupported } from "./normalize-support.js";

type Rec = Record<string, unknown>;

function steps(raw: Rec): Rec[] {
  return raw["steps"] as Rec[];
}

test("rewrites v1 kind, bot, access, action and webhook actions", () => {
  expect(normalizeStep({ id: "a", kind: "agent", bot: "planner", prompt: "go" }).step).toEqual({
    id: "a",
    uses: "agent",
    with: { agent: "planner", prompt: "go" },
  });
  expect(normalizeStep({ id: "s", kind: "shell", run: "ls" }).step["uses"]).toBe("script");
  expect(normalizeEntry("agents", { access: "worktree-write", tools: ["search"] }).raw).toMatchObject({
    permissions: { workspace: "write" },
    runtimeOptions: { opencode: { tools: { search: true } } },
  });
  expect(normalizeEntry("cron", { action: { kind: "pipeline", pipeline: "p" } }).raw["then"]).toEqual({
    uses: "pipeline.start",
    with: { pipeline: "p" },
  });
  expect(normalizeEntry("webhooks", { actions: [{ emit: "custom.x" }] }).raw["then"]).toEqual([
    { uses: "event.emit", with: { event: "custom.x" } },
  ]);
});

test("rejects leftover step watchers", () => {
  expect(() => normalizeStep({ id: "w", kind: "wait", watchers: ["ci"] })).toThrow("watchers:");
});

test("renames commit, push, durations, retry, limits and on.changes", () => {
  const out = normalizeEntry("pipelines", {
    limits: { maxFixLoops: 3, maxCostPerQuestUsd: 5, maxMinutes: 10 },
    steps: [
      {
        id: "a",
        kind: "agent",
        bot: "w",
        prompt: "go",
        commit: "save it",
        timeoutMin: 20,
        idleMin: 0.5,
        maxWaitMin: 90,
        retry: { max: 2, backoffSec: [30, 120] },
        on: { changes: { goto: "a", commit: "amend" } },
      },
    ],
  });
  expect(out.raw["limits"]).toEqual({ maxLoops: 3, maxCostUsd: 5, maxMinutes: 10 });
  const [agent] = steps(out.raw);
  expect(agent).toMatchObject({
    with: { agent: "w", checkpoint: "save it" },
    timeout: "20m",
    idle: "30s",
    maxWait: "90m",
    retry: { max: 2, backoff: ["30s", "2m"] },
    on: { revise: { goto: "a", checkpoint: "amend" } },
  });
  expect(agent).not.toHaveProperty("timeoutMin");
  const notes = out.notes.join("\n");
  expect(notes).toContain("commit is deprecated, use checkpoint");
  expect(notes).toContain("timeoutMin is deprecated, use timeout: 20m");
  expect(notes).toContain("limits: maxFixLoops is deprecated, use maxLoops");
  const modern = normalizeEntry("pipelines", { steps: [{ id: "a", uses: "agent", with: { agent: "w", commit: "x" } }] });
  expect(steps(modern.raw)[0]).toMatchObject({ with: { checkpoint: "x" } });
  const changes = normalizeEntry("pipelines", {
    steps: [{ id: "a", uses: "agent", with: { agent: "w" }, on: { changes: { goto: "a" } } }],
  });
  expect(steps(changes.raw)[0]).toMatchObject({ on: { revise: { goto: "a" } } });
  expect(changes.notes.join("\n")).toContain("on.changes is deprecated");
});

test("a v2 document passes through the normalizer untouched", () => {
  const doc = {
    limits: { maxLoops: 2 },
    steps: [{ id: "a", uses: "script", timeout: "5m", when: "labels.env == 'prod'", with: { run: "scripts/x.sh" } }],
  };
  expect(normalizeEntry("pipelines", structuredClone(doc))).toEqual({ raw: doc, notes: [] });
});

test("onlyOnLoop becomes a when expression that also follows upstream loop-only steps", () => {
  const out = normalizeEntry("pipelines", {
    steps: [
      { id: "fix", kind: "notify", with: { onlyOnLoop: true, text: "x" } },
      { id: "push-it", kind: "notify", needs: ["fix"], with: { onlyOnLoop: true, text: "y" } },
      { id: "done", kind: "notify", needs: ["push-it"], with: { text: "z" } },
    ],
  });
  const [fix, push, done] = steps(out.raw);
  expect(fix?.["when"]).toBe("input.given == true");
  expect(push?.["when"]).toBe("input.given == true || steps.fix.state == 'succeeded'");
  expect(done).not.toHaveProperty("when");
  expect(JSON.stringify(out.raw)).not.toContain("onlyOnLoop");
  expect(out.notes.join("\n")).toContain("onlyOnLoop is deprecated");
});

test("{{diff}} and {{repo.diff}} become the output of an inserted repo.diff step", () => {
  const out = normalizeEntry("pipelines", {
    steps: [
      { id: "build", uses: "script", with: { shell: "x" } },
      { id: "a", uses: "agent", needs: ["build"], stage: "reviewing", with: { agent: "r", prompt: "Review {{diff}} and {{repo.diff}}" } },
    ],
  });
  const [build, diff, agent] = steps(out.raw);
  expect(build?.["id"]).toBe("build");
  expect(diff).toEqual({ id: "a-diff", uses: "repo.diff", stage: "reviewing", needs: ["build"] });
  expect(agent).toMatchObject({
    needs: ["a-diff"],
    with: { prompt: "Review {{ steps.a-diff.outputs.diff }} and {{ steps.a-diff.outputs.diff }}" },
  });
  expect(out.notes.join("\n")).toContain("a repo.diff step (a-diff) now provides");
  const cron = normalizeEntry("cron", { ["then"]: { uses: "agent", with: { agent: "r", prompt: "{{diff}}" } } });
  expect(JSON.stringify(cron.raw)).toContain("{{diff}}");
  expect(normalizeEntry("skills", { body: "{{diff}}" }).raw["body"]).toBe("{{diff}}");
});

test("reports what cannot be migrated: verdict, react, literal env values, transform with parser", () => {
  const unsupported = (kind: string, raw: Rec): Unsupported => {
    try {
      normalizeEntry(kind, raw);
    } catch (error) {
      if (error instanceof Unsupported) return error;
    }
    throw new Error("expected an unsupported migration");
  };
  const verdict = unsupported("pipelines", { steps: [{ id: "r", uses: "agent", with: { agent: "a", verdict: "APPROVE" } }] });
  expect(verdict.message).toContain("verdict");
  expect(verdict.path).toEqual(["steps", "r", "with", "verdict"]);
  expect(
    unsupported("pipelines", { steps: [{ id: "w", kind: "wait", until: { event: "x" }, react: [{ event: "y", agent: "a" }] }] }).message,
  ).toContain("wait.react was removed");
  expect(
    unsupported("pipelines", { steps: [{ id: "s", kind: "script", with: { run: "a.sh", env: { TOKEN: "literal" } } }] }).message,
  ).toContain("env values must be");
  expect(unsupported("webhooks", { transform: "t.sh", parser: "github.hooks" }).message).toContain("cannot be combined");
  expect(unsupported("triggers", { when: "a", if: { nested: { x: 1 } }, ["then"]: { uses: "x" } }).message).toContain(
    "string, number or boolean",
  );
});

test("webhooks: transform, payloadMap, signature, filter, coalesce and single braces move to v2 keys", () => {
  const out = normalizeEntry("webhooks", {
    secret: "$" + "{HOOK_SECRET}",
    signature: "generic",
    signatureHeader: "x-sig",
    signaturePrefix: "sha256=",
    filter: { "payload.severity": "critical" },
    transform: "scripts/t.sh",
    prompt: "Alert {name}: {summary}",
    coalesce: { key: "{project}", windowSec: 20, maxWaitSec: 120 },
    rateLimitPerMin: 30,
    actions: [{ emit: "custom.x", payloadMap: { who: "payload.name" }, filter: { a: 1 } }],
  });
  expect(out.raw).toMatchObject({
    verify: { "hmac-sha256": { secret: "HOOK_SECRET", header: "x-sig", prefix: "sha256=" } },
    match: { "payload.severity": "critical" },
    parser: "scripts/t.sh",
    prompt: "Alert {{ name }}: {{ summary }}",
    coalesce: { key: "{{ project }}", window: "20s", maxWait: "2m" },
    rateLimit: "30/min",
    ["then"]: [{ uses: "event.emit", match: { a: 1 }, with: { event: "custom.x", payload: { who: "{{ payload.name }}" } } }],
  });
  for (const gone of ["secret", "signature", "signatureHeader", "filter", "transform", "rateLimitPerMin", "actions"]) {
    expect(out.raw).not.toHaveProperty(gone);
  }
  const gitlab = normalizeEntry("webhooks", { secret: "S", signature: "gitlab" });
  expect(gitlab.raw).toMatchObject({ verify: { token: { secret: "S", header: "x-gitlab-token" } } });
});

test("triggers: if records become match and bare paths become expressions; channels, guardrails, actions, watchers", () => {
  const match = normalizeEntry("triggers", { when: "a", if: { priority: "high" }, rateLimit: "20/m", ["then"]: { uses: "x" } });
  expect(match.raw).toMatchObject({ match: { priority: "high" }, rateLimit: "20/min" });
  expect(match.raw).not.toHaveProperty("if");
  expect(normalizeEntry("triggers", { when: "a", if: "draft", ["then"]: { uses: "x" } }).raw["if"]).toBe("event.draft == true");
  expect(normalizeEntry("channels", { run: "x.sh", timeoutSec: 20 }).raw).toEqual({ send: "x.sh", timeout: "20s" });
  expect(normalizeEntry("guardrails", { points: ["beforeAgent"], run: "g.sh", timeoutSec: 5 }).raw).toEqual({
    on: ["beforeAgent"],
    run: "g.sh",
    timeout: "5s",
  });
  expect(normalizeEntry("actions", { options: { type: "object" }, run: "a.sh" }).raw).toEqual({ with: { type: "object" }, run: "a.sh" });
  expect(normalizeEntry("watchers", { ttlMin: 120, params: { url: {} }, run: "w.sh" }).raw).toEqual({
    expires: "120m",
    params: { type: "object", properties: { url: {} } },
    run: "w.sh",
  });
  expect(normalizeEntry("cron", { ttlMin: 5, ["then"]: { uses: "script", with: { run: "x.sh", timeoutSec: 60 } } }).raw).toMatchObject({
    expires: "5m",
    ["then"]: { with: { timeout: "1m" } },
  });
});

test("rewrites legacy config sections and keys", () => {
  const out = normalizeConfig({
    integrations: { code: { a: 1 } },
    extensions: { code: { b: 2 }, gh: { enabled: false } },
    workspace: { baseBranch: "trunk" },
    limits: { maxConcurrent: 3 },
    agents: { w: { access: "read-only" } },
  });
  expect(out.raw).toEqual({
    modules: { code: { a: 1, b: 2 }, gh: { enabled: false } },
    workspace: { base: "trunk" },
    limits: { maxConcurrent: 3 },
    agents: { w: { permissions: { workspace: "read" } } },
  });
  expect(out.notes).toHaveLength(4);
  expect(normalizeConfig({ modules: { x: {} } })).toEqual({ raw: { modules: { x: {} } }, notes: [] });
});

test("rejects a bad legacy access value", () => {
  expect(() => normalizeEntry("agents", { access: "root" })).toThrow("access must be");
  expect(normalizeEntry("agents", { access: "read-only" }).raw).toMatchObject({ permissions: { workspace: "read" } });
});
