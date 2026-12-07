import { describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hmacHeader } from "@arise/core";
import { insideAriseTree } from "../app/registry-store.js";
import { sourceRoot } from "../boot/assets.js";
import { setup } from "./__tests__/registry-fixture.js";

function items(data: Record<string, unknown>): { id: string; source: string; enabled: boolean }[] {
  return data["items"] as { id: string; source: string; enabled: boolean }[];
}

describe("registry api", () => {
  it("lists builtin agents and saves a user agent with a system prompt", async () => {
    const ctx = await setup();
    const list = await ctx.call("GET", "/agents");
    expect(items(list.data).map((b) => `${b.id}:${b.source}`)).toContain("planner:builtin");
    const put = await ctx.call("PUT", "/agents/helper?scope=user", {
      value: { model: "openai/gpt-x", role: "helper", system: "Be helpful.", permissions: { workspace: "read" } },
    });
    expect(put.status).toBe(200);
    expect(readFileSync(join(ctx.home, "agents", "helper.md"), "utf8")).toBe("Be helpful.\n");
    const got = await ctx.call("GET", "/agents/helper");
    expect(got.data).toMatchObject({ id: "helper", source: "user", value: { system: "Be helpful.", model: "openai/gpt-x" } });
    const test = await ctx.call("POST", "/agents/helper/test", { prompt: "hi" });
    expect(test.data).toMatchObject({ ok: true, rendered: "Be helpful.\n\nhi" });
  });

  it("accepts a cron job that delivers to a disabled channel and lists a warning", async () => {
    const ctx = await setup();
    expect((await ctx.call("PUT", "/channels/off?scope=user", { value: { send: "a.sh", enabled: false } })).status).toBe(200);
    const put = await ctx.call("PUT", "/cron/j?scope=user", {
      raw: "then: { uses: script, with: { run: a.sh } }\ndeliver: [off]\n",
    });
    expect(put.status).toBe(200);
    const list = await ctx.call("GET", "/cron");
    const warning = 'cron j: channel "off" is disabled, deliveries to it are skipped';
    expect(items(list.data).find((c) => c.id === "j")).toMatchObject({ problems: [], warnings: [warning] });
  });

  it("rejects saves that break other entries and rolls back", async () => {
    const ctx = await setup();
    const r = await ctx.call("PATCH", "/agents/reviewer?scope=user", { enabled: false });
    expect(r.status).toBe(422);
    expect(r.data["problems"]).toContain('pipeline code-quest step review: agent "reviewer" is disabled');
    expect(existsSync(join(ctx.home, "agents", "reviewer.yaml"))).toBe(false);
    const ok = await ctx.call("PATCH", "/agents/researcher?scope=user", { enabled: false });
    expect(ok.status).toBe(200);
    expect(items((await ctx.call("GET", "/agents")).data).find((b) => b.id === "researcher")?.enabled).toBe(false);
    expect((await ctx.call("DELETE", "/agents/planner?scope=user")).status).toBe(409);
    expect((await ctx.call("DELETE", "/agents/researcher?scope=user")).status).toBe(200);
    const bad = await ctx.call("PUT", "/agents/x?scope=user", { value: { permissions: { workspace: "root" } } });
    expect(bad.status).toBe(422);
  });

  it("writes project scope and refuses the arise source tree", async () => {
    const ctx = await setup();
    const raw = "steps:\n  - id: hello\n    uses: channel.send\n    with:\n      message: hi\n";
    const put = await ctx.call("PUT", `/pipelines/hello?scope=project&repo=${ctx.rt.id}`, { raw });
    expect(put.status).toBe(200);
    expect(existsSync(join(ctx.repo, ".arise", "pipelines", "hello.yaml"))).toBe(true);
    expect(ctx.rt.pipeline.registries.pipelines.has("hello")).toBe(true);
    const test = await ctx.call("POST", `/pipelines/code-quest/test?repo=${ctx.rt.id}`);
    expect(test.data).toMatchObject({ ok: true, problems: [] });
    expect((test.data["edges"] as unknown[]).length).toBeGreaterThan(5);
    const run = await ctx.call("POST", "/pipelines/hello/run", { repo: ctx.rt.id, prompt: "say hi" });
    expect(ctx.engine.store.quests.must(String(run.data["id"])).pipeline).toBe("hello");
    expect(insideAriseTree(join(sourceRoot() ?? "", "defaults", "agents", "x.yaml"))).toBe(true);
    expect(insideAriseTree(ctx.repo)).toBe(false);
    const self = ctx.engine.config.registerRepo(sourceRoot() ?? "");
    const refused = await ctx.call("PUT", `/skills/x?scope=project&repo=${self.id}`, { raw: "hello" });
    expect(refused.status).toBe(403);
  });

  it("tests tools, reads config schema and steps", async () => {
    const ctx = await setup();
    await ctx.call("PUT", "/tools/greet?scope=user", { value: { command: "echo", args: ["hi bob"] } });
    const run = await ctx.call("POST", "/tools/greet/test", { args: { name: "bob" } });
    expect(run.data).toMatchObject({ ok: true, exitCode: 0, stdout: "hi bob\n" });
    const schema = await ctx.call("GET", "/config/schema");
    expect(JSON.stringify(schema.data)).toContain("maxConcurrent");
    const put = await ctx.call("PUT", `/config?scope=project&repo=${ctx.rt.id}`, { value: { limits: { maxConcurrent: 4 } } });
    expect(put.status).toBe(200);
    expect(ctx.rt.config.limits.maxConcurrent).toBe(4);
    const bad = await ctx.call("PUT", "/config?scope=user", { value: { limits: { maxConcurrent: -1 } } });
    expect(bad.status).toBe(422);
    const q = await ctx.call("POST", "/requests", { repo: ctx.rt.id, text: "x", source: "http", pipeline: "code-quest" });
    const steps = await ctx.call("GET", `/quests/${String(q.data["id"])}/steps`);
    expect(Array.isArray(steps.data)).toBe(true);
  });

  it("manages keys without returning values", async () => {
    const ctx = await setup();
    expect((await ctx.call("PUT", "/keys/ARISE_TEST_KEY", { value: "supersecretvalue" })).status).toBe(200);
    const list = await ctx.call("GET", "/keys");
    expect(JSON.stringify(list.data)).not.toContain("supersecretvalue");
    expect(list.data).toEqual([{ name: "ARISE_TEST_KEY", redacted: "su…ue", length: 16 }] as unknown as Record<string, unknown>);
    expect(statSync(join(ctx.home, ".env")).mode & 0o777).toBe(0o600);
    expect((await ctx.call("DELETE", "/keys/ARISE_TEST_KEY")).status).toBe(200);
    expect(process.env["ARISE_TEST_KEY"]).toBeUndefined();
    expect((await ctx.call("PUT", "/keys/bad-name", { value: "x" })).status).toBe(400);
  });

  it("aggregates analytics, sessions and logs", async () => {
    const ctx = await setup();
    const id = ctx.engine.life.createQuest(ctx.rt.id, "q", "code-quest");
    ctx.engine.life.recordCost(id, { agent: "planner", usd: 0.5, tokens: 10, model: "m/a", step: "plan", sessionId: "s1" });
    ctx.engine.life.recordCost(id, { agent: "implementer", usd: 0.25, tokens: 5, model: "m/b", step: "implement", sessionId: "s2" });
    const byModel = await ctx.call("GET", "/analytics?groupBy=model");
    expect(byModel.data["rows"]).toEqual([
      { key: "m/a", usd: 0.5, tokens: 10, runs: 1 },
      { key: "m/b", usd: 0.25, tokens: 5, runs: 1 },
    ]);
    const s = await ctx.call("GET", "/sessions?q=implement");
    expect((s.data as unknown as { sessionId: string }[]).map((r) => r.sessionId)).toEqual(["s2"]);
    ctx.log.log("warn", "careful", { a: 1 });
    ctx.log.log("info", "fine");
    const logs = await ctx.call("GET", "/logs?level=warn");
    expect(logs.data["entries"]).toMatchObject([{ level: "warn", msg: "careful", fields: { a: 1 } }]);
  });
});

