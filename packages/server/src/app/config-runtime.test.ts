import { expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "./automation-support.js";
import { setup as setupService } from "./test-support.js";

const FOO = "schema:\n  type: object\n  required: [id]\n  additionalProperties: false\n  properties:\n    id: { type: string }\n";

it("approval policy reads user config freshly so grants and revocations do not depend on reload", () => {
  const { engine, home } = setup({ "config.yaml": "approval: { allow: [request_submit] }\n" });
  try {
    expect(engine.config.approvalPolicy()).toEqual({ allow: ["request_submit"] });
    writeFileSync(join(home, "config.yaml"), "approval: { allow: [] }\n");
    expect(engine.config.approvalPolicy()).toEqual({ allow: [] });
    writeFileSync(join(home, "config.yaml"), "approval: { allow: [key_set] }\n");
    expect(() => engine.config.approvalPolicy()).toThrow();
  } finally {
    engine.close();
  }
});

it("validates additive route references and permits routing events only from ingress", () => {
  const { engine } = setup({
    "config.yaml": "routes:\n  - pipeline: missing\n",
    "channels/c.yaml": "send: c.py\npipeline: missing\n",
  });
  try {
    expect(engine.config.baseProblems.join()).toContain('unknown or disabled pipeline "missing"');
    expect(engine.bus.emit("request.received", { source: "http", text: "hello" }, { source: "ingress:http" })?.name).toBe(
      "request.received",
    );
    expect(
      engine.bus.emit("request.rejected", { request: "e", error: "no route", suggestions: [] }, { source: "ingress:http" })?.name,
    ).toBe("request.rejected");
    expect(() => engine.bus.emit("request.received", { source: "http", text: "hello" }, { source: "script" })).toThrow("reserved");
    expect(() => engine.bus.emit("quest.routed", {}, { source: "script" })).toThrow("reserved");
  } finally {
    engine.close();
  }
});

it("resolves agent models from config overrides, files and the global default", () => {
  const { engine } = setup({
    "config.yaml": "model: test/default\nagents:\n  worker: { model: test/override }\n",
    "agents/worker.yaml": "model: test/file\n",
    "agents/file.yaml": "model: test/file\n",
    "agents/inherited.yaml": "{}\n",
  });
  try {
    expect(engine.config.baseProblems).toEqual([]);
    const agents = engine.config.baseRegistries.agents;
    expect(agents.get("worker")?.value.model).toBe("test/override");
    expect(agents.get("file")?.value.model).toBe("test/file");
    expect(agents.get("inherited")?.value.model).toBe("test/default");
  } finally {
    engine.close();
  }
});

it("applies events/<name>.yaml schemas from the user layer and every project", () => {
  const { engine, dir } = setup({
    "config.yaml": "configVersion: 1\n",
    "agents/worker.yaml": "model: test/default\n",
    "events/foo.bar.yaml": FOO,
    "events/custom.typed.yaml": FOO,
    "pipelines/p.yaml":
      "steps:\n  - id: emit\n    uses: event.emit\n    with: { event: foo.bar, payload: { id: x } }\n  - id: hold\n    uses: wait\n    needs: [emit]\n    with:\n      triggers: [{ when: foo.bar, then: { uses: wait.resolve, with: { outcome: success } } }]\n",
  });
  try {
    expect(engine.config.baseProblems).toEqual([]);
    expect(engine.bus.emit("foo.bar", { id: "a" }, { key: "ok" })?.name).toBe("foo.bar");
    expect(() => engine.bus.emit("foo.bar", { id: 1 })).toThrow("event foo.bar: id:");
    expect(() => engine.bus.emit("foo.bar", {})).toThrow("event foo.bar:");
    expect(() => engine.bus.emit("custom.typed", { id: 1 })).toThrow("event custom.typed: id:");
    expect(engine.bus.emit("custom.free", { anything: 1 })?.name).toBe("custom.free");
    expect(() => engine.bus.emit("foo.baz", { id: "a" })).toThrow("undeclared event");
    expect(() => engine.bus.emit("proj.only", { n: 1 })).toThrow("undeclared event");

    const project = join(dir, "proj", ".arise", "events");
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, "proj.only.yaml"), "schema:\n  type: object\n  required: [n]\n  properties:\n    n: { type: number }\n");
    expect(engine.config.reloadAll()).toEqual([]);
    expect(engine.bus.emit("proj.only", { n: 1 })?.name).toBe("proj.only");
    expect(() => engine.bus.emit("proj.only", { n: "x" })).toThrow("event proj.only: n:");
    expect(() => engine.bus.emit("foo.bar", { id: 1 })).toThrow("event foo.bar: id:");
  } finally {
    engine.close();
  }
});

const schema = (field: string, type: string) =>
  `schema:\n  type: object\n  required: [${field}]\n  additionalProperties: false\n  properties:\n    ${field}: { type: ${type} }\n`;

const emitting = (event: string, payload: string) =>
  `steps:\n  - { id: e, uses: event.emit, with: { event: ${event}, payload: ${payload} } }\n`;

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
}

