import { describe, expect, it } from "bun:test";
import { escapeHtml, renderView } from "./render.js";

const css = () => Bun.file(new URL("../web/style.css", import.meta.url)).text();

describe("escapeHtml", () => {
  it("escapes markup characters", () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  });
});

describe("renderView", () => {
  it("renders only the logo and the current message as the only step", () => {
    const html = renderView({ title: "Starting", message: "wait", tone: "busy", actions: [] });
    expect(html).toContain("<header>");
    expect(html).not.toContain('class="word"');
    expect(html).not.toContain(">Arise<");
    expect(html).toContain('<li class="now"><svg class="sys-loader"');
    expect(html).toContain("<span>wait</span></li>");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<h1>");
    expect(html).toContain('role="status"');
  });

  it("lists earlier steps as done and the last one as current", () => {
    const html = renderView({ title: "T", message: "three", tone: "busy", actions: [] }, ["one", "two", "three"]);
    expect(html).toContain('<li class="done"><span>one</span></li>');
    expect(html).toContain('<li class="done"><span>two</span></li>');
    expect(html).toContain('<li class="now"><svg class="sys-loader"');
    expect(html).toContain("<span>three</span></li>");
    expect(html.indexOf("one")).toBeLessThan(html.indexOf("three"));
  });

  it("keeps only the latest steps and escapes them", () => {
    const steps = ["s1", "s2", "s3", "s4", "s5", "s6", "<b>s7</b>"];
    const html = renderView({ title: "T", message: "x", tone: "busy", actions: [] }, steps);
    expect(html).not.toContain("s1<");
    expect(html).toContain("s2");
    expect(html).toContain("&lt;b&gt;s7&lt;/b&gt;");
    expect(html).not.toContain("<b>");
  });

  it("shows no fixed captions or labels", () => {
    for (const tone of ["busy", "ok", "error"] as const) {
      const html = renderView({ title: "Oops", message: "m", tone, actions: [] }, ["m"]);
      for (const text of ["Arise is running", "[SYSTEM]", "[WARNING]", "Technical details", "Starting Arise"]) {
        expect(html).not.toContain(text);
      }
    }
  });

  it("renders the error title, message and action buttons without steps", () => {
    const html = renderView({ title: "Oops", message: "<b>bad</b>", tone: "error", actions: ["retry", "logs"] }, ["ignored"]);
    expect(html).toContain('data-action="retry">Try again</button>');
    expect(html).toContain('data-action="logs">Open logs</button>');
    expect(html).toContain("<h1>Oops</h1>");
    expect(html).toContain('<p class="msg">&lt;b&gt;bad&lt;/b&gt;</p>');
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("ignored");
    expect(html).toContain('role="alert"');
    expect(html).toContain('class="error"');
    expect(html).toContain('stroke="#5cc8f5"');
  });

  it("omits the error message block when there is no detail", () => {
    const html = renderView({ title: "Oops", message: "", tone: "error", actions: ["retry"] });
    expect(html).not.toContain('class="msg"');
  });

  it("marks the ready screen as ok", () => {
    const html = renderView({ title: "Ready", message: "Opening", tone: "ok", actions: [] }, ["Starting", "Opening"]);
    expect(html).toContain('class="ok"');
    expect(html).toContain('<li class="now"><span>Opening</span></li>');
    expect(html).not.toContain("data-rune");
  });

  it("uses exactly the dashboard rune for busy steps and never for errors or completed steps", async () => {
    const source = await Bun.file(new URL("../../dashboard/src/components/RunningIndicator.tsx", import.meta.url)).text();
    const html = renderView({ title: "Starting", message: "Waiting", tone: "busy", actions: [] }, ["Started", "Waiting"]);
    const points = [...source.matchAll(/\bpoints="([^"]+)"/g)].flatMap((match) => (match[1] ? [match[1]] : []));
    expect(points).toHaveLength(3);
    for (const value of points) expect(html).toContain(`points="${value}"`);
    expect(html.match(/class="sys-loader"/g)).toHaveLength(1);
    expect(renderView({ title: "Failed", message: "Stopped", tone: "error", actions: [] })).not.toContain("data-rune");
    const text = await css();
    for (const animation of ["sys-spin 2.4s linear infinite", "sys-spin-rev 1.6s linear infinite", "sys-core 1.2s ease-in-out infinite"]) {
      expect(text).toContain(animation);
    }
    expect(text).not.toContain("animation: caret");
    expect(text).not.toContain("animation: warn");
  });

  it("renders the same geometric A and frame as the dashboard without loading a font", async () => {
    const mark = await Bun.file(new URL("../../dashboard/public/mark.svg", import.meta.url)).text();
    const html = renderView({ title: "Ready", message: "Opening", tone: "ok", actions: [] });
    const paths = [...mark.matchAll(/\bd="([^"]+)"/g)].flatMap((match) => (match[1] ? [match[1]] : []));
    expect(paths).toHaveLength(2);
    for (const path of paths) expect(html).toContain(path);
    expect(html).not.toContain("data-typeface");
    expect(html).not.toContain("<text");
    expect(html).not.toContain("font-family");
  });

  it("has no grid, hex or cell pattern and no inline styles or data URIs", () => {
    for (const tone of ["busy", "ok", "error"] as const) {
      const html = renderView({ title: "T", message: "m", tone, actions: [] });
      expect(html).not.toContain("style=");
      expect(html).not.toContain("data:");
      expect(html).not.toContain("<pattern");
      expect(html).not.toContain('class="hex"');
      expect(html).not.toContain('class="win"');
      expect(html).not.toContain("grid");
    }
  });
});

describe("stylesheet", () => {
  it("uses an aurora gradient background without any lined pattern", async () => {
    const text = await css();
    expect(text).toContain("@keyframes aurora");
    expect(text).toContain("radial-gradient");
    expect(text).not.toContain("repeating-linear-gradient");
    expect(text).not.toContain("48px 48px");
    expect(text).not.toMatch(/linear-gradient\([^)]*1px/);
    expect(text).not.toContain(".hex");
  });

  it("keeps a bounded responsive layout with large text", async () => {
    const text = await css();
    expect(text).toContain("max-width: 48rem");
    expect(text).toContain("max-height: 18rem");
    expect(text).toContain("overflow-wrap: anywhere");
    expect(text).toContain("flex-wrap: wrap");
    expect(text).toContain("@media (max-width: 360px)");
    expect(text).not.toContain(".word");
    expect(text).toContain("font-size: 1.35rem");
  });

  it("themes the error state red", async () => {
    const text = await css();
    expect(text).toContain(":root:has(main.error)");
    expect(text).toContain("--glow: 255 92 100");
  });

  it("softens every effect for reduced motion", async () => {
    const text = await css();
    const reduced = text.slice(text.indexOf("@media (prefers-reduced-motion: reduce)"));
    for (const frame of ["aurora", "breathe", "rise", "sys-spin", "sys-spin-rev", "sys-core"]) {
      expect(text).toContain(`@keyframes ${frame}`);
    }
    expect(reduced).toContain("animation: none");
    expect(reduced).toContain(".sys-loader [data-rune]");
    expect(reduced).toContain("header svg");
    expect(reduced).toContain("html::before");
    expect(reduced).toContain("display: none");
  });
});