describe("integrations api", () => {
  it("lists bundled integrations with status, contributions and problems", async () => {
    const ctx = await setup();
    const r = await ctx.call("GET", "/integrations");
    const list = r.data["items"] as { id: string; source: string; status: string; steps: string[]; problems: string[] }[];
    const byId = Object.fromEntries(list.map((e) => [e.id, e]));
    expect(Object.keys(byId).sort()).toEqual(["code", "doctor", "github", "repo", "router", "telegram"]);
    expect(byId["doctor"]).toMatchObject({ status: "active", steps: [] });
    expect(byId["code"]).toMatchObject({ status: "active", steps: ["code.plan", "code.verify"] });
    expect(byId["github"]).toMatchObject({ status: "active", steps: ["github.open-pr", "github.merge"] });
    expect(byId["telegram"]?.status).toBe("invalid");
    expect(byId["telegram"]?.problems[0]).toContain("missing env");
  });

  it.each(["project", "user"])("rejects unknown integration PATCH in %s scope without writing config", async (scope) => {
    const ctx = await setup();
    const id = "unknown-module";
    const query = new URLSearchParams(scope === "project" ? { repo: ctx.rt.id } : {});
    const path = `/integrations/${id}`;
    const config = scope === "project" ? join(ctx.repo, ".arise", "config.yaml") : join(ctx.home, "config.yaml");
    const before = readFileSync(config);
    const expected = { status: 404, data: { error: `unknown integration ${id}` } };
    expect(await ctx.call("GET", `${path}?${query}`)).toEqual(expected);
    query.set("scope", scope);
    const patched = await ctx.call("PATCH", `${path}?${query}`, { enabled: false });
    expect({ response: patched, config: readFileSync(config) }).toEqual({ response: expected, config: before });
  });

  it("returns the reloaded integration after disabling it in project scope", async () => {
    const ctx = await setup();
    const off = await ctx.call("PATCH", `/integrations/code?scope=project&repo=${ctx.rt.id}`, { enabled: false });
    expect(off).toMatchObject({ status: 200, data: { ok: true, integration: { id: "code", enabled: false, status: "disabled" } } });
  });

  it("toggles an integration and rejects bad config", async () => {
    const ctx = await setup();
    const off = await ctx.call("PATCH", "/integrations/github?scope=user", { enabled: false });
    expect(off.status).toBe(200);
    expect(readFileSync(join(ctx.home, "config.yaml"), "utf8")).toContain("enabled: false");
    expect((await ctx.call("GET", "/integrations/github")).data).toMatchObject({ status: "disabled", enabled: false });
    expect((off.data["reloadProblems"] as string[]).join("\n")).toContain('module "github" is disabled');
    expect((await ctx.call("PUT", "/integrations/code/config?scope=user", { value: { plan: { mode: "wild" } } })).status).toBe(422);
    const ok = await ctx.call("PUT", "/integrations/code/config?scope=user", { value: { plan: { mode: "direct" } } });
    expect(ok.status).toBe(200);
    expect((await ctx.call("GET", "/integrations/code")).data).toMatchObject({ config: { plan: { mode: "direct" } } });
  });
});

