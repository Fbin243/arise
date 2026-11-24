#!/usr/bin/env bun
import { defineCommand, runMain } from "citty";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { scriptCommand } from "./script-command.js";
import { AriseApi } from "./api.js";
import { formatCron, formatCronRun, formatDoctor, formatIntegration, formatQuestLine, formatStep, formatWorktree } from "./format.js";
import { recoveryCommands } from "./recovery-commands.js";
import { questCommands } from "./quest-commands.js";
import { loginCommand, modelCommand } from "./account-commands.js";
import { skillsCommand } from "./skills-command.js";
import { packCommand } from "./pack-command.js";
import { watchCommand } from "./watch-command.js";
import { configCommand, initCommand } from "./config-command.js";
import { cliVersion } from "./version.js";

const client = new AriseApi();
const idArg = { id: { type: "positional", required: true, description: "quest id (full id)" } } as const;

async function resolveId(prefix: string): Promise<string> {
  const all = await client.quests();
  const hits = all.filter((q) => q.id.startsWith(prefix));
  const [hit] = hits;
  if (hits.length !== 1 || hit === undefined) throw new Error(hits.length > 0 ? `ambiguous id ${prefix}` : `no quest ${prefix}`);
  return hit.id;
}

function currentRepo(): string | undefined {
  const cwd = resolve(process.cwd());
  return existsSync(join(cwd, ".git")) ? cwd : undefined;
}

function pickPlanMode(grill: boolean | undefined, direct: boolean | undefined): string | undefined {
  if (grill === true) return "grill";
  if (direct === true) return "direct";
  return undefined;
}

function parseLabels(text: string | undefined): Record<string, string> {
  const pairs = (text ?? "").split(",").flatMap((part) => {
    const at = part.indexOf("=");
    return at > 0 ? [[part.slice(0, at).trim(), part.slice(at + 1).trim()] as const] : [];
  });
  return Object.fromEntries(pairs);
}

