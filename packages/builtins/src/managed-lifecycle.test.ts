import { expect, test } from "bun:test";
import { probeProcess, type ProcessIdentity } from "@arise/sdk/process";
import { openProcessLedger } from "@arise/sdk/process-ledger";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 7500;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("built-in process did not settle");
    await Bun.sleep(20);
  }
}

function identify(pid: number): ProcessIdentity {
  const observed = probeProcess(pid);
  if (observed.status !== "alive") throw new Error("fixture identity unavailable");
  return observed.identity;
}

function cleanup(identities: ProcessIdentity[]): void {
  for (const identity of identities) {
    const current = probeProcess(identity.pid);
    if (current.status === "alive" && current.identity.startId === identity.startId) process.kill(identity.pid, "SIGKILL");
  }
}

const operations = [
  {
    name: "repository execution",
    module: "git/exec.ts",
    invoke: 'await entry.git(root, ["hang"])',
    hangAt: "hang",
  },
  {
    name: "worktree removal",
    module: "git/worktree.ts",
    invoke: "await entry.removeWorktree(root)",
    hangAt: "worktree remove",
  },
  {
    name: "remote discovery",
    module: "github/client.ts",
    invoke: 'await entry.createOctokitClient("fixture").slugOf(root)',
    hangAt: "remote",
  },
  {
    name: "credential lookup",
    module: "github/token.ts",
    invoke: "await entry.resolveGithubToken()",
    hangAt: "auth",
  },
  ...["fetch", "worktree add", "-c", "push", "worktree remove"].map((hangAt) => ({
    name: `revert command ${hangAt}`,
    module: "github/client.ts",
    invoke: 'await entry.pushRevert(root, { base: "main", branch: "fixture", sha: "fixture" })',
    hangAt,
  })),
];

for (const operation of operations) {
  test(`${operation.name} registers before execution and reaps descendants after owner SIGKILL`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-builtin-owned-")));
    const marker = join(root, "descendant");
    const script = `#!/bin/sh
if [ "$1" = status ]; then exit 0; fi
if [ "$1" = rev-parse ]; then printf '.git'; exit 0; fi
if [ "$1" != "$HANG_AT" ] && [ "$1 $2" != "$HANG_AT" ]; then exit 0; fi
trap '' TERM
/bin/sh -c 'trap "" TERM; echo $$ > "$MARKER"; exec sleep 60' &
wait
`;
    writeFileSync(join(root, "git"), script, { mode: 0o700 });
    writeFileSync(join(root, "gh"), script, { mode: 0o700 });
    const source = `
import * as entry from ${JSON.stringify(join(import.meta.dir, operation.module))};
const root = ${JSON.stringify(root)};
${operation.invoke};
`;
    const owner = Bun.spawn([process.execPath, "-e", source], {
      env: { ...process.env, ARISE_HOME: root, PATH: `${root}:/usr/bin:/bin`, TMPDIR: root, MARKER: marker, HANG_AT: operation.hangAt },
      stdout: "ignore",
      stderr: "pipe",
    });
    const identities: ProcessIdentity[] = [];
    try {
      identities.push(identify(owner.pid));
      await until(() => existsSync(marker));
      const descendant = Number(readFileSync(marker, "utf8").trim());
      const descendantIdentity = identify(descendant);
      const entry = openProcessLedger(join(root, "state", "ownership"))
        .read()
        .find((item) => item.process.groupId === descendantIdentity.groupId);
      if (entry === undefined) throw new Error("command ran without a durable registration");
      identities.push(entry.process, descendantIdentity);
      expect(entry.owner.pid).toBe(owner.pid);
      expect(descendantIdentity.groupId).toBe(entry.process.groupId);
      process.kill(owner.pid, "SIGKILL");
      await owner.exited;
      await until(() => probeProcess(entry.process.pid).status === "dead" && probeProcess(descendant).status === "dead");
      expect(probeProcess(descendant).status).toBe("dead");
      expect(await new Response(owner.stderr).text()).toBe("");
    } finally {
      cleanup(identities);
      await owner.exited;
      rmSync(root, { recursive: true, force: true });
    }
  }, 15000);
}
