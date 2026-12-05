import { expect, test } from "bun:test";
import { CronSchema, lowerCron } from "./cron.js";

const job = { ["then"]: { uses: "script", with: { run: "a.sh" } } };

test("cron jobs wrap then and rename expires", () => {
  const doc = CronSchema.parse({ schedule: "0 8 * * 1-5", ["then"]: { uses: "pipeline.start", with: { pipeline: "p" } }, expires: "7d" });
  expect(lowerCron(doc, "c").ttlMin).toBe(7 * 24 * 60);
});

test("accepts an omitted timezone and preserves explicit valid zones", () => {
  expect(CronSchema.parse(job).timezone).toBeUndefined();
  for (const timezone of ["UTC", "Europe/Paris", "us/eastern"]) {
    expect(CronSchema.parse({ ...job, timezone }).timezone).toBe(timezone);
  }
});

test.each(["Invalid/Timezone", "Europe/NotACity", ""])("rejects an invalid timezone (%j) at its field", (timezone) => {
  const result = CronSchema.safeParse({ ...job, timezone });
  expect(result.error?.issues).toEqual([expect.objectContaining({ path: ["timezone"], message: expect.stringContaining("timezone") })]);
});
