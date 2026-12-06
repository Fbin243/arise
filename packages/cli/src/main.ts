#!/usr/bin/env bun
import { type SubCommandsDef, defineCommand, renderUsage, runCommand, runMain } from "citty";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { routeCommand } from "./route-command.js";
import { scriptCommand } from "./script-command.js";
import { AriseApi } from "./api.js";
import { formatCron, formatCronRun, formatDoctor, formatQuestLine, formatStep, formatWorktree } from "./format.js";
import { recoveryCommands } from "./recovery-commands.js";
import { questCommands } from "./quest-commands.js";
import { loginCommand, modelCommand } from "./account-commands.js";
import { skillsCommand } from "./skills-command.js";
import { packCommand } from "./pack-command.js";
import { watchCommand } from "./watch-command.js";
import { configCommand, initCommand } from "./config-command.js";
import { cliVersion, versionSummary } from "./version.js";
import { askCommand } from "./ask-command.js";
import { unwrap } from "@arise/client";
import { readInput } from "./input.js";
import { requestInput } from "./request-input.js";
import { normalizeArguments } from "./arguments.js";
import { CliError, jsonMode, outputClient, recordResult, runOutput } from "./output.js";
import { questDispatchCommands } from "./quest-surface-command.js";
import { operationsCommands } from "./operations-command.js";
import { registryCommand, schemaCommand } from "./registry-command.js";
import { agentCommand } from "./agent-command.js";
import { mcpCommand } from "./mcp-command.js";
import { envVar } from "./env.js";
import { definitionCommand } from "./definition-command.js";
import { accountSurfaceCommands } from "./provider-command.js";
import { integrationSurfaceCommands } from "./extension-command.js";
import { controlCommands } from "./automation-command.js";
import { daemonControlCommands, doctorExtraCommands, extrasCommands } from "./surface-extras-command.js";
import { eventCommand } from "./stream-command.js";
import { upgradeCommand } from "./upgrade-command.js";
import { dialogueCommand } from "./page-command.js";
import { validateCommandOptions } from "./option-validation.js";

function initialClient(): { client: AriseApi; error?: unknown } {
  try {
    return { client: new AriseApi() };
  } catch (error) {
    return { client: new AriseApi({ baseUrl: "http://127.0.0.1:7777" }), error };
  }
}

const startup = initialClient();
const client = outputClient(startup.client);
const namedQuestCommands = questDispatchCommands(client);
const questHelp = defineCommand({ meta: { name: "arise quest" }, subCommands: namedQuestCommands });
const configuredHome = envVar("ARISE_HOME");
const compiled = Bun.main.startsWith("/$bunfs");
const idArg = { id: { type: "positional", required: true, description: "quest id (full id)" } } as const;