it("validates an emit against the producing project's layers, never another project's", async () => {
  const { engine, dir } = setup({
    "config.yaml": "configVersion: 1\n",
    "agents/worker.yaml": "model: test/default\n",
    "events/foo.bar.yaml": schema("id", "string"),
  });
  try {
    const a = join(dir, "proj", ".arise");
    writeTree(a, {
      "events/foo.bar.yaml": schema("n", "number"),
      "events/dup.x.yaml": schema("a", "string"),
      "events/only.a.yaml": schema("n", "number"),
      "pipelines/ok-foo.yaml": emitting("foo.bar", "{ n: 1 }"),
      "pipelines/bad-foo.yaml": emitting("foo.bar", "{ id: u }"),
      "pipelines/ok-dup.yaml": emitting("dup.x", "{ a: x }"),
      "pipelines/bad-dup.yaml": emitting("dup.x", "{ b: y }"),
    });
    const other = join(dir, "second");
    writeTree(join(other, ".arise"), {
      "events/dup.x.yaml": schema("b", "string"),
      "pipelines/ok-foo.yaml": emitting("foo.bar", "{ id: u }"),
      "pipelines/bad-foo.yaml": emitting("foo.bar", "{ n: 1 }"),
      "pipelines/ok-dup.yaml": emitting("dup.x", "{ b: y }"),
      "pipelines/bad-dup.yaml": emitting("dup.x", "{ a: x }"),
    });
    const second = engine.config.registerRepo(other);
    const first = engine.config.repoByPath(join(dir, "proj"));
    if (first === undefined) throw new Error("first project");
    expect(engine.config.reloadAll()).toEqual([]);

    const run = async (project: string, pipeline: string) => {
      const id = await engine.commands.start(project, pipeline, { pipeline });
      await engine.config.runtimeOf(id).dispatcher.idle();
      return engine.store.stepState.state(id, "e");
    };
    expect(await run(first.name, "ok-foo")).toBe("succeeded");
    expect(await run(first.name, "bad-foo")).not.toBe("succeeded");
    expect(await run(first.name, "ok-dup")).toBe("succeeded");
    expect(await run(first.name, "bad-dup")).not.toBe("succeeded");
    expect(await run(second.name, "ok-foo")).toBe("succeeded");
    expect(await run(second.name, "bad-foo")).not.toBe("succeeded");
    expect(await run(second.name, "ok-dup")).toBe("succeeded");
    expect(await run(second.name, "bad-dup")).not.toBe("succeeded");
    const emitted = engine.store.events.bus(["foo.bar", "dup.x"], 0).map((event) => event.payload);
    expect(emitted).toEqual([{ n: 1 }, { a: "x" }, { id: "u" }, { b: "y" }]);

    expect(engine.bus.emit("foo.bar", { id: "global" })?.name).toBe("foo.bar");
    expect(() => engine.bus.emit("foo.bar", { n: 1 })).toThrow("event foo.bar: id:");
    expect(engine.bus.emit("foo.bar", { n: 2 }, { repoId: first.id })?.name).toBe("foo.bar");
    expect(() => engine.bus.emit("foo.bar", { id: "u" }, { repoId: first.id })).toThrow("event foo.bar: n:");
    expect(engine.bus.emit("foo.bar", { id: "u" }, { repoId: second.id })?.name).toBe("foo.bar");
    expect(engine.bus.emit("only.a", { n: 1 })?.name).toBe("only.a");
    expect(() => engine.bus.emit("only.a", { n: 1 }, { repoId: second.id })).toThrow("undeclared event");
    expect(() => engine.bus.emit("dup.x", { a: "x" })).toThrow(`declared differently by projects ${first.name}, ${second.name}`);
    expect(() => engine.bus.emit("dup.x", { a: "x" }, { repoId: second.id })).toThrow("event dup.x: b:");
  } finally {
    engine.close();
  }
});

it("publishes every registry when repositories are registered and configuration reloads", () => {
  const published: string[][] = [];
  const { engine, dir } = setupService(
    {},
    undefined,
    {},
    {
      onRegistriesReload: (registries) => {
        published.push(registries.map((registry) => [...registry.agents.keys()].sort().join(",")));
      },
    },
  );
  try {
    const before = published.length;
    expect(before).toBeGreaterThan(0);
    const other = join(dir, "second");
    mkdirSync(join(other, ".arise", "agents"), { recursive: true });
    writeFileSync(join(other, ".arise", "agents", "extra.yaml"), "model: test/work\n");
    engine.config.registerRepo(other);
    expect(published.length).toBeGreaterThan(before);
    const last = published[published.length - 1] ?? [];
    expect(last.some((agents) => agents.includes("extra"))).toBe(true);
    expect(last.some((agents) => agents.includes("worker"))).toBe(true);
    const count = published.length;
    expect(engine.config.reloadAll()).toEqual([]);
    expect(published.length).toBeGreaterThan(count);
  } finally {
    engine.close();
  }
});
