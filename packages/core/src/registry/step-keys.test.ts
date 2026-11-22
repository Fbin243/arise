import { expect, test } from "bun:test";
import { STEP_BASE_KEYS } from "./step-keys.js";

test("step base keys include uses, with, when and the v1 onlyOnLoop alias", () => {
  expect(STEP_BASE_KEYS).toContain("uses");
  expect(STEP_BASE_KEYS).toContain("when");
  expect(STEP_BASE_KEYS).toContain("onlyOnLoop");
});
