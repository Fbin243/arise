import { describe, expect, it } from "bun:test";
import { formatLiveLine, renderProgress, type LiveState } from "./live.js";

const base: LiveState = { head: "title\nstatus", lines: ["a", "b"], page: 0, working: false, agent: "" };

describe("renderProgress", () => {
  it("shows the working header and an open block while working", () => {
    const view = renderProgress("abcd1234", { ...base, working: true, agent: "builder" });
    expect(view.text).toContain("⏳ <b>builder</b> is working…");
    expect(view.text).toContain("<blockquote>a\nb</blockquote>");
    expect(view.text).not.toContain("expandable");
  });

  it("localizes the header and falls back to a generic agent", () => {
    expect(renderProgress("abcd1234", { ...base, working: true, agent: "builder" }, "vi").text).toContain("đang làm việc…");
    expect(renderProgress("abcd1234", { ...base, working: true }).text).toContain("⏳ <b>agent</b>");
  });

  it("drops the header and folds the block when idle", () => {
    const view = renderProgress("abcd1234", { ...base, agent: "builder" });
    expect(view.text).not.toContain("⏳");
    expect(view.text).toContain("<blockquote expandable>a\nb</blockquote>");
  });

  it("stays within the size limit", () => {
    const lines = Array.from({ length: 8 }, () => "x".repeat(900));
    const head = ["title", "status", ...Array.from({ length: 30 }, (_, i) => `agent:${String(i)}: ${"y".repeat(200)}`)].join("\n");
    const view = renderProgress("abcd1234", { head, lines, page: 0, working: true, agent: "builder" });
    expect(view.text.length).toBeLessThanOrEqual(3900);
    expect(view.text).toContain("⏳");
  });
});

describe("formatLiveLine", () => {
  it("prefixes every kind", () => {
    const line = (kind: Parameters<typeof formatLiveLine>[0]["kind"]): string =>
      formatLiveLine({ questId: "q", agent: "dev", kind, text: "a\n b", ts: 1 });
    expect(line("tool")).toBe("dev > a b");
    expect(line("result")).toBe("dev ✓ a b");
    expect(line("error")).toBe("dev ✗ a b");
    expect(line("reasoning")).toBe("dev 💭 a b");
    expect(line("step")).toBe("dev · a b");
    expect(line("text")).toBe("dev - a b");
  });
});
