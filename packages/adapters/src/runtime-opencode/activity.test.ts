import { describe, expect, it } from "bun:test";
import { createActivityState, shorten, toActivity, toAgentEvent, type ActivityEvent } from "./activity.js";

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
      { type: "session.reasoning.ended", created, data: { sessionID, text: `think\n${"y".repeat(400)} ` } },
      { type: "session.text.ended", created, data: { sessionID, text: "done" } },
      { type: "session.step.failed", created, data: { sessionID, assistantMessageID: "m1", error: { message: "boom" } } },
      { type: "session.execution.failed", created, data: { sessionID, error: { message: "fatal" } } },
    ];
    const out = events.map((e) => toActivity(e, state));
    expect(out[0]?.kind).toBe("reasoning");
    expect(out[0]?.text).toBe(`think\n${"y".repeat(400)}`);
    expect(out[1]).toMatchObject({ kind: "text", text: "done" });
    expect(out[2]).toMatchObject({ kind: "error", text: "boom" });
    expect(out[3]).toMatchObject({ kind: "error", text: "fatal" });
  });

  it("schedules retries in seconds", () => {
    const state = createActivityState();
    const r = toActivity(
      {
        type: "session.retry.scheduled",
        created,
        data: { sessionID, assistantMessageID: "m1", at: created + 4400, error: { message: "rate limited" } },
      },
      state,
    );
    expect(r).toMatchObject({ kind: "error", text: "retry in 4s: rate limited" });
  });

  it("maps openCode events onto AgentEvent", () => {
    const state = createActivityState();
    toAgentEvent({ type: "session.tool.input.started", created, data: { id: "t1", name: "bash" } }, state);
    expect(toAgentEvent({ type: "session.tool.called", created, data: { sessionID, id: "t1", input: { command: "ls" } } }, state)).toEqual({
      type: "tool_call",
      id: "t1",
      name: "bash",
      input: { command: "ls" },
    });
    expect(
      toAgentEvent(
        { type: "session.tool.success", created, data: { sessionID, id: "t1", content: [{ type: "text", text: "ok" }] } },
        state,
      ),
    ).toEqual({ type: "tool_result", id: "t1", name: "bash", output: "ok", ok: true });
    expect(toAgentEvent({ type: "session.text.ended", created, data: { sessionID, text: "hi" } }, state)).toEqual({
      type: "text",
      text: "hi",
    });
    expect(toAgentEvent({ type: "session.execution.failed", created, data: { sessionID, error: { message: "nope" } } }, state)).toEqual({
      type: "error",
      message: "nope",
    });
    expect(toAgentEvent({ type: "session.reasoning.ended", created, data: { sessionID, text: "think" } }, state)).toBeNull();
    expect(
      toAgentEvent(
        {
          type: "session.retry.scheduled",
          created,
          data: { sessionID, assistantMessageID: "m1", at: created + 1000, error: { message: "x" } },
        },
        state,
      ),
    ).toBeNull();
    toAgentEvent({ type: "session.tool.input.started", created, data: { id: "t2", name: "edit" } }, state);
    expect(
      toAgentEvent({ type: "session.tool.failed", created, data: { sessionID, id: "t2", error: { message: "nope" } } }, state),
    ).toEqual({ type: "tool_result", id: "t2", name: "edit", output: "nope", ok: false });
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
