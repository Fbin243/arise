import { expect, test } from "bun:test";
import { SkillSchema } from "./skill.js";

test("skills keep frontmatter fields", () => {
  expect(SkillSchema.parse({ description: "when to use", body: "do this" }).body).toBe("do this");
  expect(SkillSchema.safeParse({ extra: true }).success).toBe(false);
});