describe("strict settings", () => {
  it("rejects unsupported sections and workspace keys without writing them", async () => {
    const ctx = await setup();
    const before = readFileSync(join(ctx.home, "config.yaml"), "utf8");
    for (const value of [{ extensions: {} }, { integrations: {} }, { workspace: { baseBranch: "trunk" } }]) {
      expect((await ctx.call("PUT", "/config?scope=user", { value })).status).toBe(422);
      expect(readFileSync(join(ctx.home, "config.yaml"), "utf8")).toBe(before);
    }
    writeFileSync(join(ctx.home, "config.yaml"), "extensions: {}\n");
    expect(() => ctx.engine.reloadAll()).toThrow("unsupported key, use modules");
  });
});

describe("cron api", () => {
  const JOB = "schedule: every 2h\nenabled: false\nthen:\n  uses: pipeline.start\n  with:\n    pipeline: shell-only\n    repo: proj\n";
  const PIPE = "steps:\n  - id: a\n    uses: channel.send\n    with:\n      message: hi\n";
  const dailySchedule = "daily at 09:00";
  const dailyYaml = (timezone: string) =>
    `schedule: ${dailySchedule}\ntimezone: ${timezone}\nthen: { uses: script, with: { run: a.sh } }\n`;
  const daily = Bun.YAML.parse(dailyYaml("UTC"));

  it.each([{ value: Bun.YAML.parse(dailyYaml("Invalid/Timezone")) }, { raw: dailyYaml("Europe/NotACity") }])(
    "rejects invalid cron timezone saves without changing disk or the active job (%j)",
    async (body) => {
      const ctx = await setup();
      expect((await ctx.call("PUT", "/cron/daily?scope=user", { value: daily })).status).toBe(200);
      const file = join(ctx.home, "cron", "daily.yaml");
      const before = readFileSync(file, "utf8");
      const modified = statSync(file).mtimeMs;
      for (const id of ["new-job", "daily"]) {
        const rejected = await ctx.call("PUT", `/cron/${id}?scope=user`, body);
        expect(rejected).toMatchObject({ status: 422, data: { error: "schema validation failed" } });
        expect(rejected.data["problems"]).toEqual([expect.stringContaining("timezone expected a valid timezone")]);

        const list = await ctx.call("GET", "/cron");
        expect(list).toMatchObject({
          status: 200,
          data: { items: [{ id: "daily", schedule: dailySchedule, timezone: "UTC" }] },
        });
        const [job] = list.data["items"] as { upcoming: number[] }[];
        expect(job?.upcoming.map((run) => new Date(run).toISOString().slice(11))).toEqual(Array(3).fill("09:00:00.000Z"));
      }
      expect(existsSync(join(ctx.home, "cron", "new-job.yaml"))).toBe(false);
      expect((await ctx.call("GET", "/cron/new-job")).status).toBe(404);
      expect(readFileSync(file, "utf8")).toBe(before);
      expect(statSync(file).mtimeMs).toBe(modified);
      expect(await ctx.call("GET", "/cron/daily")).toMatchObject({ status: 200, data: { value: daily } });
    },
  );

  it("skips a cron file with an invalid timezone on load and exposes its raw configuration for repair", async () => {
    const raw = dailyYaml("Europe/NotACity");
    const ctx = await setup({ daily: dailyYaml("UTC"), malformed: raw, removable: raw });
    const list = await ctx.call("GET", "/cron");
    expect(list).toMatchObject({ status: 200, data: { items: [{ id: "daily", timezone: "UTC" }] } });
    const file = join(ctx.home, "cron", "malformed.yaml");
    const detail = await ctx.call("GET", "/cron/malformed");
    expect(detail).toMatchObject({
      status: 200,
      data: {
        doc: { timezone: "Europe/NotACity" },
        files: { [file]: raw },
        problems: [expect.stringContaining("timezone expected a valid timezone")],
      },
    });
    expect((await ctx.call("PUT", "/cron/malformed?scope=user", { raw: dailyYaml("Europe/Paris") })).status).toBe(200);
    expect(
      items((await ctx.call("GET", "/cron")).data)
        .map((item) => item.id)
        .sort(),
    ).toEqual(["daily", "malformed"]);
    expect((await ctx.call("DELETE", "/cron/removable?scope=user")).status).toBe(200);
    expect(existsSync(join(ctx.home, "cron", "removable.yaml"))).toBe(false);
  });

  async function withJob() {
    const ctx = await setup();
    mkdirSync(join(ctx.home, "agents"), { recursive: true });
    await ctx.call("PUT", "/pipelines/shell-only?scope=user", { raw: PIPE });
    const put = await ctx.call("PUT", "/cron/tidy?scope=user", { raw: JOB });
    expect(put.status).toBe(200);
    return ctx;
  }

  it("lists jobs with schedule state, runs a disabled job on demand and records history", async () => {
    const ctx = await withJob();
    const list = (await ctx.call("GET", "/cron")).data["items"] as {
      key: string;
      enabled: boolean;
      schedule: string;
      nextRunAt: number | null;
      lastRun: unknown;
    }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: "tidy", enabled: false, schedule: "every 2h", nextRunAt: null, lastRun: null });
    const run = await ctx.call("POST", "/cron/tidy/run");
    expect(run.status).toBe(200);
    expect(run.data["run"]).toMatchObject({ trigger: "manual", status: "success" });
    await ctx.rt.dispatcher.idle();
    expect(ctx.engine.store.quests.all().map((q) => q.pipeline)).toEqual(["shell-only"]);
    const history = (await ctx.call("GET", "/cron/tidy/runs")).data["runs"] as { trigger: string; status: string; detail: string }[];
    expect(history).toHaveLength(1);
    expect(history[0]?.detail).toContain("started on proj");
    const enable = await ctx.call("PATCH", "/cron/tidy?scope=user", { enabled: true });
    expect(enable.status).toBe(200);
    const after = (await ctx.call("GET", "/cron")).data["items"] as { enabled: boolean; nextRunAt: number | null }[];
    expect(after[0]?.enabled).toBe(true);
    expect((await ctx.call("POST", "/cron/ghost/run")).status).toBe(404);
  });

  it("records failures and lists project jobs under their repo", async () => {
    const ctx = await setup();
    mkdirSync(join(ctx.repo, ".arise", "cron"), { recursive: true });
    writeFileSync(join(ctx.repo, ".arise", "cron", "broken.yaml"), "then:\n  uses: pipeline.start\n  with:\n    pipeline: ghost\n");
    ctx.engine.reloadAll();
    const list = (await ctx.call("GET", "/cron")).data["items"] as { key: string; repoName: string | null; problems: string[] }[];
    expect(list[0]).toMatchObject({ key: `${ctx.rt.id}:broken`, repoName: "proj" });
    expect(list[0]?.problems.join("\n")).toContain('unknown pipeline "ghost"');
    const run = await ctx.call("POST", `/cron/${encodeURIComponent(`${ctx.rt.id}:broken`)}/run`);
    expect(run.data["run"]).toMatchObject({ status: "fail" });
  });

  it("serves the generic registry list for cron and webhooks via the registry entries routes", async () => {
    const ctx = await withJob();
    for (const kind of ["cron", "webhooks"]) {
      const list = (await ctx.call("GET", `/registry/entries/${kind}`)).data as { items: object[]; problems: string[]; warnings: string[] };
      expect(Array.isArray(list.items)).toBe(true);
      expect(Array.isArray(list.problems)).toBe(true);
      expect(Array.isArray(list.warnings)).toBe(true);
      for (const entry of list.items) expect(entry).toHaveProperty("value");
    }
    const cron = (await ctx.call("GET", "/registry/entries/cron")).data["items"] as { id: string }[];
    expect(cron.some((e) => e.id === "tidy")).toBe(true);
    const rich = (await ctx.call("GET", "/cron")).data as { items: { id: string }[]; problems?: string[] };
    expect(rich.problems).toBeUndefined();
    expect(rich.items.find((j) => j.id === "tidy")).toHaveProperty("nextRunAt");
  });
});

