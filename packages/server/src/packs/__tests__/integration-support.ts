import { cpSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import type { QuestService } from "../../app/quest-service.js";
import { readProcessEnv } from "../../boot/env.js";
import { type Commit, type Fixture, fixture, install, runGit, tempDir } from "../test-support.js";

export const E2E_TIMEOUT_MS = 40_000;

function repositorySnapshot(dir: string, commits: readonly Commit[]): void {
  mkdirSync(dir, { recursive: true });
  runGit(dir, "init", "-q", "-b", "main");
  const data = (value: string) => `data ${String(Buffer.byteLength(value))}\n${value}\n`;
  const stream = commits
    .map((commit, index) => {
      const identity = "t <t@example.com> 1700000000 +0000";
      const parent = index === 0 ? "" : `from :${String(index)}\n`;
      const files = Object.entries(commit.files)
        .map(
          ([path, text]) =>
            `M ${commit.executable?.includes(path) === true ? "100755" : "100644"} inline ${JSON.stringify(path)}\n${data(text)}`,
        )
        .join("");
      const tag = commit.tag === undefined ? "" : `reset refs/tags/${commit.tag}\nfrom :${String(index + 1)}\n\n`;
      return `commit refs/heads/main\nmark :${String(index + 1)}\nauthor ${identity}\ncommitter ${identity}\n${data(commit.message ?? "fixture")}${parent}${files}\n${tag}`;
    })
    .join("");
  const imported = Bun.spawnSync(["git", "fast-import", "--quiet"], {
    cwd: dir,
    stdin: Buffer.from(`${stream}done\n`),
    env: { ...readProcessEnv(), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
  });
  if (imported.exitCode !== 0) throw new Error(`fixture import failed: ${imported.stderr.toString()}`);
  runGit(dir, "reset", "--hard", "-q", "HEAD");
}

export class RepositoryFixtures {
  private readonly root = tempDir("arise-pack-repositories-");
  private readonly snapshots = new Map<string, string>();
  private readonly roots: string[] = [];
  private readonly seeds = new Map<string, string>();

  base(name: string): string {
    return join(this.root, "scenarios", name);
  }

  define(name: string, repositories: Record<string, readonly Commit[]>): void {
    for (const [id, commits] of Object.entries(repositories)) {
      const key = JSON.stringify(commits);
      let repository = this.snapshots.get(key);
      if (repository === undefined) {
        repository = join(this.root, "objects", String(this.snapshots.size));
        repositorySnapshot(repository, commits);
        this.snapshots.set(key, repository);
      }
      const link = join(this.base(name), `${id}.git`);
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(repository, link, "dir");
    }
  }

  fixture(name: string): Fixture {
    const isolated = fixture(this.base(name));
    this.roots.push(isolated.root);
    const seed = this.seeds.get(name);
    if (seed !== undefined) cpSync(seed, isolated.home, { recursive: true });
    return isolated;
  }

  async seed(name: string, sources: readonly string[]): Promise<void> {
    const template = this.fixture(name);
    for (const source of sources) await install(template, source);
    this.seeds.set(name, template.home);
  }

  close(): void {
    for (const root of this.roots) rmSync(root, { recursive: true, force: true });
    rmSync(this.root, { recursive: true, force: true });
  }
}

export class IntegrationTasks {
  private readonly pending = new Set<Promise<unknown>>();

  run<T>(work: () => Promise<T>): Promise<T> {
    const pending = work().finally(() => this.pending.delete(pending));
    this.pending.add(pending);
    return pending;
  }

  async idle(): Promise<void> {
    const results = await Promise.allSettled([...this.pending]);
    const failures = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
    if (failures.length > 0) throw new AggregateError(failures, "integration work failed during teardown");
  }
}

export async function stopAndDrain(engine: QuestService): Promise<void> {
  engine.automation.close();
  for (const quest of engine.store.quests.all()) {
    if (quest.completed === 0 && quest.terminated === 0) await engine.commands.stop(quest.id, "test teardown");
  }
  await engine.worker.idle();
  await Promise.all(engine.config.runtimes().map((runtime) => runtime.dispatcher.idle()));
  await Promise.all([engine.automation.cron.idle(), engine.automation.watches.idle(), engine.automation.hooks.idle()]);
}

export async function closeIntegrationTests(engines: QuestService[], tasks: IntegrationTasks): Promise<void> {
  const stopped = await Promise.allSettled(engines.map(stopAndDrain));
  const finished = await Promise.allSettled([tasks.idle()]);
  const closed = await Promise.allSettled(
    engines.splice(0).map(async (engine) => {
      await stopAndDrain(engine);
      engine.close();
    }),
  );
  const failures: unknown[] = [...stopped, ...finished, ...closed].flatMap((result) =>
    result.status === "rejected" ? [result.reason] : [],
  );
  if (failures.length > 0) throw new AggregateError(failures, "integration cleanup failed");
}
