import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { button, dangerButton, ghostButton, primaryButton } from "../ui";
import { ActionLabel } from "./Icon";
import { IconButton } from "./IconButton";

test("automatic icon button styling stays below explicit button colors in the cascade", async () => {
  const css = await Bun.file(new URL("../styles.css", import.meta.url)).text();
  expect(/@layer components\s*\{\s*button:has\(> \[data-icon-action\]\)\s*\{\s*@apply icon-action;\s*\}\s*\}/.test(css)).toBe(true);
  expect(primaryButton).toContain("bg-accent text-accent-ink");
  expect(primaryButton).toContain("enabled:hover:bg-accent-hi");
  expect(css).not.toMatch(/button:has\(> \[data-icon-action\]\)[^{]*\{[^}]*!important/);
});

test("filled and transparent icon actions retain their intended color pair and accessible label", () => {
  for (const style of [primaryButton, button, ghostButton, dangerButton]) {
    const compact = renderToStaticMarkup(<button type="button" className={style}><ActionLabel icon="play" label="Run action" /></button>);
    const labeled = renderToStaticMarkup(<button type="button" className={style}><ActionLabel icon="play" label="Run action" showLabel /></button>);
    expect(compact).toContain(style);
    expect(compact).toContain('data-icon-action=""');
    expect(compact).toContain('class="sr-only">Run action');
    expect(labeled).toContain(style);
    expect(labeled).not.toContain("data-icon-action");
    expect(compact).toContain('stroke="currentColor"');
  }
  for (const tone of ["primary", "success", "warning", "danger"] as const) {
    const html = renderToStaticMarkup(<IconButton icon="save" label="Save" tone={tone} />);
    expect(html).toContain(`data-tone="${tone}"`);
    expect(html).not.toContain("text-accent-ink");
  }
});

test("automatic icon actions keep a visible keyboard outline without overwriting their fill", async () => {
  const css = await Bun.file(new URL("../styles.css", import.meta.url)).text();
  const rule = css.match(/button:has\(> \[data-icon-action\]\):focus-visible\s*\{([^}]*)\}/)?.[1];
  expect(rule).toBeDefined();
  expect(rule).toContain("outline: 2px solid var(--color-accent)");
  expect(rule).toContain("outline-offset: 2px");
  expect(rule).not.toContain("background");
  expect(rule).not.toContain("color:");
});
