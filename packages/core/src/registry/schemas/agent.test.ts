import { expect, test } from "bun:test";
import { AgentSchema } from "./agent.js";

test("agents are strict and allow an omitted model for config resolution", () => {
  expect(AgentSchema.parse({ model: "p/m" }).permissions.workspace).toBe("read");
  expect(AgentSchema.safeParse({ model: "p/m", extra: true }).success).toBe(false);
  expect(AgentSchema.safeParse({}).success).toBe(true);
  expect(AgentSchema.safeParse({ model: "" }).success).toBe(false);
});

test("agents keep an optional avatar of an animal and a color", () => {
  expect(AgentSchema.parse({ avatar: { animal: "wolf", color: "igris" } }).avatar).toEqual({ animal: "wolf", color: "igris" });
  expect(AgentSchema.parse({}).avatar).toBeUndefined();
  expect(AgentSchema.parse({ avatar: { animal: "wolf" } }).avatar).toEqual({ animal: "wolf" });
  expect(AgentSchema.safeParse({ avatar: { animal: "", color: "igris" } }).success).toBe(false);
  expect(AgentSchema.safeParse({ avatar: { animal: "wolf", color: "igris", size: 2 } }).success).toBe(false);
});
