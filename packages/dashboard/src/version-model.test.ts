import { expect, test } from "bun:test";
import { versionDisplay } from "./version-model";

test("a reachable daemon shows its version", () => {
  expect(versionDisplay("1.2.3", false)).toMatchObject({ text: "v1.2.3", tone: "ok" });
});

test("a lost connection keeps the last known version and says so", () => {
  expect(versionDisplay("1.2.3", true)).toMatchObject({ text: "v1.2.3 (disconnected)", tone: "stale" });
});

test("a version never read is unavailable rather than invented", () => {
  expect(versionDisplay(undefined, true)).toMatchObject({ text: "Version unavailable", tone: "unavailable" });
  expect(versionDisplay(undefined, false).text).toBe("Version unavailable");
});
