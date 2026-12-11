import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LoadingIndicator, Skeleton } from "./EmptyState";

test("loading indicator keeps its status role and label around a decorative rune ring", () => {
  const html = renderToStaticMarkup(<LoadingIndicator label="Summoning quests…" />);
  expect(html).toContain('role="status"');
  expect(html).toContain('aria-live="polite"');
  expect(html).toContain("Summoning quests…");
  expect(html).toContain('class="sys-loader" aria-hidden="true"');
  expect(html).toContain('data-rune="outer"');
  expect(html).toContain('data-rune="inner"');
  expect(html).toContain('data-rune="core"');
  expect(html).not.toContain("animate-spin");
});

test("skeleton shows the shared loader and static placeholder rows without another shimmer", () => {
  const html = renderToStaticMarkup(<Skeleton rows={3} label="Loading logs…" />);
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain("Loading logs…");
  expect(html.match(/sys-skeleton/g)).toHaveLength(3);
  expect(html).not.toContain("animation-delay");
  expect(renderToStaticMarkup(<Skeleton />)).toContain("Loading…");
});

test("loading and alert effects are theme driven and defer to reduced motion", async () => {
  const css = await Bun.file(new URL("../styles.css", import.meta.url)).text();
  for (const frame of ["sys-spin", "sys-spin-rev", "sys-core", "sys-scan", "sys-glitch", "sys-reveal"]) {
    expect(css).toContain(`@keyframes ${frame}`);
  }
  expect(css).not.toContain(".sys-skeleton::after");
  expect(css).toContain("var(--color-accent)");
  expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  expect(css).toContain(':root:not([data-motion="full"]) .sys-loader [data-rune]');
  expect(css).toContain(':root[data-motion="reduce"] .sys-loader [data-rune]');
});
