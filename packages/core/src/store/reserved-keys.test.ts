import { expect, test } from "bun:test";
import { QUEST_SCOPE, ReservedFactKeyError, assertFactKeyAllowed } from "./reserved-keys.js";

test("flags control keys and leaves business facts alone", () => {
  for (const key of [
    "pause",
    "hint",
    "rerun",
    "retry.build",
    "resume.x",
    "quota.y",
    "loops.z",
    "wait.a",
    "session.b",
    "remind.c",
    "alert.d",
  ]) {
    expect(() => assertFactKeyAllowed(key)).toThrow(ReservedFactKeyError);
  }
  for (const key of ["plan.text", "ticket", "retrying"]) expect(() => assertFactKeyAllowed(key)).not.toThrow();
  expect(QUEST_SCOPE).toBe("@quest");
});

test("identifies the offending key", () => {
  expect(() => assertFactKeyAllowed("pause")).toThrow(expect.objectContaining({ key: "pause" }));
});
