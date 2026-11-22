import { describe, expect, it } from "bun:test";
import { ActivityHub } from "./activity.js";

const line = (questId: string, text: string) => ({ questId, agent: "implementer", kind: "tool" as const, text, ts: 1 });

describe("ActivityHub", () => {
  it("keeps recent lines per quest and notifies subscribers", () => {
    const hub = new ActivityHub();
    const seen: string[] = [];
    const off = hub.subscribe((l) => seen.push(l.text));
    hub.push(line("a", "one"));
    hub.push(line("b", "two"));
    hub.push(line("a", "three"));
    off();
    hub.push(line("a", "four"));
    expect(hub.recent("a", 10).map((l) => l.text)).toEqual(["one", "three", "four"]);
    expect(hub.recent("a", 2).map((l) => l.text)).toEqual(["three", "four"]);
    expect(seen).toEqual(["one", "two", "three"]);
  });

  it("caps history", () => {
    const hub = new ActivityHub();
    for (let i = 0; i < 300; i++) hub.push(line("a", String(i)));
    expect(hub.recent("a", 1000)).toHaveLength(200);
  });
});