const quest = defineCommand({
  meta: { name: "quest", description: "Start a quest" },
  args: {
    prompt: { type: "positional", required: true, description: "what to build" },
    repo: {
      type: "string",
      alias: "r",
      description: "repo name or path (default: the current git repository, else the orchestrator decides)",
    },
    pipeline: { type: "string", alias: "p", description: "pipeline id (default: the orchestrator picks one)" },
    grill: { type: "boolean", description: "always ask planning questions first" },
    direct: { type: "boolean", description: "skip planning questions and plan approval" },
    label: { type: "string", alias: "l", description: "labels as key=value[,key=value] for filtering and limits" },
  },
  async run({ args }) {
    const repo = (args.repo as string | undefined) ?? currentRepo();
    const planMode = pickPlanMode(args.grill, args.direct);
    const pipeline = args.pipeline as string | undefined;
    const labels = parseLabels(args.label);
    const { id } = await client.start(repo, args.prompt, {
      ...(pipeline === undefined ? {} : { pipeline }),
      ...(planMode === undefined ? {} : { facts: { "plan.mode": planMode } }),
      ...(Object.keys(labels).length === 0 ? {} : { labels }),
    });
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
    const asking = q.facts["plan.state"] === "asking" ? q.facts["plan.questions"] : undefined;
    if (typeof asking === "string") console.log(`\nQuestions:\n${asking}`);
    if (q.pause) {
      const when = q.pause.until === null ? "until resumed" : `until ${new Date(q.pause.until).toISOString()}`;
      console.log(`\nPaused (${q.pause.reason}) ${when}: ${q.pause.detail}`);
    }
    console.log("\nSteps:");
    q.steps.forEach((x) => console.log(formatStep(x)));
    console.log("");
    const plan = q.facts["plan.text"];
    if (q.facts["plan.state"] === "approval" && typeof plan === "string") console.log(`\nPlan:\n${plan}`);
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
        const r = await client.addRepo(resolve(String(args["path"])));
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

function integrationToggle(name: string, enabled: boolean) {
  return defineCommand({
    meta: { name, description: `${enabled ? "Enable" : "Disable"} an integration` },
    args: { name: { type: "positional", required: true, description: "integration id" } },
    async run({ args }) {
      const r = await client.setIntegration(args.name, enabled);
      console.log(r.integration === null ? "ok" : formatIntegration(r.integration));
    },
  });
}

const integration = defineCommand({
  meta: { name: "integration", description: "Manage integrations" },
  subCommands: {
    list: defineCommand({
      meta: { name: "list", description: "List integrations" },
      async run() {
        (await client.integrations()).items.forEach((e) => console.log(formatIntegration(e)));
      },
    }),
    enable: integrationToggle("enable", true),
    disable: integrationToggle("disable", false),
  },
});

const cronArg = { id: { type: "positional", required: true, description: "cron job id" } } as const;

function cronToggle(name: string, enabled: boolean) {
  return defineCommand({
    meta: { name, description: `${enabled ? "Enable" : "Disable"} scheduled running of a cron job` },
    args: cronArg,
    async run({ args }) {
      await client.setCronEnabled(args.id, enabled);
      console.log("ok");
    },
  });
}

const cron = defineCommand({
  meta: { name: "cron", description: "Manage cron jobs" },
  subCommands: {
    list: defineCommand({
      meta: { name: "list", description: "List cron jobs" },
      async run() {
        const { items } = await client.cronJobs();
        if (!items.length) console.log("no cron jobs");
        items.forEach((j) => console.log(formatCron(j)));
      },
    }),
    run: defineCommand({
      meta: { name: "run", description: "Run a cron job now (works while disabled)" },
      args: cronArg,
      async run({ args }) {
        const r = await client.runCron(args.id);
        console.log(r.run === null ? `started ${r.runId}` : formatCronRun(r.run));
      },
    }),
    enable: cronToggle("enable", true),
    disable: cronToggle("disable", false),
    history: defineCommand({
      meta: { name: "history", description: "Show recent runs of a cron job" },
      args: cronArg,
      async run({ args }) {
        const { runs } = await client.cronRuns(args.id);
        if (!runs.length) console.log("no runs");
        runs.forEach((r) => console.log(formatCronRun(r)));
      },
    }),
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

const doctor = defineCommand({
  meta: { name: "doctor", description: "Check the daemon, database, agent runtime, quests and watchers" },
  async run() {
    const report = await client.doctor();
    formatDoctor(report).forEach((l) => console.log(l));
    if (report.status === "fail") process.exitCode = 1;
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
    doctor,
    version,
    "migrate-config": defineCommand({
      meta: { name: "migrate-config", description: "Preview or write SDK v2 configuration migration" },
      args: {
        repo: { type: "string", description: "Repository name or path for project scope" },
        scope: { type: "string", default: "user", description: "user or project" },
        write: { type: "boolean", default: false, description: "Write the migration; default previews paths" },
      },
      async run({ args }) {
        const result = await client.migrateConfig({
          scope: typeof args["scope"] === "string" ? args["scope"] : "user",
          write: args["write"] === true,
          ...(typeof args["repo"] === "string" ? { repo: args["repo"] } : {}),
        });
        console.log(
          `${result.written ? "Migrated" : "Would migrate"} ${result.paths.length} files (configVersion ${String(result.version)})`,
        );
        for (const path of result.paths) console.log(path);
        for (const line of result.unsupported) console.log(`unsupported: ${line}`);
      },
    }),
    init: initCommand(client),
    config: configCommand(client),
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
    integration,
    script: scriptCommand(client),
    cron,
    watch: watchCommand(client),
    pack: packCommand(client),
    skills: skillsCommand,
    model: modelCommand(client),
    login: loginCommand(client),
    approve: action("approve", "Approve a plan, or a quest waiting in the penalty zone", (id) => client.approve(id)),
    reject: action("reject", "Reject a quest", (id) => client.reject(id)),
    ...recoveryCommands(client, resolveId),
    ...questCommands(client, resolveId),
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
