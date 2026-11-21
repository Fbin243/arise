import { describe, expect, it } from "bun:test";
import { hasTemplate, templateIssues } from "./template-syntax.js";

describe("template syntax", () => {
  it("accepts dotted paths and | fallbacks, with or without spaces", () => {
    for (const ok of [
      "plain text",
      "{{ quest.title }}",
      "{{quest.title}}",
      "{{ steps.plan.outputs.text | prompt }}",
      "a {{ event.customer }} b {{ detail | event.text | quest.prompt }}",
      "{{ steps.review-diff.outputs.diff }}",
      "json { not: a template }",
    ]) {
      expect(templateIssues(ok)).toEqual([]);
    }
  });

  it("rejects operators, calls, literals, filters with arguments, blocks and Jinja syntax", () => {
    const bad: Array<[string, string]> = [
      ["{{ a + b }}", "operator"],
      ["{{ upper(a) }}", "operator"],
      ["{{ a ? b : c }}", "operator"],
      ["{{ 'literal' }}", "operator"],
      ["{{#if a}}x{{/if}}", "block helper"],
      ["{{ a[0] }}", "operator"],
      ["{{ }}", "empty"],
      ["{{ 1abc }}", "not a dotted path"],
      ["{{ a.. b }}", "dotted path"],
      ["{% if a %}x{% endif %}", "Jinja"],
      ["{{ {{ a }} }}", "nested"],
      ["{{ a", "unclosed"],
      ["a }} b", "unmatched"],
    ];
    for (const [text, reason] of bad) {
      expect(
        templateIssues(text)
          .map((i) => i.message)
          .join(" | "),
      ).toContain(reason);
    }
  });

  it("reports the offset of the broken template", () => {
    expect(templateIssues("ok {{ a }} then {{ b + c }}")[0]?.offset).toBe(16);
    expect(hasTemplate("x {{ y }}")).toBe(true);
    expect(hasTemplate("x")).toBe(false);
  });
});
