import { expect, test } from "bun:test";
import { ActionRegistry, ChannelRegistry } from "@arise/core";
import { caps, defineAction, outcome, z } from "@arise/sdk/plugin";
import type { NotifyEvent } from "@arise/sdk/ports";
import { actionsOf, runThen } from "./then-run.js";
import type { ThenRun } from "./then-caps.js";
import type { Engine } from "./engine.js";

function engineOf(channels = new ChannelRegistry(), extra: Record<string, unknown> = {}): Engine {
  return {
    channels,
    env: () => undefined,
    home: "/tmp",
    store: { events: { bus: () => [] }, quests: { get: () => undefined } },
    bus: { emit: () => ({}) },
    ports: { shell: { run: async () => ({ ok: true, summary: "", results: [] }) } },
    ...extra,
  } as unknown as Engine;
}

function runOf(actions: ActionRegistry, uses: string, engine: Engine, extra: Partial<ThenRun> = {}): ThenRun {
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
    baseActions: base,
    repos: new Map([["r1", { pipeline: { engineDeps: { actions: repo } } }]]),
  } as unknown as Engine;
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

test("then rebaseAndPush fails unavailable before any workspace call", async () => {
  const calls: string[] = [];
  const actions = new ActionRegistry();
  actions.register(
    defineAction({
      id: "demo.push",
      options: z.object({}),
      requires: [caps.repo],
      run: async (ctx) => {
        await ctx.use(caps.repo).rebaseAndPush();
        return outcome("success");
      },
    }),
  );
  const engine = engineOf(new ChannelRegistry(), {
    ports: {
      workspace: {
        rebase: async () => {
          calls.push("rebase");
          return { ok: true, conflict: false };
        },
        push: async () => {
          calls.push("push");
        },
      },
    },
  });
  const repo = {
    path: "/repo",
    pipeline: { engineDeps: { config: { workspace: { baseBranch: "main" } }, store: { quests: { get: () => undefined } } } },
  };
  await expect(runThen(runOf(actions, "demo.push", engine, { repo: repo as unknown as ThenRun["repo"] }))).rejects.toThrow(
    "repo.rebaseAndPush is unavailable from then",
  );
  expect(calls).toEqual([]);
});
