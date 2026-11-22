import { expect, test } from "bun:test";
import { JOBS_NEXT_SQL } from "./m19-jobs-next.js";

test("jobs next-run and failed columns are append-only", () => {
  expect(JOBS_NEXT_SQL).toContain("next_run_at");
  expect(JOBS_NEXT_SQL).toContain("next_payload");
  expect(JOBS_NEXT_SQL).toContain("failed");
  expect(JOBS_NEXT_SQL).toContain("last_error");
});
