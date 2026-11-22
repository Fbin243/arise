import { expect, test } from "bun:test";
import { ThenSchema } from "./then.js";

test("then is uses plus templated with", () => {
  expect(ThenSchema.parse({ uses: "pipeline.start", with: { pipeline: "{{ event.id }}" } }).uses).toBe("pipeline.start");
  expect(ThenSchema.safeParse({ uses: "x", extra: true }).success).toBe(false);
});
