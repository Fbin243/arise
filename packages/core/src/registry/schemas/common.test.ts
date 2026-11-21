import { expect, test } from "bun:test";
import { duration, expr, pathProblem, scriptPath, template } from "./common.js";

test("expr, template, duration and scriptPath enforce the YAML boundary", () => {
  expect(expr().safeParse("event.n == 1").success).toBe(true);
  expect(expr().safeParse("event.n + 1 == 2").success).toBe(false);
  expect(template().safeParse("{{ quest.title }}").success).toBe(true);
  expect(template().safeParse("{{ a + b }}").success).toBe(false);
  expect(duration().safeParse("30s").success).toBe(true);
  expect(scriptPath().safeParse("scripts/run.py").success).toBe(true);
  expect(pathProblem("#!/bin/sh")).toContain("shebang");
  expect(pathProblem("echo hi | cat")).toContain("path");
});
