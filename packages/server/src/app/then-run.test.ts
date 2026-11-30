import { expect, test } from "bun:test";
import { ActionRegistry, ChannelRegistry, eventContext, renderString } from "@arise/core";
import { caps, defineAction, outcome, z } from "@arise/sdk/plugin";
import type { NotifyEvent } from "@arise/sdk/ports";
import { actionsOf, runThen } from "./then-run.js";
import type { ThenRun } from "./then-caps.js";
import type { QuestService } from "./quest-service.js";

function engineOf(channels = new ChannelRegistry(), extra: Record<string, unknown> = {}): QuestService {
  const { quest, cron, ...rest } = extra;
  return {
    channels,
    env: () => undefined,
    home: "/tmp",
    requests: { start: quest },
    automation: { cron },
    store: { events: { bus: () => [] }, quests: { get: () => undefined } },
    bus: { emit: () => ({}) },
    ports: { shell: { run: async () => ({ ok: true, summary: "", results: [] }) } },
    ...rest,
  } as unknown as QuestService;
}

function runOf(actions: ActionRegistry, uses: string, engine: QuestService, extra: Partial<ThenRun> = {}): ThenRun {
  return {
    engine,
    actions,
    uses,
    options: {},
    source: "cron:job",
    repo: undefined,
    vars: {},
    deliver: ["local"],
    area: "cron",
    title: "job",
    ...extra,
  };
}

test("actionsOf uses the repo registry when present and otherwise the base registry", () => {
  const base = new ActionRegistry();
  const repo = new ActionRegistry();
  const engine = {
    config: {
      baseActions: base,
      repos: new Map([["r1", { pipeline: { engineDeps: { actions: repo } } }]]),
    },
  } as unknown as QuestService;
  expect(actionsOf(engine, undefined)).toBe(base);
  expect(actionsOf(engine, "r1")).toBe(repo);
  expect(actionsOf(engine, "missing")).toBe(base);
});

test("then refuses undeclared capabilities", async () => {
  const actions = new ActionRegistry();
  actions.register(
    defineAction({
      id: "demo.peek",
      options: z.object({}),
      run: async (ctx) => {
        ctx.use(caps.env);
        return outcome("success");
      },
    }),
  );
  await expect(runThen(runOf(actions, "demo.peek", engineOf()))).rejects.toThrow("without listing it in requires");
});

test("then refuses wait and approval", async () => {
  const actions = new ActionRegistry();
  await expect(runThen(runOf(actions, "wait", engineOf()))).rejects.toThrow("unavailable from then");
  await expect(runThen(runOf(actions, "approval", engineOf()))).rejects.toThrow("unavailable from then");
});

test("custom then options preserve native exact lookups, nested values and literal template text in one pass", async () => {
  const seen: Record<string, unknown>[] = [];
  const actions = new ActionRegistry();
  actions.register(
    defineAction({
      id: "demo.typed",
      options: z
        .object({
          n: z.number(),
          enabled: z.boolean(),
          meta: z.object({ literal: z.string() }),
          items: z.array(z.number()),
          nested: z.object({ n: z.number() }),
          text: z.string(),
          mixed: z.string(),
          legacy: z.string(),
          bare: z.string(),
          oldHeader: z.string(),
          header: z.string(),
          repo: z.string(),
        })
        .strict(),
      run: (ctx) => {
        seen.push(ctx.with);
        return Promise.resolve(outcome("success"));
      },
    }),
  );
  const view = eventContext({
    payload: {
      body: { n: 3, enabled: false, meta: { literal: "{{ event.n }}" }, items: [1, 2], text: "{{ event.n }}" },
      headers: { "x-id": "7" },
      repo: "project",
    },
    name: "hook.demo.ready",
    source: "hook:demo",
    key: "k",
  });
  const options = {
    n: "{{ event.body.n }}",
    enabled: "{{ event.body.enabled }}",
    meta: "{{ event.body.meta }}",
    items: "{{ event.body.items }}",
    nested: { n: "{{ event.body.n }}" },
    text: "{{ event.body.text }}",
    mixed: "count={{ event.body.n }}",
    legacy: "{{ payload.n }}",
    bare: "{{ n }}",
    oldHeader: "{{ headers.x-id }}",
    header: "{{ event.headers.x-id }}",
    repo: "{{ event.repo }}",
  };
  await runThen(runOf(actions, "demo.typed", engineOf(), { view, render: (value) => renderString(value, view), options }));
  expect(seen).toEqual([
    {
      n: 3,
      enabled: false,
      meta: { literal: "{{ event.n }}" },
      items: [1, 2],
      nested: { n: 3 },
      text: "{{ event.n }}",
      mixed: "count=3",
      legacy: "{{ payload.n }}",
      bare: "{{ n }}",
      oldHeader: "{{ headers.x-id }}",
      header: "7",
      repo: "project",
    },
  ]);
  await expect(
    runThen(runOf(actions, "demo.typed", engineOf(), { view, options: { ...options, n: "{{ event.missing }}" } })),
  ).rejects.toThrow();
  await expect(
    runThen(runOf(actions, "demo.typed", engineOf(), { view, options: { ...options, n: "count={{ event.n }}" } })),
  ).rejects.toThrow();
  expect(seen).toHaveLength(1);
});

