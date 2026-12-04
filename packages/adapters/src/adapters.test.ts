import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createShellRunner } from "./shell-runner.js";
import { formatMessage } from "@arise/sdk/plugin";
import { createLogChannel } from "./log-channel.js";
import { createScratchDirs } from "./scratch-dirs.js";

describe("shell runner", () => {
  it("stops at the first failure and summarizes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-v-"));
    const v = createShellRunner({ summarize: async (t) => `S:${t.includes("boom")}` });
    const r = await v.run(dir, [
      { name: "ok", run: "echo fine", serial: false },
      { name: "bad", run: "echo boom; exit 3", serial: true },
      { name: "never", run: "echo never", serial: false },
    ]);
    expect(r.ok).toBe(false);
    expect(r.results.map((x) => x.name)).toEqual(["ok", "bad"]);
    expect(r.summary).toBe("S:true");
  });

  it("passes when everything passes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-v-"));
    const r = await createShellRunner().run(dir, [{ name: "a", run: "true", serial: false }]);
    expect(r).toMatchObject({ ok: true });
  });

  it("keeps a bounded output tail and duration for every command", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-v-"));
    const r = await createShellRunner().run(dir, [
      { name: "long", run: "for i in $(seq 1 100); do echo line$i; done", serial: false },
      { name: "short", run: "echo done", serial: false },
    ]);
    const [long, short] = r.results;
    expect(long?.output?.split("\n")).toHaveLength(40);
    expect(long?.output?.startsWith("line61")).toBe(true);
    expect(long?.output?.endsWith("line100")).toBe(true);
    expect(short?.output).toBe("done");
    expect(typeof short?.durationMs).toBe("number");
  });

  it("caps a command tail by characters", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-v-"));
    const r = await createShellRunner().run(dir, [{ name: "wide", run: "printf 'x%.0s' $(seq 1 9000)", serial: false }]);
    expect(r.results[0]?.output).toHaveLength(4000);
  });
});

describe("misc", () => {
  it("localizes messages and logs them through the log channel", async () => {
    const seen: string[] = [];
    const channel = createLogChannel((line) => void seen.push(line), "vi");
    await channel.send({ questId: "12345678abcd", kind: "quest.completed", text: "t" });
    expect(channel.id).toBe("log");
    expect(seen[0]).toContain("[12345678]");
    expect(formatMessage({ questId: "12345678abcd", kind: "needs_human", text: "t" }, "vi")).toContain("Cần bạn");
    expect(formatMessage({ questId: "12345678abcd", kind: "needs_human", text: "t" }, "en")).toContain("Needs you");
  });

  it("creates and removes scratch directories", async () => {
    const dirs = createScratchDirs();
    const dir = join(mkdtempSync(join(tmpdir(), "arise-scratch-")), "a", "b");
    await dirs.ensure(dir);
    expect(existsSync(dir)).toBe(true);
    await dirs.remove(dir);
    expect(existsSync(dir)).toBe(false);
  });
});
