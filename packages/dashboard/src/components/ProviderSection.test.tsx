import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ProviderSection } from "./ProviderSection";
import { ProviderLogo } from "./ProviderLogo";

test("provider headers keep a small unframed logo, inline count and independent add action", () => {
  const markup = renderToStaticMarkup(<ProviderSection id="anthropic" name="Anthropic" count={2} onAdd={() => undefined}>
    <article>Profile</article>
  </ProviderSection>);
  const summary = markup.match(/<summary[\s\S]*?<\/summary>/)?.[0] ?? "";
  expect(summary).toContain("Anthropic");
  expect(summary).toContain('aria-label="2 profiles"');
  expect(summary).toContain("size-6");
  expect(summary).toContain("size-4");
  expect(summary).not.toMatch(/<button|size-11|bg-panel-2|border-line-2|text-lg/);
  expect(markup.indexOf("</details>")).toBeLessThan(markup.indexOf('aria-label="Add Anthropic profile"'));
  expect(markup).toContain("absolute top-0 right-0");
  expect(markup).toContain("pr-12");
  expect(markup).toContain("pt-1");
});

test("read-only usage headers reserve no empty action column and catalog logos stay unchanged", () => {
  const markup = renderToStaticMarkup(<ProviderSection id="openai" name="OpenAI" count={1}>Usage</ProviderSection>);
  expect(markup).not.toContain("<button");
  expect(markup).not.toContain("pr-12");
  const logo = renderToStaticMarkup(<ProviderLogo id="openai" name="OpenAI" />);
  expect(logo).toContain("size-11 border border-line-2 bg-panel-2");
  expect(logo).toContain("size-7");
});
