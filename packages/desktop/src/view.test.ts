import { describe, expect, it } from "bun:test";
import { STEPS, REASONS } from "./status.js";
import { viewOf } from "./view.js";

describe("viewOf", () => {
  it("shows progress without actions while starting", () => {
    for (const step of STEPS) {
      const view = viewOf({ kind: "starting", step });
      expect(view.tone).toBe("busy");
      expect(view.actions).toEqual([]);
      expect(view.message).not.toBe("");
    }
  });

  it("announces the dashboard when ready", () => {
    expect(viewOf({ kind: "ready" })).toMatchObject({ tone: "ok", title: "Arise is running" });
  });

  it("offers retry and logs for every failure", () => {
    const titles = REASONS.map((reason) => {
      const view = viewOf({ kind: "failed", reason, detail: "why", port: 7777 });
      expect(view.tone).toBe("error");
      expect(view.actions).toEqual(["retry", "logs"]);
      expect(view.message).toBe("why");
      return view.title;
    });
    expect(new Set(titles).size).toBe(REASONS.length);
  });
});
