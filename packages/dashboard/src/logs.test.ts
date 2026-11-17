import { describe, expect, it } from "bun:test";
import { parseLogEvent } from "./pages/LogsPage";
import { validKeyName } from "./pages/KeysPage";

describe("log events", () => {
  it("parses valid entries", () => {
    const entry = parseLogEvent(JSON.stringify({ ts: 1, level: "warn", msg: "hi", fields: { a: 1 } }));
    expect(entry).toEqual({ ts: 1, level: "warn", msg: "hi", fields: { a: 1 } });
  });

  it("rejects malformed entries", () => {
    expect(parseLogEvent("not json")).toBeNull();
    expect(parseLogEvent(JSON.stringify({ ts: 1, level: "loud", msg: "x" }))).toBeNull();
    expect(parseLogEvent(JSON.stringify([]))).toBeNull();
  });
});

describe("key names", () => {
  it("validates env style names", () => {
    expect(validKeyName("GITHUB_TOKEN")).toBe(true);
    expect(validKeyName("1BAD")).toBe(false);
    expect(validKeyName("has space")).toBe(false);
  });
});
