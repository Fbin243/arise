import { describe, expect, it } from "bun:test";
import { buildHash, DEFAULT_ROUTE, parseHash, routeEquals } from "./router";

describe("router", () => {
  it("falls back to quests for empty or unknown hashes", () => {
    expect(parseHash("")).toEqual(DEFAULT_ROUTE);
    expect(parseHash("#/")).toEqual(DEFAULT_ROUTE);
    expect(parseHash("#/nope/1")).toEqual(DEFAULT_ROUTE);
  });

  it("parses tab and id", () => {
    expect(parseHash("#/pipelines")).toEqual({ tab: "pipelines", id: null });
    expect(parseHash("#/pipelines/code-quest")).toEqual({ tab: "pipelines", id: "code-quest" });
    expect(parseHash("#/triggers/nightly")).toEqual({ tab: "triggers", id: "nightly" });
  });

  it("routes settings", () => {
    expect(parseHash("#/settings")).toEqual({ tab: "settings", id: null });
    expect(buildHash("settings")).toBe("#/settings");
  });

  it("decodes encoded ids and tolerates bad escapes", () => {
    expect(parseHash("#/bots/a%20b")).toEqual({ tab: "bots", id: "a b" });
    expect(parseHash("#/bots/%E0%A4%A")).toEqual({ tab: "bots", id: "%E0%A4%A" });
  });

  it("ignores query strings", () => {
    expect(parseHash("#/logs?level=warn")).toEqual({ tab: "logs", id: null });
  });

  it("round-trips build and parse", () => {
    const hash = buildHash("skills", "my skill/x");
    expect(parseHash(hash)).toEqual({ tab: "skills", id: "my skill/x" });
    expect(buildHash("config")).toBe("#/config");
  });

  it("compares routes", () => {
    expect(routeEquals({ tab: "bots", id: "a" }, { tab: "bots", id: "a" })).toBe(true);
    expect(routeEquals({ tab: "bots", id: "a" }, { tab: "bots", id: null })).toBe(false);
  });
});
