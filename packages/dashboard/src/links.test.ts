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

  test("skips non-web values", () => {
    expect(factLinks({ "a.url": "javascript:alert(1)", "b.url": 3, "c.url": "not a url", other: "https://x.dev" })).toEqual([]);
  });

  test("uses the fact name when unknown", () => {
    expect(factLinks({ "docs.url": "https://docs.example.com" })).toEqual([
      { key: "docs.url", label: "docs", href: "https://docs.example.com/" },
    ]);
  });
});
