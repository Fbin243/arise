#!/usr/bin/env bun
import { defineCommand, runMain } from "citty";
import { resolve } from "node:path";
import { AriseClient, formatPlugin, formatQuestLine, formatWorktree } from "./client.js";
import { loginCommand, modelCommand } from "./account-commands.js";
import { skillsCommand } from "./skills-command.js";
import { cliVersion } from "./version.js";

const client = new AriseClient();
const idArg = { id: { type: "positional", required: true, description: "quest id (full id)" } } as const;

async function resolveId(prefix: string): Promise<string> {
  const all = await client.quests();
  const hits = all.filter((q) => q.id.startsWith(prefix));
  const [hit] = hits;
  if (hits.length !== 1 || hit === undefined) throw new Error(hits.length > 0 ? `ambiguous id ${prefix}` : `no quest ${prefix}`);
  return hit.id;
}

function pickPlanMode(grill: boolean | undefined, direct: boolean | undefined): string | undefined {
  if (grill === true) return "grill";
  if (direct === true) return "direct";
  return undefined;
}

const quest = defineCommand({
  meta: { name: "quest", description: "Start a quest" },
  args: {
    prompt: { type: "positional", required: true, description: "what to build" },
    repo: { type: "string", alias: "r", description: "repo name or path (default: current directory)" },
    grill: { type: "boolean", description: "always ask planning questions first" },
    direct: { type: "boolean", description: "skip planning questions and plan approval" },
  },
  async run({ args }) {
    const repo = (args.repo as string | undefined) ?? resolve(process.cwd());
    const planMode = pickPlanMode(args.grill, args.direct);
    const { id } = await client.start(repo, args.prompt, planMode);
    console.log(`quest ${id.slice(0, 8)} accepted`);
  },
});

const status = defineCommand({
  meta: { name: "status", description: "List quests" },
  async run() {
    const list = await client.quests();
    if (!list.length) {
      console.log("no quests");
      return;
    }
    list.forEach((q) => console.log(formatQuestLine(q)));
  },
});

const show = defineCommand({
  meta: { name: "show", description: "Show a quest timeline" },
  args: idArg,
  async run({ args }) {
    const q = await client.quest(await resolveId(args.id));
    console.log(formatQuestLine(q));
    if (q.pendingQuestions !== null) console.log(`\nQuestions:\n${q.pendingQuestions}`);
    if (q.planState === "approval" && q.planText !== null) console.log(`\nPlan:\n${q.planText}`);
    q.events.forEach((e) => console.log(`${new Date(e.ts).toISOString()}  ${e.kind.padEnd(14)} ${e.detail}`));
  },
});

function action(name: string, description: string, fn: (id: string) => Promise<unknown>) {
  return defineCommand({
    meta: { name, description },
    args: idArg,
    async run({ args }) {
      await fn(await resolveId(args.id));
      console.log("ok");
    },
  });
}

const steer = defineCommand({
  meta: { name: "steer", description: "Send guidance to a quest's agent" },
  args: { ...idArg, text: { type: "positional", required: true, description: "guidance" } },
  async run({ args }) {
    await client.steer(await resolveId(args.id), args.text);
    console.log("ok");
  },
});

function textAction(name: string, description: string, fn: (id: string, text: string) => Promise<unknown>) {
  return defineCommand({
    meta: { name, description },
    args: { ...idArg, text: { type: "positional", required: true, description: "text" } },
    async run({ args }) {
      await fn(await resolveId(args.id), args.text);
      console.log("ok");
    },
  });
}

const stop = defineCommand({
  meta: { name: "stop", description: "Stop one quest, or everything with --all" },
  args: { id: { type: "positional", required: false, description: "quest id" }, all: { type: "boolean", description: "global STOP" } },
  async run({ args }) {
    const id = typeof args.id === "string" ? args.id : "";
    if (args.all || !id) await client.stopAll();
    else await client.stopQuest(await resolveId(id));
    console.log("ok");
  },
});

