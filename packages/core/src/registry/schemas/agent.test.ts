import { expect, test } from "bun:test";
import { AgentSchema } from "./agent.js";

test("agents are strict and allow an omitted model for config resolution", () => {
  expect(AgentSchema.parse({ model: "p/m" }).permissions.workspace).toBe("read");
  expect(AgentSchema.safeParse({ model: "p/m", extra: true }).success).toBe(false);
  expect(AgentSchema.safeParse({}).success).toBe(true);
  expect(AgentSchema.safeParse({ model: "" }).success).toBe(false);
});
