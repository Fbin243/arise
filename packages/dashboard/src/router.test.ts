import { describe, expect, it } from "bun:test";
import { buildHash, DEFAULT_ROUTE, filesHash, hashParam, parseHash, routeEquals } from "./router";

describe("quest files route", () => {
  it("parses the files view and keeps the path in the query", () => {
    const hash = filesHash("q1", "src/a b.ts");
    expect(hash).toBe("#/quests/q1/files?path=src%2Fa+b.ts");
    expect(parseHash(hash)).toEqual({ tab: "quests", id: "q1", view: "files" });
    expect(hashParam(hash, "path")).toBe("src/a b.ts");
    expect(filesHash("q1")).toBe("#/quests/q1/files");
    expect(hashParam("#/quests/q1/files", "path")).toBeNull();
  });

  it("keeps other nested quest paths as ids and compares views", () => {
    expect(parseHash("#/quests/q1/other")).toEqual({ tab: "quests", id: "q1/other" });
    expect(parseHash("#/agents/a/files")).toEqual({ tab: "agents", id: "a/files" });
    expect(routeEquals({ tab: "quests", id: "q" }, { tab: "quests", id: "q", view: "files" })).toBe(false);
  });
});

describe("router", () => {
  it("opens quests for empty hashes and the error page for unknown paths", () => {
    expect(parseHash("")).toEqual(DEFAULT_ROUTE);
    expect(parseHash("#/")).toEqual(DEFAULT_ROUTE);
    expect(parseHash("#/nope/1")).toEqual({ tab: "error", id: "nope/1" });
    expect(parseHash("#/error")).toEqual({ tab: "error", id: null });
  });

  it("parses tab and id", () => {
    expect(parseHash("#/pipelines")).toEqual({ tab: "pipelines", id: null });
    expect(parseHash("#/pipelines/code-quest")).toEqual({ tab: "pipelines", id: "code-quest" });
    expect(parseHash("#/cron/nightly")).toEqual({ tab: "cron", id: "nightly" });
  });

  it("redirects the old integrations and packs tabs to extensions", () => {
    expect(parseHash("#/integrations")).toEqual({ tab: "extensions", id: null });
    expect(parseHash("#/integrations/code")).toEqual({ tab: "extensions", id: "code" });
    expect(parseHash("#/packs")).toEqual({ tab: "extensions", id: null });
    expect(parseHash("#/packs/acme%2Fhello")).toEqual({ tab: "extensions", id: "acme/hello" });
    expect(parseHash("#/extensions/acme%2Fhello")).toEqual({ tab: "extensions", id: "acme/hello" });
    expect(buildHash("extensions", "acme/hello")).toBe("#/extensions/acme%2Fhello");
  });

  it("routes the routes page", () => {
    expect(parseHash("#/routes")).toEqual({ tab: "routes", id: null });
    expect(buildHash("routes")).toBe("#/routes");
  });

  it("keeps the settings hash for the Preferences page", () => {
    expect(parseHash("#/settings")).toEqual({ tab: "settings", id: null });
    expect(buildHash("settings")).toBe("#/settings");
  });

  it("decodes encoded ids and tolerates bad escapes", () => {
    expect(parseHash("#/agents/a%20b")).toEqual({ tab: "agents", id: "a b" });
    expect(parseHash("#/agents/%E0%A4%A")).toEqual({ tab: "agents", id: "%E0%A4%A" });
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
    expect(routeEquals({ tab: "agents", id: "a" }, { tab: "agents", id: "a" })).toBe(true);
    expect(routeEquals({ tab: "agents", id: "a" }, { tab: "agents", id: null })).toBe(false);
  });
});

describe("triggers route", () => {
  it("routes the triggers page with and without an id", () => {
    expect(parseHash("#/triggers")).toEqual({ tab: "triggers", id: null });
    expect(parseHash("#/triggers/notify")).toEqual({ tab: "triggers", id: "notify" });
    expect(buildHash("triggers", "a b")).toBe("#/triggers/a%20b");
  });
});

describe("retired tabs", () => {
  it("sends the old sessions hash to quests", () => {
    expect(parseHash("#/sessions")).toEqual({ tab: "quests", id: null });
    expect(parseHash("#/sessions/abc")).toEqual({ tab: "quests", id: null });
  });
});

describe("hidden tools route", () => {
  it("keeps #/tools reachable for legacy tool files", () => {
    expect(parseHash("#/tools/lint")).toEqual({ tab: "tools", id: "lint" });
  });
});

describe("guardrails route", () => {
  it("routes the guardrails page and keeps pack ids", () => {
    expect(parseHash("#/guardrails")).toEqual({ tab: "guardrails", id: null });
    expect(parseHash("#/guardrails/a%2Fb%3Ag")).toEqual({ tab: "guardrails", id: "a/b:g" });
  });
});
