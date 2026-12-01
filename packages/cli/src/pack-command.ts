import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineCommand } from "citty";
import type { AriseApi, InspectionView, PackScopeArgs } from "./api.js";
import { packSurfaceCommands } from "./extension-command.js";
import { envVar } from "./env.js";
import { formatInspection, formatOutdated, formatPack, formatPublish, formatTest, formatValidation, formatVerify } from "./pack-format.js";
import { scaffoldPack } from "./pack-scaffold.js";
import { flagValues } from "./script-command.js";
import { parseInputObject, readInput } from "./input.js";
import { CliError, jsonMode, recordResult } from "./output.js";

export type Ask = (question: string) => boolean;

function defaultAsk(question: string): boolean {
  if (jsonMode())
    throw new CliError("CONFIRMATION_REQUIRED", "Pack installation requires trusted human confirmation", { needsConfirm: true });
  if (!process.stdin.isTTY) return false;
  const answer = prompt(`${question} [y/N]`);
  return answer !== null && /^y(es)?$/i.test(answer.trim());
}

const projectArgs = {
  project: { type: "boolean", description: "use the current git repository's .arise/ instead of ~/.arise" },
  repo: { type: "string", description: "repository path for --project (default: the current git repository)" },
} as const;

export function scopeOf(args: Record<string, unknown>): PackScopeArgs {
  const given = args["repo"];
  if (args["project"] !== true && typeof given !== "string") return {};
  const repo = typeof given === "string" && given !== "" ? resolve(given) : resolve(process.cwd());
  if (!existsSync(join(repo, ".git"))) throw new Error(`${repo} is not a git repository; pass --repo <path> for project scope`);
  return { scope: "project", repo };
}

async function confirmed(client: AriseApi, view: InspectionView, args: Record<string, unknown>, ask: Ask): Promise<boolean> {
  for (const line of formatInspection(view)) console.log(line);
  if (view.problems.length > 0) {
    await client.cancelPack(view.token);
    process.exitCode = 1;
    return false;
  }
  const ok =
    args["yes"] === true ||
    ask(`Install ${view.packs.map((pack) => `${pack.id}@${pack.version}`).join(", ")} and run its scripts with your permissions?`);
  if (!ok) {
    await client.cancelPack(view.token);
    console.log(args["yes"] === true ? "cancelled" : "not confirmed; pass --yes to confirm without a prompt");
    process.exitCode = 1;
    return false;
  }
  return true;
}

async function apply(client: AriseApi, view: InspectionView, args: Record<string, unknown>, ask: Ask): Promise<void> {
  if (!(await confirmed(client, view, args, ask))) return;
  const done = await client.installPack(view.token, view.token);
  console.log(`installed ${done.installed.join(", ")}`);
  for (const problem of done.reloadProblems) console.log(`warning: ${problem}`);
}

function dirArg(value: unknown): string {
  return resolve(typeof value === "string" && value !== "" ? value : ".");
}

function sourceArg(value: unknown): string {
  const source = text(value);
  if (/^(?:github:|git\+|https?:\/\/)/.test(source)) return source;
  if (source.startsWith("file:")) return `file:${resolve(source.slice(5))}`;
  return resolve(source);
}

const dirPositional = { dir: { type: "positional", required: false, description: "pack directory (default: .)" } } as const;
const yesArg = { yes: { type: "boolean", description: "confirm the trust prompt without asking" } } as const;

export function parseJsonObject(json: string): Record<string, unknown> {
  return parseInputObject(json);
}

type Args = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function packInit() {
  return defineCommand({
    meta: { name: "init", description: "Create a pack skeleton (works without the daemon)" },
    args: {
      dir: { type: "positional", required: true, description: "new pack directory" },
      id: { type: "string", description: "pack id owner/name" },
    },
    run({ args }) {
      const made = scaffoldPack(text(args["dir"]), typeof args["id"] === "string" ? args["id"] : undefined);
      recordResult(made);
      console.log(`created ${made.id} in ${made.dir}`);
      for (const file of made.files) console.log(`  ${file}`);
    },
  });
}

function packTools(client: AriseApi) {
  return {
    validate: defineCommand({
      meta: { name: "validate", description: "Check the manifest, every file, references and declared permissions" },
      args: dirPositional,
      async run({ args }) {
        const report = await client.validatePack(dirArg(args["dir"]));
        for (const line of formatValidation(report)) console.log(line);
        if (!report.ok) process.exitCode = 1;
      },
    }),
    test: defineCommand({
      meta: { name: "test", description: "Run the scenarios in tests/ against the pack with a fake agent runtime" },
      args: dirPositional,
      async run({ args }) {
        const report = await client.testPack(dirArg(args["dir"]));
        for (const line of formatTest(report)) console.log(line);
        if (!report.ok) process.exitCode = 1;
      },
    }),
    publish: defineCommand({
      meta: { name: "publish", description: "Validate, then create the git tag v<version> (pushing is up to you)" },
      args: {
        ...dirPositional,
        tag: { type: "string", description: "tag name (default: v<version>)" },
        "dry-run": { type: "boolean", description: "validate and report without creating the tag" },
      },
      async run({ args }) {
        const tag = args["tag"];
        const report = await client.publishPack(dirArg(args["dir"]), {
          ...(typeof tag === "string" ? { tag } : {}),
          ...(args["dry-run"] === true ? { dryRun: true } : {}),
        });
        for (const line of formatPublish(report)) console.log(line);
        if (!report.ok) process.exitCode = 1;
      },
    }),
  };
}

