import { describe, expect, it } from "vitest";
import { shorthand, startGrill } from "./grill.js";
import { pageLines, renderProgress } from "./live.js";

const BODY = "1. Which db?\nA) sqlite\nB) postgres\nRecommended: A\n2. Which ui?\nA) web\nB) cli\nRecommended: B";

describe("grill", () => {
  it("builds shorthand from picks and custom answers", () => {
    const grill = startGrill("quest-1", BODY);
    expect(grill?.questions).toHaveLength(2);
    if (grill === undefined) return;
    expect(shorthand(grill)).toBe("yes all");
    grill.picks.set(1, "B");
    grill.custom.set(2, "both");
    expect(shorthand(grill)).toBe("1B; 2: both");
  });

  it("ignores text without options", () => {
    expect(startGrill("quest-1", "just prose")).toBeUndefined();
  });
});

describe("live paging", () => {
  const lines = Array.from({ length: 20 }, (_, i) => `line ${String(i)}`);

  it("shows newest page first and older pages on demand", () => {
    expect(pageLines({ head: "h", lines, page: 0 })).toEqual(lines.slice(12));
    expect(pageLines({ head: "h", lines, page: 1 })).toEqual(lines.slice(4, 12));
    expect(pageLines({ head: "h", lines, page: 9 })).toEqual(lines.slice(0, 4));
  });

  it("escapes html and wraps live in an expandable quote", () => {
    const view = renderProgress("abcd1234", { head: "<b>x</b>", lines: ["a < b"], page: 0 });
    expect(view.text).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(view.text).toContain("<blockquote expandable>a &lt; b</blockquote>");
  });
});
