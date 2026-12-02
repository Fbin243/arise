import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeProcess, type ProcessIdentity } from "@arise/sdk/process";
import { openProcessLedger } from "@arise/sdk/process-ledger";
import { createClaudeLogin } from "./claude-login.js";

async function until(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await Bun.sleep(25);
  }
  throw new Error("Claude lifecycle condition was not reached");
}

function identity(pid: number): ProcessIdentity {
  const current = probeProcess(pid);
  if (current.status !== "alive") throw new Error("Claude fixture identity unavailable");
  return current.identity;
}

function dead(pid: number): boolean {
  return probeProcess(pid).status === "dead";
}

function cleanup(identities: ProcessIdentity[]): void {
  for (const recorded of identities) {
    const current = probeProcess(recorded.pid);
    if (current.status === "alive" && current.identity.startId === recorded.startId) process.kill(recorded.pid, "SIGKILL");
  }
}

function executable(root: string): void {
  const path = join(root, "claude");
  writeFileSync(
    path,
    `#!/bin/sh
if [ "$2" = "$HANG_AT" ]; then
  trap '' TERM
  sh -c 'trap "" TERM; echo $$ > "$MARKER"; exec sleep 60' &
  wait
  exit 1
fi
if [ "$2" = status ]; then
  printf '{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}'
else
  printf 'Visit https://claude.ai/oauth/authorize?state=fixture\\n'
fi
`,
  );
  chmodSync(path, 0o700);
}

for (const phase of ["login", "status"]) {
  for (const ending of ["SIGKILL", "close"]) {
    test(`Claude ${phase} ${ending} releases the supervised command and TERM-resistant descendants`, async () => {
      const root = mkdtempSync(join(tmpdir(), "arise-claude-owned-"));
      const marker = join(root, "descendant");
      const control = join(root, "close");
      executable(root);
      const source = `
import { createClaudeLogin } from ${JSON.stringify(join(import.meta.dir, "claude-login.ts"))};
const native = createClaudeLogin({ ...Bun.env, PATH: ${JSON.stringify(`${root}:/usr/bin:/bin`)}, ARISE_HOME: ${JSON.stringify(root)}, MARKER: ${JSON.stringify(marker)}, HANG_AT: ${JSON.stringify(phase)} }, ${JSON.stringify(join(root, "accounts"))});
native.start();
while (!(await Bun.file(${JSON.stringify(control)}).exists())) await Bun.sleep(25);
await native.close();
`;
      const owner = Bun.spawn([process.execPath, "-e", source], { stdout: "ignore", stderr: "pipe" });
      const identities = [identity(owner.pid)];
      const errors = new Response(owner.stderr).text();
      try {
        await until(() => existsSync(marker));
        const descendant = identity(Number(readFileSync(marker, "utf8")));
        identities.push(descendant);
        const entry = openProcessLedger(join(root, "state", "ownership"))
          .read()
          .find((item) => item.process.groupId === descendant.groupId);
        if (entry === undefined) throw new Error("Claude ownership record missing");
        identities.push(entry.process);
        expect(entry.owner.pid).toBe(owner.pid);
        expect(descendant.groupId).toBe(entry.process.pid);
        if (ending === "SIGKILL") owner.kill("SIGKILL");
        else writeFileSync(control, "close");
        await owner.exited;
        await until(() => dead(descendant.pid) && dead(entry.process.pid));
        expect(dead(descendant.pid)).toBe(true);
        expect(await errors).toBe("");
      } finally {
        cleanup(identities);
        await owner.exited;
        await errors;
        rmSync(root, { recursive: true, force: true });
      }
    }, 15000);
  }
}

test("managed Claude login verifies the same isolated account without retaining credentials in the ledger", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-claude-complete-"));
  executable(root);
  const native = createClaudeLogin(
    { ...process.env, PATH: `${root}:/usr/bin:/bin`, ARISE_HOME: root, ANTHROPIC_API_KEY: "private-fixture-credential" },
    join(root, "accounts"),
  );
  try {
    const attempt = native.start();
    expect(native.status(attempt.attemptId).status).toBe("pending");
    await until(() => native.status(attempt.attemptId).status !== "pending");
    expect(native.status(attempt.attemptId)).toEqual({ status: "complete" });
    expect(native.directory(attempt.attemptId)).toStartWith(join(root, "accounts"));
    expect(JSON.stringify(openProcessLedger(join(root, "state", "ownership")).read())).not.toContain("private-fixture-credential");
  } finally {
    await native.close();
    rmSync(root, { recursive: true, force: true });
  }
});
