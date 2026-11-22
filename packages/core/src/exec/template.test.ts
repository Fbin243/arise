import { expect, test } from "bun:test";
import { renderDeep, renderString } from "./template.js";

test("interpolates strings, keeps unmatched templates and skips empty fallbacks", () => {
  expect(renderString("see {{title}}", { title: "do it" })).toBe("see do it");
  expect(renderString("{{missing.fact|title}}", { title: "do it" })).toBe("do it");
  expect(renderString("{{gone}}", {})).toBe("{{gone}}");
  expect(renderString("x{{empty|other}}", { empty: "", other: "y" })).toBe("xy");
  expect(renderString("{{ facts.ticket.key }}", { "facts.ticket": { key: "A" } })).toBe("A");
  expect(renderDeep("{{ steps.a.outputs.meta.n }}", { "steps.a.outputs.meta": { n: 7 } })).toBe(7);
  expect(renderDeep("{{ facts.ticket.key }}", { facts: { ticket: { key: "B" } } })).toBe("B");
});

test("resolves nested options and typed full-value references without re-rendering generated text", () => {
  const vars = {
    "steps.a.outputs.count": 7,
    "steps.a.outputs.zero": 0,
    "steps.a.outputs.on": false,
    "steps.a.outputs.meta": { k: "v" },
    "steps.a.outputs.text": "see {{title}}",
    title: "do it",
  };
  expect(
    renderDeep(
      {
        n: "{{steps.a.outputs.count}}",
        nested: {
          meta: "{{steps.a.outputs.meta}}",
          label: "n={{steps.a.outputs.count}}",
          tags: ["{{steps.a.outputs.count}}"],
        },
        text: "{{steps.a.outputs.text}}",
        zero: "{{steps.a.outputs.zero}}",
        on: "{{steps.a.outputs.on}}",
      },
      vars,
    ),
  ).toEqual({
    n: 7,
    nested: { meta: { k: "v" }, label: "n=7", tags: [7] },
    text: "see {{title}}",
    zero: 0,
    on: false,
  });
});
