import { expect, test } from "bun:test";
import { JOB_KINDS, JOB_QUEST_RUN } from "./kinds.js";

test("job kinds are unique durable names", () => {
  expect(new Set(JOB_KINDS).size).toBe(JOB_KINDS.length);
  expect(JOB_KINDS).toContain(JOB_QUEST_RUN);
});
