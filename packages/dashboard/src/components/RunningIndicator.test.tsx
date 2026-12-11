import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RunningIndicator } from "./RunningIndicator";
import { TypingIndicator } from "./TypingIndicator";
import { IconButton } from "./IconButton";
import { ActionLabel } from "./Icon";

test("running indicators share the rune geometry, with an accessible or decorative compact presentation", () => {
  const status = renderToStaticMarkup(<RunningIndicator label="Working" />);
  expect(status).toContain('role="status"');
  expect(status).toContain('aria-label="Working"');
  expect(status.match(/data-rune=/g)).toHaveLength(3);
  const compact = renderToStaticMarkup(<RunningIndicator compact decorative />);
  expect(compact).toContain('aria-hidden="true" data-size="compact"');
  expect(compact).not.toContain('role="status"');
  expect(compact).not.toContain("aria-label");
});

test("busy buttons and action labels show the rune only while pending and keep their labels", () => {
  for (const busy of [true, false]) {
    for (const element of [
      <IconButton icon="refresh" busy={busy} label="Refresh providers" />,
      <ActionLabel icon="refresh" busy={busy} label="Refresh providers" showLabel />,
    ]) {
      const html = renderToStaticMarkup(element);
      expect(html).toContain("Refresh providers");
      expect(html.includes('data-rune="outer"')).toBe(busy);
      expect(html).not.toContain("motion-spin");
      expect(html).not.toContain("animate-spin");
    }
  }
  expect(renderToStaticMarkup(<IconButton icon="refresh" busy label="Refresh" />)).toContain('aria-busy="true"');
});

test("message replies alone keep the three-dot typing indicator", () => {
  const html = renderToStaticMarkup(<TypingIndicator />);
  expect(html).toContain('aria-label="Replying"');
  expect(html.match(/<span aria-hidden="true">/g)).toHaveLength(3);
  expect(html).not.toContain("data-rune");
});

test("production loading states do not introduce another spinner, pulse or shimmer", async () => {
  const source = new URL("../", import.meta.url).pathname;
  for await (const path of new Bun.Glob("**/*.tsx").scan(source)) {
    if (path.endsWith(".test.tsx")) continue;
    const text = await Bun.file(`${source}${path}`).text();
    expect(text, path).not.toMatch(/animate-(?:spin|pulse|bounce)|motion-spin|icon=\{[^}]*\?\s*"loader"/);
    if (path !== "components/TypingIndicator.tsx" && path !== "components/ChatThread.tsx") {
      expect(text, path).not.toContain("TypingIndicator");
    }
  }
});
