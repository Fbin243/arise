import { describe, expect, it } from "bun:test";
import { factsPatch, parseFacts } from "./facts";
import { healthLook } from "./watch-health";

describe("facts editor", () => {
  it("accepts a JSON object and rejects everything else", () => {
    expect(parseFacts('{"a":1,"b":{"c":null}}')).toEqual({ ok: true, facts: { a: 1, b: { c: null } } });
    expect(parseFacts("[1]")).toEqual({ ok: false, error: "Facts must be a JSON object" });
    expect(parseFacts("null").ok).toBe(false);
    expect(parseFacts("{oops").ok).toBe(false);
  });

  it("sends edits to whole top-level values and uses null for deletions", () => {
    expect(factsPatch(
      { removed: true, cleared: "text", missing: null, unchanged: null, nested: { a: 1, b: [2, 3] } },
      { cleared: null, unchanged: null, nested: { a: 1, b: [3, 2] }, added: false, absent: null },
    )).toEqual({ removed: null, cleared: null, missing: null, nested: { a: 1, b: [3, 2] }, added: false, absent: null });
  });

  it("omits unchanged values even when nested object properties are reordered", () => {
    expect(factsPatch(
      { ready: true, nested: { a: 1, b: [{ x: 2, y: 3 }] } },
      { nested: { b: [{ y: 3, x: 2 }], a: 1 }, ready: true },
    )).toEqual({});
  });
});

describe("watcher health look", () => {
  const health = (state: "ok" | "idle" | "stale" | "failing" | "failed") => ({
    state,
    unhealthy: state !== "ok" && state !== "idle",
    lastOkAt: null,
    detail: "",
  });
  it("shows red for failing and failed, amber for stale or recent failures", () => {
    expect(healthLook({ health: health("failed"), failures: 5 }).dot).toBe("bg-bad");
    expect(healthLook({ health: health("failing"), failures: 5 }).dot).toBe("bg-bad");
    expect(healthLook({ health: health("stale"), failures: 0 }).dot).toBe("bg-warn");
    expect(healthLook({ health: health("ok"), failures: 2 })).toMatchObject({ dot: "bg-warn", label: "recent failures" });
    expect(healthLook({ health: health("ok"), failures: 0 }).dot).toBe("bg-ok");
  });
});