describe("webhooks api and router", () => {
  const HOOK = [
    "verify:",
    "  hmac-sha256:",
    "    secret: ARISE_TEST_HOOK_SECRET",
    "    header: x-sig",
    "    prefix: sha256=",
    "deliveryHeader: x-id",
    "then:",
    "  - uses: event.emit",
    "    with:",
    "      event: custom.built",
    "      payload:",
    '        build: "{{ event.body.build.number }}"',
    '        branch: "{{ event.body.ref }}"',
    "      key: build-{{event.body.build.number}}",
    "  - uses: cron.run",
    "    with:",
    "      cron: tidy",
    "    match:",
    "      body.build.ok: true",
    "match:",
    "  body.kind: build",
  ].join("\n");

  async function withHook() {
    process.env["ARISE_TEST_HOOK_SECRET"] = "s3cret";
    const ctx = await setup();
    await ctx.call("PUT", "/pipelines/shell-only?scope=user", { raw: "steps:\n  - id: a\n    uses: channel.send\n    with: {}\n" });
    await ctx.call("PUT", "/cron/tidy?scope=user", {
      raw: "then:\n  uses: pipeline.start\n  with:\n    pipeline: shell-only\n    repo: proj\n",
    });
    const put = await ctx.call("PUT", "/webhooks/ci?scope=user", { raw: HOOK });
    expect(put.status).toBe(200);
    const send = async (payload: unknown, id: string, signed = true) => {
      const raw = JSON.stringify(payload);
      const headers: Record<string, string> = { "content-type": "application/json", "x-id": id };
      if (signed) headers["x-sig"] = hmacHeader("s3cret", raw, "sha256=");
      return ctx.app.request("/hooks/ci?team=support", { method: "POST", headers, body: raw });
    };
    return { ...ctx, send };
  }

  it("rejects missing or wrong signatures and unknown hooks", async () => {
    const ctx = await withHook();
    expect((await ctx.send({ kind: "build" }, "1", false)).status).toBe(401);
    const bad = await ctx.app.request("/hooks/ci", { method: "POST", headers: { "x-sig": "sha256=00", "x-id": "2" }, body: "{}" });
    expect(bad.status).toBe(401);
    expect((await ctx.app.request("/hooks/nope", { method: "POST", body: "{}" })).status).toBe(404);
    const deliveries = (await ctx.call("GET", "/webhooks/ci/deliveries")).data["deliveries"] as { status: string }[];
    expect(deliveries.map((d) => d.status)).toEqual(["rejected", "rejected"]);
  });

  it("filters, emits events, runs cron actions and dedupes deliveries", async () => {
    const ctx = await withHook();
    expect(await (await ctx.send({ kind: "other" }, "a")).text()).toBe("filtered");
    const first = await ctx.send({ kind: "build", ref: "main", build: { number: 7, ok: false } }, "b");
    expect(first.status).toBe(202);
    expect(await first.text()).toBe("accepted");
    await ctx.engine.automation.hooks.idle();
    expect(ctx.engine.store.events.bus(["hook.ci.ready"], 0)[0]?.payload).toMatchObject({
      body: { kind: "build", ref: "main", build: { number: 7, ok: false } },
      query: { team: "support" },
      repo: "",
    });
    expect(ctx.engine.store.events.bus(["custom.built"], 0).map((e) => e.payload)).toEqual([{ build: 7, branch: "main" }]);
    expect(await (await ctx.send({ kind: "build", ref: "main", build: { number: 7, ok: false } }, "b")).text()).toBe("duplicate");
    const ok = await ctx.send({ kind: "build", ref: "main", build: { number: 8, ok: true } }, "c");
    expect(ok.status).toBe(202);
    await ctx.engine.automation.hooks.idle();
    ctx.engine.outbox.drain();
    await ctx.engine.worker.tick();
    await ctx.engine.worker.idle();
    await ctx.engine.automation.cron.idle();
    expect(ctx.engine.automation.cron.runs("tidy")[0]).toMatchObject({ trigger: "webhook", status: "success" });
    const view = (await ctx.call("GET", "/webhooks")).data["items"] as {
      id: string;
      route: string;
      secretSet: boolean;
      lastDelivery: { status: string } | null;
    }[];
    expect(view.find((v) => v.id === "ci")).toMatchObject({
      id: "ci",
      route: "/hooks/ci",
      secretSet: true,
      lastDelivery: { status: "ok" },
    });
    expect(view.map((v) => v.id)).toContain("github");
  });

  it("test endpoint skips verification", async () => {
    const ctx = await withHook();
    const t = await ctx.call("POST", "/webhooks/ci/test", { payload: { kind: "build", ref: "dev", build: { number: 9, ok: false } } });
    expect(t.data).toMatchObject({ ok: true, outcome: "ok", events: 1 });
    expect((await ctx.call("POST", "/webhooks/ghost/test", { payload: {} })).status).toBe(404);
  });
});

