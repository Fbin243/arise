import { expect, test } from "bun:test";
import { formatTimelineCost } from "./timeline-cost";

test("recorded costs distinguish missing, zero, sub-cent and sub-mill values", () => {
  expect(formatTimelineCost(undefined)).toBe("Cost not recorded");
  expect(formatTimelineCost(0)).toBe("$0.000");
  expect(formatTimelineCost(0.00001)).toBe("<$0.001");
  expect(formatTimelineCost(0.001)).toBe("$0.001");
  expect(formatTimelineCost(0.007)).toBe("$0.007");
  expect(formatTimelineCost(1.125)).toBe("$1.125");
});
