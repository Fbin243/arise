import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { button, dangerButton, ghostButton, primaryButton } from "../ui";
import { ActionButton } from "./ActionButton";
import { IconButton } from "./IconButton";
import { auditButtonStyles } from "./button-style-audit";

test("dashboard icon-only buttons use explicit shared styling without frames", async () => {
  const root = new URL("../", import.meta.url);
  const files = Array.from(new Bun.Glob("**/*.tsx").scanSync({ cwd: root.pathname })).sort();
  const failures = await Promise.all(files.filter((file) => !file.endsWith(".test.tsx")).map(async (file) =>
    auditButtonStyles(await Bun.file(new URL(file, root)).text(), file)));
  expect(failures.flat()).toEqual([]);
});

test("the audit detects glyph branches and class overrides but leaves visible labels alone", () => {
  const source = `
    const localFrame = "border-b border-edge";
    const fixture = <>
      <button className={ghostButton}><ActionLabel icon="play" label="Run" /></button>
      <button className={iconButton}><svg /><span className="sr-only">Run</span></button>
      <button className="icon-action border-edge"><svg /></button>
      <button>{busy ? <svg /> : <><Icon name="play" />Run</>}</button>
      <IconButton className={localFrame} />
      <ActionButton showLabel={wide} className={busy ? iconButton : primaryButton} />
      <ActionButton showLabel className={ghostButton} />
      <button className={ghostButton}><Icon name="play" />{count}</button>
      <button className={ghostButton}><ActionLabel showLabel icon="play" label="Run" /></button>
      <button className={pageButton}>{n}</button>
    </>;
  `;
  expect(auditButtonStyles(source, "fixture.tsx")).toEqual([
    "fixture.tsx:4: framed icon-only button (ghostButton)",
    "fixture.tsx:6: framed icon-only button (border-edge)",
    "fixture.tsx:7: icon-only button needs IconButton or icon-action",
    "fixture.tsx:8: framed icon-only button (border-b, border-edge)",
    "fixture.tsx:9: framed icon-only button (primaryButton)",
  ]);
});

test("the audit follows aliases and requires an explicit shared style in every class branch", () => {
  const source = `import { ghostButton as preset, iconButton as compact } from "./ui";
const controls = <>
  <button className={compact}><svg /><span hidden={true}>Run</span></button>
  <button className={wide ? compact : "px-2"}><span><svg /></span></button>
  <IconButton className={wide && preset} />
  <button className={preset}><svg /><span hidden={false}>Run</span></button>
</>;`;
  expect(auditButtonStyles(source, "aliases.tsx")).toEqual([
    "aliases.tsx:4: icon-only button needs IconButton or icon-action",
    "aliases.tsx:5: framed icon-only button (ghostButton)",
  ]);
});

test("visible text actions retain their framed presets, unlike compact actions", () => {
  for (const style of [primaryButton, button, ghostButton, dangerButton]) {
    const labeled = renderToStaticMarkup(<ActionButton icon="play" label="Run action" className={style} showLabel />);
    expect(labeled).toContain(style);
    expect(labeled).toContain("<span>Run action</span>");
    expect(labeled).not.toContain("icon-action");
  }
  const compact = renderToStaticMarkup(<ActionButton icon="play" label="Run action" className="ml-auto" />);
  expect(compact).toContain("icon-action");
  expect(compact).toContain("ml-auto");
  expect(compact).toContain('aria-label="Run action"');
  expect(compact).toContain('class="sr-only">Run action');
  for (const tone of ["primary", "success", "warning", "danger"] as const) {
    const html = renderToStaticMarkup(<IconButton icon="save" label="Save" tone={tone} />);
    expect(html).toContain(`data-tone="${tone}"`);
    expect(html).not.toContain("text-accent-ink");
    expect(html).toContain('title="Save"');
  }
});

test("explicit icon actions provide hover, keyboard focus, and persistent toggle tint without a frame", async () => {
  const css = await Bun.file(new URL("../styles.css", import.meta.url)).text();
  const rule = css.split("@utility icon-action {")[1]?.split("\n}\n")[0];
  expect(css).not.toMatch(/button:has\([^)]*data-icon-action/);
  expect(rule).toContain("border-0 bg-transparent");
  expect(rule).toMatch(/&:enabled:hover\s*\{\s*background-color: color-mix/);
  expect(rule).toMatch(/&:focus-visible\s*\{\s*outline: 2px solid var\(--color-accent\);\s*outline-offset: 2px/);
  expect(rule).toMatch(/\[aria-pressed="true"\], \[aria-expanded="true"\]\)\s*\{\s*background-color: color-mix/);
});
