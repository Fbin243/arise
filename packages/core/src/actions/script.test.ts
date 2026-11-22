import { expect, test } from "bun:test";
import { scriptAction } from "./script.js";

test("script action accepts run or shell but not both", () => {
  expect(scriptAction.id).toBe("script");
  expect(scriptAction.options.parse({ run: "a.py" }).run).toBe("a.py");
  expect(scriptAction.options.parse({ shell: "ls" }).shell).toBe("ls");
  expect(scriptAction.options.safeParse({ run: "a.py", shell: "ls" }).success).toBe(false);
});
