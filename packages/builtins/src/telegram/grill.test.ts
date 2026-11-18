import { describe, expect, it } from "bun:test";
import { answeredText, nextQuestion, questionKeyboard, shorthand, startGrill } from "./grill.js";
import { eventCard } from "./card.js";
import { markdownToHtml } from "./markdown.js";
import { pageLines, renderHead, renderProgress } from "./live.js";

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
    expect(pageLines({ head: "h", lines, page: 0, working: false, agent: "" })).toEqual(lines.slice(12));
    expect(pageLines({ head: "h", lines, page: 1, working: false, agent: "" })).toEqual(lines.slice(4, 12));
    expect(pageLines({ head: "h", lines, page: 9, working: false, agent: "" })).toEqual(lines.slice(0, 4));
  });

  it("escapes html and wraps live in an expandable quote", () => {
    const view = renderProgress("abcd1234", { head: "<b>x</b>", lines: ["a < b"], page: 0, working: false, agent: "" });
    expect(view.text).toContain("<b>&lt;b&gt;x&lt;/b&gt;</b>");
    expect(view.text).toContain("<blockquote expandable>a &lt; b</blockquote>");
  });
});

const LABELS = { accept: "Accept", stop: "Stop", custom: "Type your own answer", recommended: "recommended" };

describe("one question at a time", () => {
  it("walks questions in order and marks answered ones", () => {
    const grill = startGrill("quest-1", BODY);
    if (grill === undefined) throw new Error("no grill");
    expect(nextQuestion(grill)?.number).toBe(1);
    grill.picks.set(1, "B");
    expect(nextQuestion(grill)?.number).toBe(2);
    grill.custom.set(2, "both");
    expect(nextQuestion(grill)).toBeUndefined();
    const first = grill.questions[0];
    if (first === undefined) throw new Error("no question");
    expect(answeredText(grill, first)).toContain("✅");
    expect(answeredText(grill, first)).toContain("B) postgres");
  });

  it("offers one button per option plus a custom entry", () => {
    const grill = startGrill("quest-1", BODY);
    const first = grill?.questions[0];
    if (grill === undefined || first === undefined) throw new Error("no grill");
    const rows = questionKeyboard("abcd1234", grill, first, LABELS).inline_keyboard;
    expect(rows).toHaveLength(3);
    expect(rows[0]?.map((b) => b.text)).toEqual(["A ⭐", "B"]);
    expect(rows[1]?.[0]?.text).toContain("Type your own answer");
  });
});

describe("markdownToHtml", () => {
  it("renders bold, code, headings, bullets and links", () => {
    expect(markdownToHtml("**a** and `b < c`")).toBe("<b>a</b> and <code>b &lt; c</code>");
    expect(markdownToHtml("# Title\n- item")).toBe("🔷 <b>Title</b>\n• item");
    expect(markdownToHtml("~~old~~ *soft* ||secret||")).toBe("<s>old</s> <i>soft</i> <tg-spoiler>secret</tg-spoiler>");
    expect(markdownToHtml("> quoted\n> more")).toBe("<blockquote>quoted\nmore</blockquote>");
    expect(markdownToHtml("[x](https://e.com)")).toBe('<a href="https://e.com">x</a>');
  });

  it("renders fenced blocks verbatim", () => {
    expect(markdownToHtml("```ts\nconst a = **1**;\n```")).toBe('<pre><code class="language-ts">const a = **1**;</code></pre>');
  });
});

describe("renderHead", () => {
  it("formats title, status and icon-tagged events", () => {
    const html = renderHead("[abcd1234] Title\nworking | working | $0.10\nstage: implementing\nverify_fail: lint <x>\nverify_pass: ok");
    expect(html).toContain("<b>[abcd1234] Title</b>");
    expect(html).toContain("📊 <i>working | working | $0.10</i>");
    expect(html).toContain("🔹 <code>stage</code> implementing");
    expect(html).toContain("🔴 <code>verify_fail</code> lint &lt;x&gt;");
    expect(html).toContain("🟢 <code>verify_pass</code> ok");
  });
});

describe("eventCard", () => {
  it("starts with the quest prefix, adds an icon, a rule and the body", () => {
    const card = eventCard({ questId: "abcd1234ffff", kind: "cleared", text: "done" }, "en");
    expect(card).toBe("[abcd1234] 🟢 **Quest cleared**\n━━━━━━━━━━━━━━\ndone");
  });
});