test("pipeline.start then facts retain event types without rendering inserted text twice", async () => {
  const starts: Record<string, unknown>[] = [];
  const engine = engineOf(new ChannelRegistry(), {
    quest: (input: Record<string, unknown>) => {
      starts.push({ pipeline: input["pipeline"], facts: input["facts"] });
      return Promise.resolve("q1");
    },
  });
  const view = { event: { n: 3, enabled: false, object: { note: "{{ event.n }}" }, items: [1, 2] } };
  await runThen(
    runOf(new ActionRegistry(), "pipeline.start", engine, {
      view,
      options: {
        pipeline: "p",
        repo: "project",
        facts: { n: "{{ event.n }}", enabled: "{{ event.enabled }}", object: "{{ event.object }}", items: "{{ event.items }}" },
      },
    }),
  );
  await runThen(
    runOf(new ActionRegistry(), "pipeline.start", engine, {
      view,
      options: { pipeline: "p", repo: "project", facts: "{{ event.object }}" },
    }),
  );
  expect(starts).toEqual([
    { pipeline: "p", facts: { n: 3, enabled: false, object: { note: "{{ event.n }}" }, items: [1, 2] } },
    { pipeline: "p", facts: { note: "{{ event.n }}" } },
  ]);
});

test("cron then keeps string variables and does not re-render an inserted template", async () => {
  const seen: Record<string, unknown>[] = [];
  const actions = new ActionRegistry();
  actions.register(
    defineAction({
      id: "demo.cron",
      options: z.object({ job: z.string(), text: z.string(), mixed: z.string() }),
      run: (ctx) => {
        seen.push(ctx.with);
        return Promise.resolve(outcome("success"));
      },
    }),
  );
  await runThen(
    runOf(actions, "demo.cron", engineOf(), {
      vars: { job: "3", text: "{{ job }}" },
      options: { job: "{{ job }}", text: "{{ text }}", mixed: "job={{ job }}" },
    }),
  );
  expect(seen).toEqual([{ job: "3", text: "{{ job }}", mixed: "job=3" }]);
});

test("then refuses human.ask even when declared", async () => {
  const actions = new ActionRegistry();
  actions.register(
    defineAction({
      id: "demo.ask",
      options: z.object({}),
      requires: [caps.human],
      run: async (ctx) => {
        await ctx.use(caps.human).ask("ok?", ["yes"]);
        return outcome("success");
      },
    }),
  );
  await expect(runThen(runOf(actions, "demo.ask", engineOf()))).rejects.toThrow("human is unavailable from then");
});

test("then channels.send routes deliver and preserves kind, title and actions", async () => {
  const sent: NotifyEvent[] = [];
  const channels = new ChannelRegistry();
  channels.register({
    id: "target",
    send: async (message) => {
      sent.push(message);
    },
  });
  const actions = new ActionRegistry();
  actions.register(
    defineAction({
      id: "demo.ping",
      options: z.object({}),
      requires: [caps.channels],
      run: async (ctx) => {
        await ctx.use(caps.channels).send({ kind: "custom.x", text: "hi", deliver: ["target"], title: "T", actions: ["approve"] });
        return outcome("success");
      },
    }),
  );
  await runThen(runOf(actions, "demo.ping", engineOf(channels)));
  expect(sent).toEqual([{ questId: "cron:job", kind: "custom.x", text: "hi", deliver: ["target"], title: "T", actions: ["approve"] }]);
});

