import { expect, test } from "bun:test";
import { required } from "./required.js";

test("returns present values and throws a config error for missing ones", () => {
  expect(required("x", "name")).toBe("x");
  expect(required(0, "zero")).toBe(0);
  expect(() => required(null, "workspace")).toThrow("missing workspace");
  expect(() => required(undefined, "step")).toThrow("missing step");
});
