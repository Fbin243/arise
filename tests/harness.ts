import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type ChangedFile, type FakeOptions, makeFakePorts } from "@arise/core";
import { Engine, ExtensionHost } from "@arise/server";
import { createGithubExtension } from "../extensions/github/index.js";
import type { GithubClient, PrSnapshot } from "../extensions/github/src/types.js";

const ROOT = resolve(import.meta.dir, "..");

export interface FakeGithub {
  pr: PrSnapshot;
  calls: string[];
  client: GithubClient;
}

export function createFakeGithub(files?: ChangedFile[]): FakeGithub {
  const pr: PrSnapshot = {
    number: 1,
    url: "https://example.test/pr/1",
    draft: false,
    ciState: "pending",
    changesRequested: false,
    conflict: false,
    approved: true,
    reviewPending: false,
    headSha: "sha1",
    merged: false,
    files: files ?? [{ path: "src/a.js", additions: 5, deletions: 1 }],
  };
  const calls: string[] = [];
  const client: GithubClient = {
    slugOf: async () => ({ owner: "o", repo: "proj" }),
    openPr: async () => {
      calls.push("openPr");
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
  };
  return { pr, calls, client };
}

export interface HarnessOptions extends FakeOptions {
  config?: string;
  prFiles?: ChangedFile[];
  stop?: boolean;
}

export const DIRECT = "extensions:\n  code:\n    plan:\n      mode: direct\n";

export async function makeHarness(opts: HarnessOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "arise-e2e-"));
  const home = join(dir, "home");
  const repo = join(dir, "proj");
  const bundled = join(dir, "bundled");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  mkdirSync(bundled, { recursive: true });
  mkdirSync(home, { recursive: true });
  symlinkSync(join(ROOT, "extensions", "code"), join(bundled, "code"));
  writeFileSync(join(repo, ".arise", "config.yaml"), opts.config ?? DIRECT);
  const gh = createFakeGithub(opts.prFiles);
  const extensions = new ExtensionHost({ home, bundledDir: bundled, env: (n) => (n === "GITHUB_TOKEN" ? "test" : undefined) });
  await extensions.loadBase();
  extensions.add(
    createGithubExtension(() => gh.client),
    "bundled",
    join(ROOT, "extensions", "github"),
  );
  const fake = makeFakePorts({ fallback: { reviewer: "VERDICT: APPROVE", planner: "PLAN: planner done" }, ...opts });
  const stopFile = join(dir, "STOP");
  if (opts.stop === true) writeFileSync(stopFile, "1");
  const engine = new Engine({ dbPath: ":memory:", ports: fake.ports, stopFile, home, extensions });
  const rt = await engine.addRepo(repo);
  let clock = Date.now();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const settle = async () => {
    await rt.dispatcher.idle();
    await engine.cron.idle();
    await sleep(40);
    await rt.dispatcher.idle();
  };
  const pollNow = async () => {
    clock += 61_000;
    engine.cron.tick(clock);
    await settle();
  };
  const questId = async (prompt = "add a feature", facts?: Record<string, unknown>) => {
    const id = await engine.quest(rt.name, prompt, facts === undefined ? {} : { facts });
    await settle();
    return id;
  };
  const status = (id: string) => Object.fromEntries(engine.store.steps(id).map((s) => [s.step_id, s.status]));
  return { dir, home, repo, engine, rt, fake, gh, extensions, settle, pollNow, questId, status, sleep };
}

export type Harness = Awaited<ReturnType<typeof makeHarness>>;