function packInstalls(client: AriseApi, ask: Ask) {
  return {
    add: defineCommand({
      meta: { name: "add", description: "Install a pack: github:owner/repo[/subdir]@ref, git+https://…, a local path or a tarball URL" },
      args: { source: { type: "positional", required: true, description: "pack source" }, ...projectArgs, ...yesArg },
      async run({ args }) {
        await apply(client, await client.inspectPack(sourceArg(args["source"]), scopeOf(args)), args, ask);
      },
    }),
    restore: defineCommand({
      meta: { name: "restore", description: "Install the packs recorded in packs.lock exactly as locked" },
      args: { ...projectArgs, ...yesArg },
      async run({ args }) {
        const view = await client.inspectPackRestore(scopeOf(args));
        if ("upToDate" in view) console.log("everything in packs.lock is already installed");
        else await apply(client, view, args, ask);
      },
    }),
    update: defineCommand({
      meta: { name: "update", description: "Show what changed in a pack (manifest and scripts) and update it after you confirm" },
      args: { id: { type: "positional", required: true, description: "pack id owner/name" }, ...projectArgs, ...yesArg },
      async run({ args }) {
        await apply(client, await client.inspectPackUpdate(text(args["id"]), scopeOf(args)), args, ask);
      },
    }),
    remove: defineCommand({
      meta: { name: "remove", description: "Uninstall a pack (and dependencies nothing else needs)" },
      args: {
        id: { type: "positional", required: true, description: "pack id owner/name" },
        force: { type: "boolean", description: "remove even if another pack requires it" },
        ...projectArgs,
      },
      async run({ args }) {
        const done = await client.removePack(text(args["id"]), scopeOf(args), args["force"] === true);
        console.log(`removed ${done.removed.join(", ")}`);
      },
    }),
  };
}

function packViews(client: AriseApi) {
  return {
    outdated: defineCommand({
      meta: { name: "outdated", description: "Show packs with a newer release or commit upstream" },
      args: projectArgs,
      async run({ args }) {
        for (const line of formatOutdated(await client.outdatedPacks(scopeOf(args)))) console.log(line);
      },
    }),
    verify: defineCommand({
      meta: { name: "verify", description: "Compare installed packs with the hashes in packs.lock" },
      args: projectArgs,
      async run({ args }) {
        const report = await client.verifyPacks(scopeOf(args));
        for (const line of formatVerify(report)) console.log(line);
        if (report.results.some((r) => !r.ok)) process.exitCode = 1;
      },
    }),
    list: defineCommand({
      meta: { name: "list", description: "List installed and builtin packs" },
      args: projectArgs,
      async run({ args }) {
        const view = await client.packs(scopeOf(args).repo);
        if (view.packs.length === 0) console.log("no packs");
        for (const pack of view.packs) console.log(formatPack(pack));
        for (const problem of view.problems) console.log(`warning: ${problem}`);
      },
    }),
  };
}

async function settingsBody(args: Args): Promise<{ enabled?: boolean; config?: Record<string, unknown> }> {
  if (args["enable"] === true && args["disable"] === true) throw new Error("choose --enable or --disable");
  const json = args["config-json"] ?? args["json"];
  const file = args["config-file"];
  if (json !== undefined && file !== undefined) throw new Error("choose --config-json or --config-file");
  const config = typeof file === "string" ? await readInput(file) : undefined;
  return {
    ...(args["enable"] === true ? { enabled: true } : {}),
    ...(args["disable"] === true ? { enabled: false } : {}),
    ...(typeof json === "string" ? { config: parseJsonObject(json) } : {}),
    ...(config === undefined ? {} : { config }),
  };
}

function packConfig(client: AriseApi) {
  return defineCommand({
    meta: { name: "config", description: "Enable, disable or configure a pack (written to config.yaml under packs:)" },
    args: {
      id: { type: "positional", required: true, description: "pack id owner/name" },
      enable: { type: "boolean", description: "enable the pack" },
      disable: { type: "boolean", description: "disable the pack" },
      json: { type: "string", description: "config as a JSON object, validated by the pack's schema" },
      "config-json": { type: "string", description: "Config as a JSON object" },
      "config-file": { type: "string", description: "Config JSON file or - for stdin" },
      ...projectArgs,
    },
    async run({ args }) {
      const done = await client.packSettings(text(args["id"]), await settingsBody(args), scopeOf(args));
      console.log(`saved ${done.path}`);
      for (const problem of done.reloadProblems) console.log(`warning: ${problem}`);
    },
  });
}

function packSearch(client: AriseApi) {
  return defineCommand({
    meta: { name: "search", description: "Find packs: GitHub topic arise-pack plus JSON indexes (--index, $ARISE_PACK_INDEXES)" },
    args: {
      query: { type: "positional", required: false, description: "text to look for" },
      index: { type: "string", description: "index URL or file; repeatable" },
      github: { type: "boolean", description: "query the GitHub topic arise-pack (use --no-github to skip)", default: true },
    },
    async run({ args }) {
      const fromEnv = (envVar("ARISE_PACK_INDEXES") ?? "").split(",").filter((entry) => entry !== "");
      const found = await client.searchPacks(text(args["query"]), [...fromEnv, ...flagValues(args["index"])], args["github"] !== false);
      for (const item of found.results) console.log(`${item.id}  ${item.source}  ${item.description}`);
      for (const problem of found.problems) console.log(`warning: ${problem}`);
      if (found.results.length === 0) console.log("no packs found");
    },
  });
}

export function packCommand(client: AriseApi, ask: Ask = defaultAsk) {
  return defineCommand({
    meta: { name: "pack", description: "Build, share and install packs (agents, pipelines, actions, watchers, … from git)" },
    subCommands: {
      init: packInit(),
      ...packTools(client),
      ...packInstalls(client, ask),
      ...packViews(client),
      ...packSurfaceCommands(client),
      config: packConfig(client),
      search: packSearch(client),
    },
  });
}
