import { expect, test } from "bun:test";
import { QUEST_SCOPE, isReservedFactKey } from "./reserved-keys.js";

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
    expect(isReservedFactKey(key)).toBe(true);
  }
  for (const key of ["plan.text", "ticket", "retrying"]) expect(isReservedFactKey(key)).toBe(false);
  expect(QUEST_SCOPE).toBe("@quest");
});
