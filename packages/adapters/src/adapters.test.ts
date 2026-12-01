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
    expect(r.summary).toBe("## bad (exit 3)\nS:true");
  });

  it("passes when everything passes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-v-"));
    const r = await createShellRunner().run(dir, [{ name: "a", run: "true", serial: false }]);
    expect(r).toMatchObject({ ok: true });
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
