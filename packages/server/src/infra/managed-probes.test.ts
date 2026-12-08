import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeProcess } from "@arise/sdk/process";
import { openProcessLedger } from "@arise/sdk/process-ledger";
import { createEnv } from "../app/env.js";
import { probeMcp } from "./mcp-probe.js";
import { runTool } from "./tool-run.js";

function command(source: string) {
  return { id: "probe", description: "", enabled: true, command: process.execPath, args: ["-e", source], env: {} };
}

async function until(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return;
    await Bun.sleep(25);
  }
  throw new Error("probe lifecycle condition was not reached");
}

function alive(pid: number): boolean {
  return pid > 1 && probeProcess(pid).status !== "dead";
}

const descendant = `
process.on("SIGTERM", () => process.stdout.write(""));
Bun.spawn(["sh", "-c", 'trap "" TERM; echo $$ > "$MARKER"; exec sleep 60'], { env: Bun.env, stdout: "ignore", stderr: "ignore" });
while (!(await Bun.file(Bun.env.MARKER).exists())) await Bun.sleep(5);
`;

test("tool execution preserves input templating, environment, output and failure codes", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-tool-owned-"));
  try {
    const env = createEnv({ PATH: "/usr/bin:/bin", HOME: root, ARISE_HOME: root, VALUE: "value" });
    const tool = {
      ...command('process.stdout.write(Bun.env.VALUE); process.stderr.write("failure"); process.exit(7)'),
      env: { VALUE: "$VALUE" },
    };
    const result = await runTool(tool, {}, 5000, env);
    expect({ ok: result.ok, code: result.exitCode, out: result.stdout, err: result.stderr }).toEqual({
      ok: false,
      code: 7,
      out: "value",
      err: "failure",
    });
    const echoed = await runTool({ ...command(""), command: "sh", args: ["-c", "printf '{{value}}'"] }, { value: "expanded" }, 5000, env);
    expect(echoed.stdout).toBe("expanded");
    expect(echoed.ok).toBe(true);
    expect(openProcessLedger(join(root, "state", "ownership")).read()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("tool timeout terminates TERM-resistant descendants before returning", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-tool-owned-"));
  const marker = join(root, "descendant");
  let pid = 0;
  try {
    const env = createEnv({ PATH: "/usr/bin:/bin", HOME: root, ARISE_HOME: root, MARKER: marker });
    const tool = { ...command(`${descendant}\nsetInterval(() => {}, 1000);`), env: { MARKER: "$MARKER" } };
    const result = await runTool(tool, {}, 500, env);
    pid = Number(readFileSync(marker, "utf8"));
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(alive(pid)).toBe(false);
    expect(openProcessLedger(join(root, "state", "ownership")).read()).toEqual([]);
  } finally {
    if (alive(pid)) process.kill(pid, "SIGKILL");
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test("MCP discovery drains stderr and releases the server group after tools/list", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-mcp-owned-"));
  const marker = join(root, "descendant");
  let pid = 0;
  try {
    const source = `${descendant}
process.stderr.write("x".repeat(200000));
let buffer = "";
for await (const chunk of Bun.stdin.stream()) {
  buffer += new TextDecoder().decode(chunk);
  let newline;
  while ((newline = buffer.indexOf("\\n")) >= 0) {
    const message = JSON.parse(buffer.slice(0, newline));
    buffer = buffer.slice(newline + 1);
    if (message.id === undefined) continue;
    const result = message.method === "initialize" ? {} : { tools: [{ name: "owned", description: "test" }] };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
  }
}
`;
    const result = await probeMcp(
      { ...command(source), headers: {} },
      createEnv({ PATH: "/usr/bin:/bin", HOME: root, ARISE_HOME: root, MARKER: marker }),
      5000,
    );
    pid = Number(readFileSync(marker, "utf8"));
    expect(result).toEqual([{ name: "owned", description: "test" }]);
    expect(alive(pid)).toBe(false);
    expect(openProcessLedger(join(root, "state", "ownership")).read()).toEqual([]);
  } finally {
    if (alive(pid)) process.kill(pid, "SIGKILL");
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

for (const kind of ["tool", "mcp"] as const) {
  test(`${kind} probe descendants are terminated after owner SIGKILL`, async () => {
    const root = mkdtempSync(join(tmpdir(), `arise-${kind}-owned-`));
    const marker = join(root, "descendant");
    const spec = command(`${descendant}\nsetInterval(() => {}, 1000);`);
    const invoke =
      kind === "tool"
        ? `runTool(${JSON.stringify({ ...spec, env: { MARKER: "$MARKER" } })}, {}, 60000, env)`
        : `probeMcp(${JSON.stringify({ ...spec, headers: {} })}, env, 60000)`;
    const source = `
import { createEnv } from ${JSON.stringify(join(import.meta.dir, "../app/env.ts"))};
import { runTool } from ${JSON.stringify(join(import.meta.dir, "tool-run.ts"))};
import { probeMcp } from ${JSON.stringify(join(import.meta.dir, "mcp-probe.ts"))};
const env = createEnv({ PATH: "/usr/bin:/bin", HOME: ${JSON.stringify(root)}, ARISE_HOME: ${JSON.stringify(root)}, MARKER: ${JSON.stringify(marker)} });
await ${invoke};
`;
    const owner = Bun.spawn([process.execPath, "-e", source], { stdout: "ignore", stderr: "pipe" });
    let pid = 0;
    let guardian = 0;
    try {
      await until(() => existsSync(marker));
      pid = Number(readFileSync(marker, "utf8"));
      const record = openProcessLedger(join(root, "state", "ownership")).read()[0];
      guardian = record?.process.pid ?? 0;
      expect(record?.owner.pid).toBe(owner.pid);
      expect(alive(pid)).toBe(true);
      owner.kill("SIGKILL");
      await owner.exited;
      await until(() => !alive(pid) && !alive(guardian));
      expect(alive(pid)).toBe(false);
    } finally {
      for (const target of [owner.pid, guardian, pid]) {
        if (alive(target)) process.kill(target, "SIGKILL");
      }
      await owner.exited;
      rmSync(root, { recursive: true, force: true });
    }
  }, 15000);
}
