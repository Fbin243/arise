import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeProcess, type ProcessIdentity } from "@arise/sdk/process";
import { openProcessLedger, publishProcessRecord } from "@arise/sdk/process-ledger";
import { registerResource } from "@arise/sdk/resource-ledger";
import { ProcessJanitor } from "./process-janitor.js";

const aged = Date.now() - 120_000;

function identity(pid: number): ProcessIdentity {
  const observed = probeProcess(pid);
  if (observed.status !== "alive") throw new Error("fixture identity unavailable");
  return observed.identity;
}

async function group(): Promise<{ child: ReturnType<typeof Bun.spawn>; identity: ProcessIdentity }> {
  const child = Bun.spawn(["sleep", "60"], { detached: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  for (let attempt = 0; attempt < 100; attempt++) {
    const observed = probeProcess(child.pid);
    if (observed.status === "alive" && observed.identity.groupId === child.pid) return { child, identity: observed.identity };
    await Bun.sleep(10);
  }
  throw new Error("fixture group unavailable");
}

function tree(root: string, name: string, ledger: string, owner: ProcessIdentity): string {
  const path = join(root, name);
  mkdirSync(join(path, "owned", "case-0"), { recursive: true, mode: 0o700 });
  writeFileSync(join(path, "owned", "case-0", "data.txt"), "fixture");
  const entry = registerResource(ledger, path, { kind: "tree", owner, scope: "native-fixtures" });
  writeFileSync(join(ledger, `${entry.id}.json`), JSON.stringify({ ...entry, createdAt: aged }), { mode: 0o600 });
  return path;
}

test("a sweep releases a leaked fixture's process group and temp tree and leaves a live fixture untouched", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "janitor-fixture-")));
  const ownership = join(root, "state", "ownership");
  const resources = join(root, "state", "resources");
  const dead: ProcessIdentity = { pid: 900000, groupId: 900000, startId: "gone" };
  const live = identity(process.pid);
  const leaked = await group();
  const kept = await group();
  try {
    openProcessLedger(ownership, true);
    publishProcessRecord(ownership, { version: 1, id: randomUUID(), createdAt: aged, owner: dead, process: leaked.identity });
    publishProcessRecord(ownership, { version: 1, id: randomUUID(), createdAt: aged, owner: live, process: kept.identity });
    const leakedTree = tree(root, "arise-native-fixtures-leaked", resources, dead);
    const keptTree = tree(root, "arise-native-fixtures-live", resources, live);
    const reports: unknown[] = [];
    const janitor = new ProcessJanitor(ownership, (report) => reports.push(report));

    const preview = await janitor.run(true);
    expect(preview.counts).toEqual({ "would-stop": 1, "live-owner": 1 });
    expect(preview.resources?.counts).toEqual({ unknown: 2 });
    expect(existsSync(leakedTree)).toBe(true);
    expect(leaked.child.exitCode).toBeNull();
    expect(reports).toEqual([]);

    const applied = await janitor.run();
    expect(applied.counts).toEqual({ removed: 1, "live-owner": 1 });
    expect(applied.resources?.counts).toEqual({ removed: 1, unknown: 1 });
    await leaked.child.exited;
    expect(probeProcess(leaked.identity.pid).status).toBe("dead");
    expect(kept.child.exitCode).toBeNull();
    expect(probeProcess(kept.identity.pid).status).toBe("alive");

    const settled = await janitor.run();
    expect(settled.counts).toEqual({ "live-owner": 1 });
    expect(settled.resources?.counts).toEqual({ unknown: 1 });
    expect(existsSync(leakedTree)).toBe(false);
    expect(existsSync(keptTree)).toBe(true);
    expect(
      openProcessLedger(ownership)
        .read()
        .map((entry) => entry.process.pid),
    ).toEqual([kept.identity.pid]);
    expect(reports).toHaveLength(2);
  } finally {
    for (const { child } of [leaked, kept]) if (child.exitCode === null) child.kill("SIGKILL");
    await Promise.all([leaked.child.exited, kept.child.exited]);
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);