async function resolveId(prefix: string): Promise<string> {
  if (jsonMode()) return prefix;
  return (await client.questIdentity(prefix)).id;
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

async function readQuestFacts(path: string | undefined, planMode: string | undefined): Promise<Record<string, unknown> | undefined> {
  const facts = path === undefined ? undefined : await readInput(path);
  return planMode === undefined ? facts : { ...facts, "plan.mode": planMode };
}

function parseLabels(text: string | undefined): Record<string, string> {
  const pairs = (text ?? "").split(",").flatMap((part) => {
    const at = part.indexOf("=");
    return at > 0 ? [[part.slice(0, at).trim(), part.slice(at + 1).trim()] as const] : [];
  });
  return Object.fromEntries(pairs);
}

function selectedQuestCommand(prompt: string | undefined, rawArgs: string[]): SubCommandsDef[string] | undefined {
  if (prompt === undefined || !Object.hasOwn(namedQuestCommands, prompt)) return;
  if (rawArgs[0] !== prompt && rawArgs.includes("--")) return;
  return namedQuestCommands[prompt];
}

const quest = defineCommand({
  meta: { name: "quest", description: "Start a quest" },
  args: {
    prompt: {
      type: "positional",
      required: true,
      description: "request text or named read; use -- before a literal subcommand-name prompt",
    },
    input: { type: "string", description: "Full request JSON file or - for stdin (quest submit)" },
    facts: { type: "string", description: "Facts JSON file or - for stdin" },
    mode: { type: "string", description: "interactive or autonomous" },
    key: { type: "string", description: "Idempotency key" },
    repo: {
      type: "string",
      alias: "r",
      description: "repo name or path (default: the current git repository, else pipeline-defined)",
    },
    pipeline: { type: "string", alias: "p", description: "run this pipeline and skip routing (default: the first matching route)" },
    grill: { type: "boolean", description: "always ask planning questions first" },
    direct: { type: "boolean", description: "skip planning questions and plan approval" },
    label: { type: "string", alias: "l", description: "labels as key=value[,key=value] for filtering and limits" },
  },
  async run({ args, rawArgs }) {
    const selected = selectedQuestCommand(args.prompt, rawArgs);
    if (selected !== undefined) {
      const command = typeof selected === "function" ? await selected() : await selected;
      await runCommand(command, { rawArgs: rawArgs.slice(1) });
      return;
    }
    const repo = (args.repo as string | undefined) ?? currentRepo();
    const facts = await readQuestFacts(args.facts, pickPlanMode(args.grill, args.direct));
    const pipeline = args.pipeline as string | undefined;
    const labels = parseLabels(args.label);
    if (args.facts !== undefined || args.mode !== undefined || args.key !== undefined) {
      const body = requestInput({
        text: args.prompt,
        source: "cli",
        repo,
        pipeline,
        labels,
        ...(facts === undefined ? {} : { facts }),
        ...(args.mode === undefined ? {} : { mode: args.mode }),
        ...(args.key === undefined ? {} : { key: args.key }),
      });
      const result = await unwrap(client.hc.api.requests.$post({ json: body }));
      recordResult(result);
      console.log(JSON.stringify(result));
      return;
    }
    const { id } = await client.start(repo, args.prompt, {
      ...(pipeline === undefined ? {} : { pipeline }),
      ...(facts === undefined ? {} : { facts }),
      ...(Object.keys(labels).length === 0 ? {} : { labels }),
    });
    console.log(`quest ${id} accepted`);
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
  args: {
    id: { type: "positional", required: false, description: "quest id" },
    all: { type: "boolean", description: "global STOP" },
    reason: { type: "string", description: "Reason for stopping one quest; not stored for global STOP" },
  },
  async run({ args }) {
    const id = typeof args.id === "string" ? args.id : "";
    if (!args.all && !id) {
      throw new CliError("INVALID_ARGUMENT", "Use arise stop <id> to stop one quest or arise stop --all to stop everything.");
    }
    if (args.all) await client.stopAll();
    else await client.stopQuest(await resolveId(id), args.reason);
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

const integration = defineCommand({
  meta: { name: "integration", description: "Manage integrations" },
  subCommands: integrationSurfaceCommands(client),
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
      args: { ...cronArg, limit: { type: "string", default: "20", description: "Maximum recent runs 1..500" } },
      async run({ args }) {
        const limit = Number(args.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 500)
          throw new CliError("INVALID_ARGUMENT", "--limit must be an integer 1..500");
        const { runs } = await client.cronRuns(args.id, limit);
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
        const r = await client.switchWorktree(await resolveId(args.id), args.target, args.yes === true);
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
  subCommands: daemonControlCommands(client),
  async run({ rawArgs }) {
    if (rawArgs[0] === "restart") return;
    if (jsonMode()) throw new CliError("UNSUPPORTED_OUTPUT", "The daemon is long-running; start it outside JSON mode");
    await import("@arise/server/main");
  },
});

const doctor = defineCommand({
  meta: { name: "doctor", description: "Check the daemon, database, agent runtime, quests and watchers" },
  subCommands: doctorExtraCommands(client),
  async run({ rawArgs }) {
    if (rawArgs[0] === "get" || rawArgs[0] === "scan") return;
    const report = await client.doctor();
    formatDoctor(report).forEach((l) => console.log(l));
    if (report.status === "fail") process.exitCode = 1;
  },
});

const version = defineCommand({
  meta: { name: "version", description: "Print the arise CLI version" },
  run() {
    recordResult({ version: cliVersion(), summary: versionSummary() });
    console.log(versionSummary());
  },
});

export const main = defineCommand({
  meta: { name: "arise", version: cliVersion(), description: "Autonomous quest runner" },
  subCommands: {
    ...operationsCommands(client),
    events: eventCommand(client),
    upgrade: upgradeCommand(client),
    dialogue: dialogueCommand(client),
    ...extrasCommands(client),
    ...controlCommands(client),
    ...accountSurfaceCommands(client),
    registry: registryCommand(client),
    schema: schemaCommand(client),
    definition: definitionCommand(client),
    agent: agentCommand({
      roots: {
        user: envVar("HOME") ?? homedir(),
        project: process.cwd(),
        source: compiled ? undefined : resolve(import.meta.dir, "../../.."),
      },
      executable: compiled ? process.execPath : resolve(import.meta.dir, "main.ts"),
      ariseHome: configuredHome ?? join(envVar("HOME") ?? homedir(), ".arise"),
      apiUrl: client.connectionOrigin,
    }),
    mcp: mcpCommand(),
    daemon,
    dashboard: defineCommand({
      meta: { name: "dashboard", description: "Print a one-time dashboard login URL (valid for two minutes)" },
      async run() {
        console.log(await client.dashboardUrl());
      },
    }),
    doctor,
    version,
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
    ask: askCommand(client),
    repo,
    worktree,
    integration,
    script: scriptCommand(client),
    route: routeCommand(client, currentRepo),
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

function hasHelpFlag(args: string[]): boolean {
  const flag = args.find((arg) => arg === "--help" || arg === "-h" || arg === "--");
  return flag === "--help" || flag === "-h";
}

function withQuestSubmitExamples(usage: string): string {
  return [
    usage,
    "EXAMPLES",
    "",
    "  These examples require a running local daemon with a route that accepts CLI requests.",
    "",
    `  printf '%s\\n' '{"text":"Verify local setup","source":"cli"}' | arise quest submit --input - --json`,
    "",
    "  Save the same JSON to request.json, then run:",
    "  arise quest submit --input request.json --json",
  ].join("\n");
}

function writeHelp(help: string, json: boolean): Promise<void> {
  return runOutput(json, () => {
    if (json) recordResult({ help });
    else console.log(help);
    return Promise.resolve();
  });
}

async function showHelp(rawArgs: string[], json: boolean): Promise<void> {
  const [group, name] = rawArgs;
  const namedQuest = group === "quest" && name !== undefined && Object.hasOwn(namedQuestCommands, name);
  await runMain(namedQuest ? questHelp : main, {
    rawArgs: namedQuest ? rawArgs.slice(1) : rawArgs,
    async showUsage(command, parent) {
      const usage = await renderUsage(command, parent);
      await writeHelp(namedQuest && name === "submit" ? withQuestSubmitExamples(usage) : `${usage}\n`, json);
    },
  });
}

export async function runCli(raw: string[] = process.argv.slice(2)): Promise<void> {
  try {
    const normalized = normalizeArguments(raw);
    if (hasHelpFlag(normalized.args)) {
      await showHelp(normalized.args, normalized.json);
      return;
    }
    await runOutput(normalized.json, async () => {
      await validateCommandOptions(main, normalized.args, { command: quest, select: selectedQuestCommand });
      if (startup.error !== undefined) throw startup.error;
      if (normalized.deprecated) console.error("pack config --json <object> is deprecated; use --config-json or --config-file");
      if (normalized.args.length === 0) await runMain(main, { rawArgs: normalized.args });
      else await runCommand(main, { rawArgs: normalized.args });
    });
  } catch (error) {
    await runOutput(raw.includes("--json"), () => Promise.reject(error));
  }
}

if (import.meta.main) await runCli();
