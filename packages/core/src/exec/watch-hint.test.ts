import { describe, expect, it } from "bun:test";
import { cronJob } from "../__tests__/automation.js";
import { watchHint } from "./watch-hint.js";

function job(fields: Record<string, unknown>) {
  const { id, run, ...rest } = fields;
  return cronJob(String(id), "script", { run: run ?? "x.sh" }, rest);
}

describe("watch hint", () => {
  it("lists enabled watchers and the quest-bound command, and is empty without any", () => {
    const entry = (id: string, enabled: boolean) => {
      const value = job({ id, description: "does things", params: [{ name: "ns", required: true }] });
      return { id, source: "user" as const, path: "", enabled, value };
    };
    const reg = new Map([
      ["on", entry("on", true)],
      ["off", entry("off", false)],
    ]);
    const text = watchHint(reg, "q-1");
    expect(text).toContain("- on: does things (params: ns*; expires after 120m)");
    expect(text).not.toContain("- off");
    expect(text).toContain("arise watch add <watcher> --param key=value --quest q-1");
    expect(watchHint(new Map(), "q-1")).toBe("");
  });
});
