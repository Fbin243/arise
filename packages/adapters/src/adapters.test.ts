import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createShellRunner } from "./shell-runner.js";
import { formatMessage } from "@arise/sdk/plugin";
import { createLogChannel } from "./log-channel.js";
import { createScratchDirs } from "./scratch-dirs.js";
import { createActivityState, shorten, toActivity, type ActivityEvent } from "./activity-map.js";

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

describe("activity mapping", () => {
  const sessionID = "ses_1";
  const created = 1000;

  it("shortens and collapses whitespace", () => {
    expect(shorten("  a \n b\t c ")).toBe("a b c");
    const long = shorten("x".repeat(500));
    expect(long).toHaveLength(160);
    expect(long.endsWith("…")).toBe(true);
    expect(shorten("abcdef", 4)).toBe("abc…");
  });

  it("labels tool results by tool name and clears the name", () => {
    const state = createActivityState();
    toActivity({ type: "session.tool.input.started", created, data: { id: "t1", name: "bash" } }, state);
    expect(state.toolNames.get("t1")).toBe("bash");
    const called = toActivity(
      { type: "session.tool.called", created, data: { sessionID, id: "t1", input: { command: "ls  -la" } } },
      state,
    );
    expect(called).toEqual({ sessionID, kind: "tool", text: "bash ls -la", ts: created });
    const ok = toActivity(
      {
        type: "session.tool.success",
        created,
        data: { sessionID, id: "t1", content: [{ type: "text", text: "line1\nline2" }, { type: "file" }] },
      },
      state,
    );
    expect(ok).toEqual({ sessionID, kind: "result", text: "bash ✓ line1 line2", ts: created });
    expect(state.toolNames.has("t1")).toBe(false);
  });

  it("maps tool success without text and unknown tools", () => {
    const state = createActivityState();
    const ok = toActivity({ type: "session.tool.success", created, data: { sessionID, id: "x", content: [{ type: "file" }] } }, state);
    expect(ok).toMatchObject({ kind: "result", text: "tool ✓" });
  });

  it("maps tool failures", () => {
    const state = createActivityState();
    toActivity({ type: "session.tool.input.started", created, data: { id: "t2", name: "edit" } }, state);
    const bad = toActivity(
      { type: "session.tool.failed", created, data: { sessionID, id: "t2", error: { message: "no such file" } } },
      state,
    );
    expect(bad).toEqual({ sessionID, kind: "error", text: "edit ✗ no such file", ts: created });
    expect(state.toolNames.has("t2")).toBe(false);
  });

  it("maps reasoning, text and failures", () => {
    const state = createActivityState();
    const events: ActivityEvent[] = [
      { type: "session.reasoning.ended", created, data: { sessionID, text: `think ${"y".repeat(400)}` } },
      { type: "session.text.ended", created, data: { sessionID, text: "done" } },
      { type: "session.step.failed", created, data: { sessionID, error: { message: "boom" } } },
      { type: "session.execution.failed", created, data: { sessionID, error: { message: "fatal" } } },
    ];
    const out = events.map((e) => toActivity(e, state));
    expect(out[0]?.kind).toBe("reasoning");
    expect(out[0]?.text).toHaveLength(160);
    expect(out[1]).toMatchObject({ kind: "text", text: "done" });
    expect(out[2]).toMatchObject({ kind: "error", text: "boom" });
    expect(out[3]).toMatchObject({ kind: "error", text: "fatal" });
  });

  it("schedules retries in seconds", () => {
    const state = createActivityState();
    const r = toActivity(
      { type: "session.retry.scheduled", created, data: { sessionID, at: created + 4400, error: { message: "rate limited" } } },
      state,
    );
    expect(r).toMatchObject({ kind: "error", text: "retry in 4s: rate limited" });
  });

  it("emits steps only after the first and resets per execution", () => {
    const state = createActivityState();
    const step = (): ReturnType<typeof toActivity> => toActivity({ type: "session.step.started", created, data: { sessionID } }, state);
    expect(step()).toBeNull();
    expect(step()).toMatchObject({ kind: "step", text: "step 2" });
    expect(step()).toMatchObject({ kind: "step", text: "step 3" });
    expect(toActivity({ type: "session.execution.started", created, data: { sessionID } }, state)).toBeNull();
    expect(step()).toBeNull();
  });
});