const repo = defineCommand({
  meta: { name: "repo", description: "Manage repositories" },
  subCommands: {
    add: defineCommand({
      meta: { name: "add", description: "Register a repository" },
      args: { path: { type: "positional", required: true, description: "path to the repository" } },
      async run({ args }) {
        const r = await client.addRepo(resolve(String(args.path)));
        console.log(`registered ${r.name}`);
      },
    }),
    list: defineCommand({
      meta: { name: "list", description: "List repositories" },
      async run() {
        (await client.repos()).forEach((r) => console.log(`${r.name}  ${r.path}`));
      },
    }),
  },
});

function pluginToggle(name: string, enabled: boolean) {
  return defineCommand({
    meta: { name, description: `${enabled ? "Attach" : "Detach"} a plugin` },
    args: { name: { type: "positional", required: true, description: "plugin name" } },
    async run({ args }) {
      console.log(formatPlugin(await client.setPlugin(args.name, enabled)));
    },
  });
}

const plugin = defineCommand({
  meta: { name: "plugin", description: "Manage plugins" },
  subCommands: {
    list: defineCommand({
      meta: { name: "list", description: "List plugins" },
      async run() {
        (await client.plugins()).forEach((p) => console.log(formatPlugin(p)));
      },
    }),
    enable: pluginToggle("enable", true),
    disable: pluginToggle("disable", false),
  },
});

const worktree = defineCommand({
  meta: { name: "worktree", description: "Inspect or switch a quest's worktree" },
  subCommands: {
    list: defineCommand({
      meta: { name: "list", description: "List worktrees available to a quest" },
      args: idArg,
      async run({ args }) {
        const list = await client.worktrees(await resolveId(args.id));
        if (!list.length) {
          console.log("no worktrees");
          return;
        }
        list.forEach((w) => console.log(formatWorktree(w)));
      },
    }),
    use: defineCommand({
      meta: { name: "use", description: "Point a quest at another existing worktree" },
      args: {
        ...idArg,
        target: { type: "positional", required: true, description: "worktree path, folder name or branch" },
        yes: { type: "boolean", description: "confirm when the quest is running or the worktree is dirty" },
      } as const,
      async run({ args }) {
        const r = await client.switchWorktree(await resolveId(args.id), args.target, args.yes);
        if (!r.needsConfirm) {
          console.log(`switched to ${r.worktree} (${r.branch})`);
          return;
        }
        r.reasons.forEach((reason) => console.log(`- ${reason}`));
        console.log("re-run with --yes to switch anyway");
        process.exitCode = 1;
      },
    }),
  },
});

const daemon = defineCommand({
  meta: { name: "daemon", description: "Run the arise daemon" },
  async run() {
    await import("@arise/server/main");
  },
});

const version = defineCommand({
  meta: { name: "version", description: "Print the arise CLI version" },
  run() {
    console.log(cliVersion());
  },
});

const main = defineCommand({
  meta: { name: "arise", version: cliVersion(), description: "Autonomous quest orchestrator" },
  subCommands: {
    daemon,
    version,
    quest,
    status,
    show,
    steer,
    answer: textAction("answer", 'Answer planning questions ("yes all" accepts every recommendation)', (id, text) =>
      client.answer(id, text),
    ),
    feedback: textAction("feedback", "Ask for changes to the proposed plan", (id, text) => client.feedback(id, text)),
    stop,
    repo,
    worktree,
    plugin,
    skills: skillsCommand,
    model: modelCommand(client),
    login: loginCommand(client),
    approve: action("approve", "Approve a plan, or a quest waiting in the penalty zone", (id) => client.approve(id)),
    reject: action("reject", "Reject a quest", (id) => client.reject(id)),
    retry: action("retry", "Re-arise a quest", (id) => client.retry(id)),
    resume: defineCommand({
      meta: { name: "resume", description: "Remove the global STOP" },
      async run() {
        await client.resume();
        console.log("ok");
      },
    }),
  },
});

void runMain(main);
