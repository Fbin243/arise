import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeProcess } from "@arise/sdk/process";
import { openProcessLedger } from "@arise/sdk/process-ledger";
import { OPENCODE_VERSION } from "./policy.js";

async function until(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await Bun.sleep(25);
  }
  throw new Error("OpenCode lifecycle condition was not reached");
}

function alive(pid: number): boolean {
  return pid > 1 && probeProcess(pid).status !== "dead";
}

test("owner SIGKILL terminates the owned OpenCode server and TERM-resistant descendants", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-opencode-owned-"));
  const binary = join(root, "opencode");
  const marker = join(root, "descendant");
  const info = join(root, "identity");
  writeFileSync(
    binary,
    `#!${process.execPath}
if (process.argv.includes("--version")) {
  process.stdout.write(${JSON.stringify(OPENCODE_VERSION)});
  process.exit(0);
}
process.on("SIGTERM", () => process.stdout.write(""));
Bun.spawn(["sh", "-c", 'trap "" TERM; echo $$ > "$MARKER"; exec sleep 60'], { env: Bun.env, stdout: "ignore", stderr: "ignore" });
await Bun.write(${JSON.stringify(info)}, JSON.stringify({ pid: process.pid, parent: process.ppid, binding: Bun.env.ARISE_PARENT_PID, startId: Bun.env.ARISE_PARENT_START_ID }));
Bun.serve({ hostname: "127.0.0.1", port: Number(process.argv.at(-1)), fetch: () => Response.json({ version: ${JSON.stringify(OPENCODE_VERSION)} }) });
`,
  );
  chmodSync(binary, 0o700);
  const source = `
import { startOwnedServer } from ${JSON.stringify(join(import.meta.dir, "server.ts"))};
await startOwnedServer({ root: ${JSON.stringify(join(root, "runtime"))}, binary: ${JSON.stringify(binary)}, env: { ...Bun.env, ARISE_HOME: ${JSON.stringify(root)}, MARKER: ${JSON.stringify(marker)}, ARISE_PARENT_PID: "2", ARISE_PARENT_START_ID: "stale" }, warn: (message) => process.stderr.write(message) });
`;
  const owner = Bun.spawn([process.execPath, "-e", source], { stdout: "ignore", stderr: "pipe" });
  let descendant = 0;
  let server = 0;
  let guardian = 0;
  try {
    await until(() => existsSync(marker) && existsSync(info));
    descendant = Number(readFileSync(marker, "utf8"));
    const identity: unknown = JSON.parse(readFileSync(info, "utf8"));
    if (typeof identity !== "object" || identity === null || !("pid" in identity) || typeof identity.pid !== "number") {
      throw new Error("invalid OpenCode fixture identity");
    }
    server = identity.pid;
    const entry = openProcessLedger(join(root, "state", "ownership")).read()[0];
    guardian = entry?.process.pid ?? 0;
    expect(entry?.owner.pid).toBe(owner.pid);
    expect<unknown>(identity).toEqual({ pid: server, parent: guardian, binding: String(guardian), startId: entry?.process.startId });
    expect(alive(descendant)).toBe(true);
    owner.kill("SIGKILL");
    await owner.exited;
    await until(() => !alive(server) && !alive(descendant) && !alive(guardian));
    expect(alive(server)).toBe(false);
    expect(alive(descendant)).toBe(false);
  } finally {
    for (const pid of [owner.pid, guardian, server, descendant]) {
      if (alive(pid)) process.kill(pid, "SIGKILL");
    }
    await owner.exited;
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);
