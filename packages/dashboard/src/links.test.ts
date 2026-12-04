import { describe, expect, test } from "bun:test";
import { factLinks } from "./links";

describe("factLinks", () => {
  test("turns url facts into labelled links, ticket first", () => {
    const links = factLinks({
      "repo.url": "https://git.example.com/a/b",
      "ticket.url": "https://tracker.example.com/browse/X-1",
      "ticket.key": "X-1",
      "pr.url": "https://git.example.com/a/b/pull/2",
    });
    expect(links.map((l) => l.label)).toEqual(["Ticket X-1", "Pull request", "Repository"]);
    expect(links[0]?.href).toBe("https://tracker.example.com/browse/X-1");
  });

  test("preserves destination strings for link validation and skips unrelated or non-string facts", () => {
    expect(factLinks({ "a.url": "javascript:alert(1)", "b.url": 3, "c.url": "not a url", other: "https://x.dev" })).toEqual([
      { key: "a.url", label: "a", href: "javascript:alert(1)" },
      { key: "c.url", label: "c", href: "not a url" },
    ]);
  });

  test("uses the fact name when unknown", () => {
    expect(factLinks({ "docs.url": "https://docs.example.com" })).toEqual([
      { key: "docs.url", label: "docs", href: "https://docs.example.com/" },
    ]);
  });
});
