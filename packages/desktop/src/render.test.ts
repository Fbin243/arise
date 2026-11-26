import { describe, expect, it } from "bun:test";
import { escapeHtml, renderView } from "./render.js";

describe("escapeHtml", () => {
  it("escapes markup characters", () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  });
});

describe("renderView", () => {
  it("renders a spinner while busy and no buttons", () => {
    const html = renderView({ title: "Starting", message: "wait", tone: "busy", actions: [] });
    expect(html).toContain('class="spinner"');
    expect(html).not.toContain("<button");
  });

  it("renders action buttons and escapes the message", () => {
    const html = renderView({ title: "Oops", message: "<b>bad</b>", tone: "error", actions: ["retry", "logs"] });
    expect(html).toContain('data-action="retry">Try again</button>');
    expect(html).toContain('data-action="logs">Open logs</button>');
    expect(html).toContain("&lt;b&gt;bad&lt;/b&gt;");
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("spinner");
  });
});