test("custom then scripts keep json with state and start and skip cron protocol", async () => {
  const states: unknown[] = [];
  const quests: string[] = [];
  const seen: { kind: string }[] = [];
  const engine = engineOf(new ChannelRegistry(), {
    cron: {
      setScriptState: (_key: string, state: unknown) => {
        states.push(state);
      },
    },
    quest: async () => {
      quests.push("started");
      return "q1";
    },
    ports: {
      script: {
        run: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({
            outcome: "success",
            state: { n: 9 },
            start: [{ prompt: "go", pipeline: "p" }],
            outputs: { ok: true },
          }),
          stderr: "",
          timedOut: false,
          truncated: false,
        }),
      },
    },
  });
  const actions = new ActionRegistry();
  actions.register(
    defineAction({
      id: "demo.score",
      options: z.object({}),
      outputs: z.object({ ok: z.boolean() }),
      requires: [caps.scripts],
      run: async (ctx) => {
        const result = await ctx.use(caps.scripts).run({
          run: "score.ts",
          args: [],
          env: {},
          timeoutSec: 30,
          cwd: "/tmp",
          input: { params: { n: 1 } },
        });
        seen.push({ kind: result.kind });
        if (result.kind !== "json") throw new Error("expected json");
        expect(result.value["state"]).toEqual({ n: 9 });
        expect(result.value["start"]).toEqual([{ prompt: "go", pipeline: "p" }]);
        return outcome("success", "ok", { ok: true });
      },
    }),
  );
  const result = await runThen(
    runOf(actions, "demo.score", engine, { scriptInput: { job: { id: "score" }, state: { n: 1 } }, deliver: ["local"] }),
  );
  expect(result).toMatchObject({ kind: "success", detail: "ok" });
  expect(seen).toEqual([{ kind: "json" }]);
  expect(states).toEqual([]);
  expect(quests).toEqual([]);
});

test("then publish fails unavailable before any repository call", async () => {
  const calls: string[] = [];
  const actions = new ActionRegistry();
  actions.register(
    defineAction({
      id: "demo.push",
      options: z.object({}),
      requires: [caps.repo],
      run: async (ctx) => {
        await ctx.use(caps.repo).publish();
        return outcome("success");
      },
    }),
  );
  const engine = engineOf(new ChannelRegistry(), {
    ports: {
      repo: {
        update: async () => {
          calls.push("rebase");
          return { ok: true };
        },
        publish: async () => {
          calls.push("push");
          return { ok: true };
        },
      },
    },
  });
  const repo = {
    path: "/repo",
    pipeline: { engineDeps: { config: { workspace: { base: "main" } }, store: { quests: { get: () => undefined } } } },
  };
  await expect(runThen(runOf(actions, "demo.push", engine, { repo: repo as unknown as ThenRun["repo"] }))).rejects.toThrow(
    "repo.publish is unavailable from then",
  );
  expect(calls).toEqual([]);
});
test("wait.resolve refuses free synthetic then contexts and arbitrary targets", async () => {
  const actions = new ActionRegistry();
  expect(actions.must("wait.resolve").def.options.safeParse({ outcome: "success", questId: "other" }).success).toBe(false);
  const action = actions.must("wait.resolve").def;
  expect(action.requires.map((cap) => cap.id)).toEqual(["kernel"]);
  await expect(runThen(runOf(actions, "wait.resolve", engineOf(), { options: { outcome: "success" } }))).rejects.toThrow("attempt-bound");
});

test("then scripts send the requested protocol and default to 1", async () => {
  const sent: Array<{ protocol: number; kind: string; env: string | undefined }> = [];
  const engine = engineOf(new ChannelRegistry(), {
    ports: {
      script: {
        run: async (call: { input: string; env: Record<string, string> }) => {
          const body = JSON.parse(call.input) as { protocol: number; kind: string };
          sent.push({ protocol: body.protocol, kind: body.kind, env: call.env["ARISE_PROTOCOL"] });
          return { exitCode: 0, stdout: "{}", stderr: "", timedOut: false, truncated: false };
        },
      },
    },
  });
  const actions = new ActionRegistry();
  const make = (id: string, protocol: 1 | 2 | undefined) =>
    defineAction({
      id,
      options: z.object({}),
      requires: [caps.scripts],
      run: async (ctx) => {
        await ctx.use(caps.scripts).run({
          run: "x.ts",
          args: [],
          env: {},
          timeoutSec: 5,
          cwd: "/tmp",
          ...(protocol === undefined ? {} : { protocol }),
          input: { params: {} },
        });
        return outcome("success");
      },
    });
  actions.register(make("demo.v2", 2));
  actions.register(make("demo.v1", undefined));
  await runThen(runOf(actions, "demo.v2", engine));
  await runThen(runOf(actions, "demo.v1", engine, { area: "hooks" }));
  expect(sent).toEqual([
    { protocol: 2, kind: "cron", env: "2" },
    { protocol: 1, kind: "webhook", env: "1" },
  ]);
});
