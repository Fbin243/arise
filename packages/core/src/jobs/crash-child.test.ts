import { expect, test } from "bun:test";
import { leasedText } from "./crash-child.js";

test("lease marker text", () => {
  expect(leasedText()).toBe("leased");
});
