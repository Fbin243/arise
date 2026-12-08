import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "@arise/core";
import { processLockDeps } from "../../boot/home-lock.js";
import { Journal, journalDir } from "../journal.js";
import { type OwnedTree, createOwnedTree, removeOwnedTree } from "../safe-tree.js";
import { binaryStamp, keepOldCopy, stagingPaths } from "../swap.js";
import type { Plan } from "../worker-types.js";
import { spawnManaged } from "@arise/sdk/managed-process";
import { registerResource, releaseResource, resourceLedgerRoot } from "@arise/sdk";

export interface NativeCase {
  root: string;
  plan: Plan;
  planPath: string;
  control: string;
  journal: Journal;
  stderr: string;
}

interface Identity {
  pid: number;
  startId: string;
}

export class NativeFixtures {
  readonly parent = realpathSync(mkdtempSync(join(tmpdir(), "arise-native-fixtures-")));
  readonly parentStat = lstatSync(this.parent);
  readonly ledger = resourceLedgerRoot();
  readonly ownership = registerResource(this.ledger, this.parent, { kind: "tree", scope: "native-fixtures" });
  readonly owner: OwnedTree = createOwnedTree(this.parent, "owned", "native", "fixtures");
  readonly root = join(this.parent, "owned");
  readonly cases: NativeCase[] = [];

  async build(): Promise<void> {
    await Promise.all([
      this.compile(new URL("./daemon.ts", import.meta.url), "old", ["--define", 'NATIVE_VERSION="old"']),
      this.compile(new URL("./daemon.ts", import.meta.url), "new", ["--define", 'NATIVE_VERSION="new"']),
      this.compile(new URL("./worker.ts", import.meta.url), "worker", []),
      this.compile(new URL("./mutex.ts", import.meta.url), "mutex", []),
    ]);
  }

  private async compile(source: URL, output: string, flags: string[]): Promise<void> {
    const result = await spawnManaged(
      [process.execPath, "build", "--compile", source.pathname, "--outfile", join(this.root, output), ...flags],
      {
        env: { ...Bun.env, ARISE_HOME: join(this.root, "launcher-home") },
      },
    );
    await result.stdin.end();
    const [exit, error] = await Promise.all([
      result.exited,
      new Response(result.stderr).text(),
      result.stdout.pipeTo(new WritableStream()),
    ]);
    if (exit !== 0) throw new Error(`native fixture compile failed: ${error}`);
  }

  create(mode = "ok"): NativeCase {
    const root = join(this.root, `case-${String(this.cases.length)}`);
    const home = join(root, "home");
    const control = join(root, "control");
    mkdirSync(join(home, "state"), { recursive: true });
    mkdirSync(control);
    mkdirSync(join(root, "bin"));
    writeFileSync(join(home, "state", "data.txt"), "original");
    new Store(join(home, "arise.db")).close();
    writeFileSync(join(home, "state", "api-token"), "native-token");
    writeFileSync(join(control, "mode"), mode);
    const listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("reserved") });
    const port = listener.port;
    listener.stop(true);
    writeFileSync(join(control, "port"), String(port));
    const plan = this.plan(root, home, `http://127.0.0.1:${String(port)}`);
    const journal = new Journal(journalDir(home, plan.id), Date.now);
    for (const type of ["inspected", "staged", "draining", "drained"] as const) journal.append(type);
    const planPath = join(control, "plan.json");
    writeFileSync(planPath, JSON.stringify(plan));
    const fixture = { root, plan, control, planPath, journal, stderr: "" };
    this.cases.push(fixture);
    return fixture;
  }

  private plan(root: string, home: string, apiBase: string): Plan {
    const dest = join(root, "bin", "arise");
    copyFileSync(join(this.root, "old"), dest);
    const stage = stagingPaths(dest, "native-op");
    createOwnedTree(dirname(stage.dir), basename(stage.dir), "stage", "native-op");
    copyFileSync(join(this.root, "new"), stage.candidate);
    const oldCopy = join(home, "state", "upgrades", "native-op", "arise.old");
    keepOldCopy(dest, oldCopy);
    return {
      id: "native-op",
      home,
      dest,
      candidate: stage.candidate,
      oldCopy,
      stamp: binaryStamp(dest),
      target: { version: "1.1.0", buildId: "native-new", schemaIndex: 2 },
      current: { version: "1.0.0", buildId: "native-old", schemaIndex: 1 },
      baseline: [],
      nonce: "native-nonce",
      apiBase,
      handoffMs: 1000,
      stopWaitMs: 300,
      readinessMs: 15_000,
      windowMs: 0,
    };
  }

  async run(fixture: NativeCase, crash = ""): Promise<number> {
    const child = await spawnManaged([join(this.root, "worker"), fixture.planPath, fixture.control, crash], {
      cwd: fixture.root,
      env: {
        HOME: crash.startsWith("offline-recovery") ? fixture.root : fixture.plan.home,
        TMPDIR: fixture.root,
        ARISE_API_TOKEN: "native-token",
        ARISE_HOME: fixture.plan.home,
      },
    });
    await child.stdin.end();
    const timer = setTimeout(() => child.kill(), 25000);
    try {
      const actual = child.commandIdentity;
      if (actual === undefined) throw new Error("native worker command identity unavailable");
      const identity = { pid: actual.pid, startId: actual.startId, role: "worker" };
      appendFileSync(join(fixture.control, "processes"), `${JSON.stringify(identity)}\n`);
      const [exit, error] = await Promise.all([child.exited, new Response(child.stderr).text(), child.stdout.pipeTo(new WritableStream())]);
      fixture.stderr = error;
      if (exit !== 0 && crash === "") throw new Error(`native worker failed (${String(exit)}): ${error}`);
      return exit;
    } finally {
      clearTimeout(timer);
      if (child.exitCode === null) child.kill();
      await child.exited;
    }
  }

  async stop(): Promise<void> {
    for (const fixture of this.cases) await stopProcesses(fixture);
  }

  async cleanup(): Promise<void> {
    await this.stop();
    removeOwnedTree(this.owner);
    const current = lstatSync(this.parent);
    if (current.dev !== this.parentStat.dev || current.ino !== this.parentStat.ino || readdirSync(this.parent).length !== 0)
      throw new Error("native fixture parent changed or is not empty");
    releaseResource(this.ledger, this.ownership);
  }
}

async function stopProcesses(fixture: NativeCase): Promise<void> {
  const records = join(fixture.control, "processes");
  if (!existsSync(records)) return;
  const identities: Identity[] = readFileSync(records, "utf8")
    .trim()
    .split("\n")
    .map((line: string) => JSON.parse(line));
  for (const identity of identities) {
    stopIdentity(identity);
  }
  for (let retry = 0; retry < 100; retry++) {
    if (identities.every((identity) => processLockDeps.startId(identity.pid) !== identity.startId)) return;
    await Bun.sleep(20);
  }
  throw new Error("native fixture process did not stop");
}

function stopIdentity(identity: Identity): void {
  if (identity.pid <= 1 || identity.pid === process.pid || identity.startId === "") throw new Error("invalid native process identity");
  if (processLockDeps.startId(identity.pid) !== identity.startId) return;
  try {
    process.kill(identity.pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}
