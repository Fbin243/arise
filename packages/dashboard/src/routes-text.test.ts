import { describe, expect, it } from "bun:test";
import type { RouteEntry } from "./api";
import { parseLabels, routeRows, routeTestInput, routedBy } from "./routes-text";

const routes: RouteEntry[] = [
  { id: "web", match: { source: "http", n: 2 }, pipeline: "chat", with: { depth: 1 } },
  { if: "event.text.startsWith('fix')", filter: "scripts/f.sh", pipeline: "fixer", with: {} },
  { route: "scripts/pick.sh" },
  { else: "reply", deliver: ["local", "chat"] },
] as RouteEntry[];

describe("routes text", () => {
  it("describes every kind of route in order", () => {
    expect(routeRows(routes)).toEqual([
      { position: 0, id: "web", condition: "source=http n=2", target: 'chat {"depth":1}', terminal: false },
      { position: 1, id: "1", condition: "event.text.startsWith('fix') · filter scripts/f.sh", target: "fixer", terminal: false },
      { position: 2, id: "2", condition: "any request", target: "script scripts/pick.sh", terminal: false },
      { position: 3, id: "else", condition: "no earlier route matched", target: "reply to local, chat", terminal: true },
    ]);
    expect(routeRows([{ else: "reject", deliver: [] }])[0]?.target).toBe("reject");
  });

  it("names how a quest was routed", () => {
    expect(routedBy({ by: "explicit", rule: "chat" })).toBe("explicit pipeline chat");
    expect(routedBy({ by: "channel", rule: "talk" })).toBe("channel talk");
    expect(routedBy({ by: "static", rule: "web" })).toBe("route web");
    expect(routedBy({ by: "script", rule: "pick" })).toBe("route script pick");
    expect(routedBy({ by: "llm", confidence: 0.8 })).toBe("router (confidence 0.80)");
    expect(routedBy({ by: "llm" })).toBe("router");
  });

  it("parses labels and builds the test request", () => {
    expect(parseLabels("a=1, b = 2\nbad,=x,c=")).toEqual({ a: "1", b: "2", c: "" });
    expect(routeTestInput({ text: " hi ", source: "", channel: " ", pipeline: "", labels: "", repo: null })).toEqual({
      text: "hi",
      source: "http",
    });
    expect(routeTestInput({ text: "hi", source: "cli", channel: "talk", pipeline: "chat", labels: "a=1", repo: "r" })).toEqual({
      text: "hi",
      source: "cli",
      channel: "talk",
      pipeline: "chat",
      repo: "r",
      labels: { a: "1" },
    });
  });
});

describe("channel route snippet", () => {
  it("writes a route equal to the channel shorthand", async () => {
    const { channelRouteSnippet } = await import("./routes-text");
    expect(channelRouteSnippet({ id: "telegram", pipeline: "triage" })).toBe(
      "- id: telegram\n  match: { channel: telegram }\n  pipeline: triage\n",
    );
  });
});
