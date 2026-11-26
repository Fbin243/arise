import { describe, expect, it } from "bun:test";
import { oversized } from "./size-budget.ts";

const MB = 1024 * 1024;

describe("size budget", () => {
  it("accepts files within the budget", () => {
    expect(oversized({ "a.dmg": 100 * MB, "b.deb": 150 * MB - 1 }, 150)).toEqual([]);
  });

  it("reports each file over the budget", () => {
    expect(oversized({ "a.dmg": 151 * MB, "b.deb": 10 * MB, "c.AppImage": 200 * MB }, 150)).toEqual([
      "a.dmg is 151.0 MB, at or over the budget of 150 MB",
      "c.AppImage is 200.0 MB, at or over the budget of 150 MB",
    ]);
  });

  it("rejects files exactly on the exclusive limit", () => {
    expect(oversized({ "a.dmg": 150 * MB }, 150)).toEqual(["a.dmg is 150.0 MB, at or over the budget of 150 MB"]);
  });
});
