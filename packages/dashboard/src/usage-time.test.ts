import { expect, test } from "bun:test";
import { resetCountdown } from "./usage-time";

test("reset countdown reports provider timestamps without inventing a period", () => {
  expect(resetCountdown(0, 1)).toBe("Reset due · refresh usage");
  expect(resetCountdown(60_000, 0)).toBe("Resets in 1m");
  expect(resetCountdown(3_660_000, 0)).toBe("Resets in 1h 1m");
  expect(resetCountdown(90_000_000, 0)).toBe("Resets in 1d 1h");
});
