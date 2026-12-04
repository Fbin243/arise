import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startupClockNs } from "./startup-clock.js";
import { startupProfiler } from "./startup-profile.js";

test("records one monotonic, CPU-stamped entry per phase until the first health response", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-phase-"));
  try {
    const path = join(dir, "phases.jsonl");
    const mark = startupProfiler(path);
    const before = startupClockNs();
    mark("compiled-entry");
    mark("compiled-entry");
    const local = process.hrtime.bigint();
    performance.mark("arise-daemon-import", { detail: `{"ns":"${local}","cpuUs":{"user":42,"system":9}}` });
    mark("daemon-import-start");
    mark("health-response");
    mark("listeners-end");
    const lines = readFileSync(path, "utf8").trim().split("\n");
    const records = lines.map((line) => JSON.parse(line) as { phase: string; ns: string; cpuUs: NodeJS.CpuUsage });
    expect(records.map(({ phase }) => phase)).toEqual(["compiled-entry", "daemon-import-start", "health-response"]);
    expect(BigInt(records[0]?.ns ?? 0)).toBeGreaterThanOrEqual(before);
    expect(records[1]?.cpuUs).toEqual({ user: 42, system: 9 });
    expect(BigInt(records[1]?.ns ?? 0)).toBeGreaterThanOrEqual(BigInt(records[0]?.ns ?? 0));
    expect(BigInt(records[2]?.ns ?? 0)).toBeGreaterThanOrEqual(BigInt(records[1]?.ns ?? 0));
    expect(records[2]?.cpuUs.user).toBeGreaterThanOrEqual(records[0]?.cpuUs.user ?? 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("opt-in profiling never needs a writable stderr pipe", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-profile-pipe-"));
  try {
    const module = join(import.meta.dir, "startup-profile.ts");
    const args = [
      process.execPath,
      "-e",
      `import { startupProfiler } from ${JSON.stringify(module)};
      startupProfiler(${JSON.stringify(dir)})("compiled-entry");
      startupProfiler(${JSON.stringify(join(dir, "trace"))})("compiled-entry");
      await Bun.sleep(20);`,
    ];
    const child = Bun.spawn(args, { stderr: "pipe", stdout: "ignore" });
    await child.stderr.cancel();
    expect(await child.exited).toBe(0);
    expect(readFileSync(join(dir, "trace"), "utf8")).toContain("compiled-entry");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("does not fabricate an import start when launched without the CLI timing mark", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-import-phase-"));
  try {
    const path = join(dir, "trace");
    const mark = startupProfiler(path);
    performance.mark("arise-daemon-import", { detail: "not a clock reading" });
    mark("daemon-import-start");
    mark("daemon-import-end");
    expect(readFileSync(path, "utf8")).not.toContain("daemon-import-start");
    expect(performance.getEntriesByName("arise-daemon-import")).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed profile write does not retry on subsequent startup phases", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-disabled-profile-"));
  const path = join(dir, "missing", "trace");
  try {
    const mark = startupProfiler(path);
    mark("compiled-entry");
    mkdirSync(join(dir, "missing"));
    startupProfiler(undefined)("compiled-entry");
    mark("health-response");
    expect(existsSync(path)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
