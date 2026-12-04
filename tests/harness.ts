import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtinModules } from "@arise/builtins";
import { type FakeOptions, makeFakePorts } from "@arise/core";
import { QuestService, ModuleHost, createEnv } from "@arise/server";
import type { ChangedFile, GithubClient, PrSnapshot } from "../packages/builtins/src/github/types.js";

export interface FakeGithub {
  pr: PrSnapshot;
  calls: string[];
  bodies: string[];
  client: GithubClient;
}

export function createFakeGithub(files?: ChangedFile[]): FakeGithub {
  const pr: PrSnapshot = {
    number: 1,
    url: "https://example.test/pr/1",
    draft: false,
    ciState: "pending",
    checks: [],
    changesRequested: false,
    conflict: false,
    approved: true,
    reviewPending: false,
    headSha: "sha1",
    merged: false,
    files: files ?? [{ path: "src/a.js", additions: 5, deletions: 1 }],
  };
  const calls: string[] = [];
  const bodies: string[] = [];
  const client: GithubClient = {
    slugOf: async () => ({ owner: "o", repo: "proj" }),
    openPr: async (a) => {
      calls.push("openPr");
      bodies.push(a.body);
      return { number: pr.number, url: pr.url };
    },
    getPr: async () => ({ ...pr }),
    merge: async () => {
      calls.push("merge");
      pr.merged = true;
    },
    setCheck: async () => {
      calls.push("check");
    },
    openRevertPr: async () => {
      calls.push("revert");
      return { number: 2, url: "https://example.test/pr/2" };
    },
    ensureWebhook: async () => {
      calls.push("hook");
    },
    uploadEvidence: async (_repoPath, prefix, images) => {
      calls.push("evidence");
      return images.map((i) => `https://example.test/${prefix}/${i.name}`);
    },
  };
  return { pr, calls, bodies, client };
}

export interface HarnessOptions extends FakeOptions {
  config?: string;
  prFiles?: ChangedFile[];
  stop?: boolean;
  persistent?: boolean;
  evidence?: string;
}

export const APPROVED = JSON.stringify({ approved: true, feedback: "looks good" });
export const CHANGES = JSON.stringify({ approved: false, feedback: "rename the helper" });

export const DIRECT = "modules:\n  code:\n    plan:\n      mode: direct\n";

export async function makeHarness(opts: HarnessOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "arise-e2e-"));
  const home = join(dir, "home");
  const repo = join(dir, "proj");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(repo, ".arise", "config.yaml"), `model: test/default\n${opts.config ?? DIRECT}`);
  const worktreeDir = join(dir, "worktree");
  mkdirSync(join(worktreeDir, ".arise-evidence"), { recursive: true });
  const notes = opts.evidence ?? "ran the unit tests: 3 passed";
  if (notes !== "") writeFileSync(join(worktreeDir, ".arise-evidence", "evidence.md"), notes);
  const gh = createFakeGithub(opts.prFiles);
  const fake = makeFakePorts({ fallback: { reviewer: APPROVED, planner: "PLAN: planner done" }, worktreeDir, ...opts });
  const stopFile = join(dir, "STOP");
  if (opts.stop === true) writeFileSync(stopFile, "1");
  const start = () => {
    const integrations = new ModuleHost({
      builtins: builtinModules(() => gh.client).filter((b) => b.def.id !== "telegram"),
      env: (n) => (n === "GITHUB_TOKEN" ? "test" : undefined),
    });
    const engine = new QuestService({
      dbPath: opts.persistent ? join(dir, "db.sqlite") : ":memory:",
      ports: fake.ports,
      channels: [fake.channel],
      stopFile,
      home,
      modules: integrations,
      env: createEnv(process.env),
      runtimes: () => fake.runtimeRegistry,
    });
    return { engine, integrations, rt: engine.addRepo(repo) };
  };
  let { engine, integrations, rt } = start();
  let clock = Date.now();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const settle = async () => {
    engine.outbox.drain();
    await engine.worker.tick();
    await rt.dispatcher.idle();
    await engine.automation.cron.idle();
    await engine.automation.watches.idle();
    await engine.worker.idle();
    engine.outbox.drain();
    await engine.worker.idle();
    await rt.dispatcher.idle();
  };
  const pollNow = async () => {
    clock += 61_000;
    engine.automation.watches.tick(clock);
    await engine.automation.watches.idle();
    engine.outbox.drain();
    await engine.worker.tick(clock);
    await engine.recovery.advanceWaiting();
    await settle();
    engine.outbox.drain();
    await engine.worker.tick(clock);
    await settle();
  };
  const questId = async (prompt = "add a feature", facts?: Record<string, unknown>) => {
    const id = await engine.commands.start(rt.name, prompt, { pipeline: "code-quest", ...(facts === undefined ? {} : { facts }) });
    await settle();
    return id;
  };
  const status = (id: string) => Object.fromEntries(engine.store.steps.list(id).map((s) => [s.step_id, s.status]));
  const restart = () => {
    if (!opts.persistent) throw new Error("restart requires a persistent harness");
    engine.close();
    ({ engine, integrations, rt } = start());
  };
  return {
    dir,
    home,
    repo,
    get engine() {
      return engine;
    },
    get rt() {
      return rt;
    },
    get integrations() {
      return integrations;
    },
    fake,
    gh,
    settle,
    pollNow,
    questId,
    status,
    sleep,
    restart,
  };
}