describe("config validate, schemas and init", () => {
  it("rejects removed wait selectors and validates scoped resolution options with positions", async () => {
    const ctx = await setup();
    writeFileSync(join(ctx.home, "config.yaml"), "configVersion: 1\nmodel: test/default\n");
    mkdirSync(join(ctx.home, "pipelines"), { recursive: true });
    const file = join(ctx.home, "pipelines", "waiting.yaml");
    writeFileSync(file, "steps:\n  - { id: w, uses: wait, with: { until: { event: custom.done }, failOn: { event: custom.failed } } }\n");
    const removed = await ctx.call("POST", "/registry/validate", { path: file });
    expect(removed.status).toBe(200);
    expect(JSON.stringify(removed.data)).toContain("scoped trigger calling wait.resolve");
    writeFileSync(
      file,
      "steps:\n  - id: w\n    uses: wait\n    with:\n      triggers:\n        - when: custom.done\n          then: { uses: wait.resolve, with: { outcome: success, typo: true } }\n",
    );
    const invalid = await ctx.call("POST", "/registry/validate", { path: file });
    expect(invalid.data).toMatchObject({ ok: false, problems: [{ file, line: 7, path: "steps.w.with.triggers.0.then.with.typo" }] });
  });

  it("validates layered user and project manifests with runtime precedence and positional option errors", async () => {
    const ctx = await setup();
    const project = join(ctx.repo, ".arise");
    for (const root of [ctx.home, project]) {
      writeFileSync(join(root, "config.yaml"), "configVersion: 1\nmodel: test/default\n");
      mkdirSync(join(root, "actions"), { recursive: true });
      mkdirSync(join(root, "pipelines"), { recursive: true });
    }
    const manifest = (type: string) =>
      `run: scripts/echo.py\nwith:\n  type: object\n  additionalProperties: false\n  required: [value]\n  properties: { value: { type: ${type} } }\noutputs: { type: object }\n`;
    writeFileSync(join(ctx.home, "actions", "demo.echo.yaml"), manifest("string"));
    writeFileSync(join(project, "actions", "demo.echo.yaml"), manifest("number"));
    const userFile = join(ctx.home, "pipelines", "demo.yaml");
    const projectFile = join(project, "pipelines", "demo.yaml");
    writeFileSync(userFile, "steps:\n  - id: s\n    uses: demo.echo\n    with: { value: hello }\n");
    writeFileSync(projectFile, "steps:\n  - id: s\n    uses: demo.echo\n    with: { value: 3 }\n");
    expect((await ctx.call("POST", "/registry/validate", { path: userFile })).data["ok"]).toBe(true);
    expect((await ctx.call("POST", "/registry/validate", { path: projectFile })).data["ok"]).toBe(true);
    writeFileSync(projectFile, 'steps:\n  - id: s\n    uses: demo.echo\n    with:\n      value: "{{ input.value }}"\n      typo: true\n');
    const bad = await ctx.call("POST", "/registry/validate", { path: projectFile });
    expect(bad.status).toBe(200);
    expect(bad.data).toMatchObject({ ok: false, problems: [{ file: projectFile, line: 6, col: 7, path: "steps.s.with.typo" }] });
    writeFileSync(projectFile, "steps:\n  - id: s\n    uses: demo.echo\n    with: { value: wrong }\n");
    expect((await ctx.call("POST", "/registry/validate", { path: projectFile })).data["ok"]).toBe(false);
    writeFileSync(join(project, "actions", "demo.echo.yaml"), manifest("impossible"));
    const invalid = await ctx.call("POST", "/registry/validate", { path: project });
    expect(invalid.status).toBe(200);
    expect(invalid.data).toMatchObject({
      ok: false,
      problems: [{ file: join(project, "actions", "demo.echo.yaml"), line: 2, path: "with" }],
    });
    expect((await ctx.call("POST", "/registry/validate", { path: projectFile })).status).toBe(200);
  });

  it("validates options on every then caller even when siblings contain templates", async () => {
    const ctx = await setup();
    writeFileSync(join(ctx.home, "config.yaml"), "configVersion: 1\nmodel: test/default\n");
    const call = 'uses: event.emit, with: { event: custom.done, payload: { text: "{{ event.text }}" }, typo: true }';
    for (const [kind, raw, path] of [
      ["cron", `then: { ${call} }\n`, "then.with.typo"],
      ["webhooks", `parser: scripts/parse.py\nthen:\n  - { ${call} }\n`, "then.0.with.typo"],
      ["triggers", `when: custom.ready\nthen: { ${call} }\n`, "then.with.typo"],
      ["watchers", `run: scripts/watch.py\nthen: { ${call} }\n`, "then.with.typo"],
    ]) {
      mkdirSync(join(ctx.home, kind ?? ""), { recursive: true });
      const file = join(ctx.home, kind ?? "", "bad.yaml");
      writeFileSync(file, raw ?? "");
      const result = await ctx.call("POST", "/registry/validate", { path: file });
      expect(result.status).toBe(200);
      expect(result.data).toMatchObject({ ok: false, problems: [{ file, path }] });
      const problems = result.data["problems"] as { line: number; col: number }[];
      expect(problems[0]?.line).toBeGreaterThan(0);
      expect(problems[0]?.col).toBeGreaterThan(0);
    }
  });

  it("reports invalid manifest capabilities as diagnostics rather than HTTP 500", async () => {
    const ctx = await setup();
    writeFileSync(join(ctx.home, "config.yaml"), "configVersion: 1\nmodel: test/default\n");
    mkdirSync(join(ctx.home, "actions"), { recursive: true });
    const file = join(ctx.home, "actions", "demo.bad.yaml");
    writeFileSync(file, "run: scripts/a.py\nwith: { type: object }\noutputs: { type: object }\nrequires: [missing]\n");
    const result = await ctx.call("POST", "/registry/validate", { path: file });
    expect(result.status).toBe(200);
    expect(result.data).toMatchObject({ ok: false, problems: [{ file, line: 1, col: 1 }] });
    expect(JSON.stringify(result.data)).toContain("unknown capability");
  });

  it("validates a path with positional errors and serves concept schemas", async () => {
    const ctx = await setup();
    writeFileSync(join(ctx.home, "config.yaml"), "configVersion: 1\nmodel: test/default\n");
    mkdirSync(join(ctx.home, "pipelines"), { recursive: true });
    writeFileSync(join(ctx.home, "pipelines", "p.yaml"), "steps:\n  - { id: s, uses: script, extra: true }\n");
    const report = await ctx.call("POST", "/registry/validate", { path: join(ctx.home, "pipelines", "p.yaml") });
    expect(report.status).toBe(200);
    expect(report.data["ok"]).toBe(false);
    const problems = report.data["problems"] as { file: string; line: number; col: number; path: string; message: string }[];
    expect(problems[0]?.file).toContain("p.yaml");
    expect(problems[0]?.line).toBeGreaterThan(0);
    expect(problems[0]?.message).toContain("extra");
    const schemas = await ctx.call("GET", "/registry/schemas");
    expect(schemas.status).toBe(200);
    expect(JSON.stringify(schemas.data)).toContain("pipelines");
    const one = await ctx.call("GET", "/registry/schemas/agents");
    expect(one.status).toBe(200);
    expect(JSON.stringify(one.data)).toContain("fallbackModels");
    expect((await ctx.call("GET", "/registry/schemas/packs")).status).toBe(404);
  });

  it("initialises configVersion 1 folders, config.yaml and editor schemas", async () => {
    const ctx = await setup();
    rmSync(join(ctx.home, "config.yaml"));
    const init = await ctx.call("POST", "/registry/init", { scope: "user", model: "test/chosen" });
    expect(init.status).toBe(200);
    expect(readFileSync(join(ctx.home, "config.yaml"), "utf8")).toContain("configVersion: 1");
    expect(readFileSync(join(ctx.home, "config.yaml"), "utf8")).toContain("model: test/chosen");
    expect(readFileSync(join(ctx.home, "config.yaml"), "utf8")).toContain("yaml-language-server");
    expect(existsSync(join(ctx.home, "schemas", "pipelines.schema.json"))).toBe(true);
    expect(existsSync(join(ctx.home, "agents"))).toBe(true);
    expect(existsSync(join(ctx.home, "channels"))).toBe(true);
    expect((init.data["schemas"] as number) > 5).toBe(true);
  });
});
