import { expect, test } from "bun:test";
import { kernel } from "./kernel-cap.js";

test("kernel capability is an internal id", () => {
  expect(kernel.id).toBe("kernel");
});
