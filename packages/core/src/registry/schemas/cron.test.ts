import { expect, test } from "bun:test";
import { CronSchema, lowerCron } from "./cron.js";

test("cron jobs wrap then and rename expires", () => {
  const doc = CronSchema.parse({ schedule: "0 8 * * 1-5", ["then"]: { uses: "pipeline.start", with: { pipeline: "p" } }, expires: "7d" });
  expect(lowerCron(doc, "c").ttlMin).toBe(7 * 24 * 60);
});
